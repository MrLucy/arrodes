use std::{
    fs, io,
    path::{Path, PathBuf},
    time::Duration,
};

use reqwest::{
    Client, RequestBuilder, Response, StatusCode, Url,
    header::{AUTHORIZATION, HeaderValue},
    redirect::Policy,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, async_runtime::spawn_blocking};

use crate::app_config::{AppConfig, config_path, with_storage_lock};
use crate::database::{self, DailyTokenUsage};

pub mod chat;

const MODEL_CONFIGS_KEY: &str = "modelConfigs";

#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Protocol {
    Openai,
    Anthropic,
}

impl Protocol {
    fn total_tokens(self, usage: &Value) -> Option<i64> {
        let count = |key: &str| usage[key].as_i64().filter(|&value| value >= 0);
        match self {
            Self::Openai => count("total_tokens")
                .or_else(|| count("prompt_tokens")?.checked_add(count("completion_tokens")?)),
            Self::Anthropic => count("input_tokens")?
                .checked_add(count("cache_creation_input_tokens").unwrap_or(0))?
                .checked_add(count("cache_read_input_tokens").unwrap_or(0))?
                .checked_add(count("output_tokens")?),
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelConfigInput {
    protocol: Protocol,
    #[serde(default)]
    kind: ModelKind,
    base_url: String,
    model_name: String,
    api_key: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct StoredModel {
    id: u64,
    #[serde(flatten)]
    config: ModelConfigInput,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelSummary {
    id: u64,
    protocol: Protocol,
    kind: ModelKind,
    base_url: String,
    model_name: String,
    has_api_key: bool,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ModelStore {
    #[serde(alias = "last_id")]
    last_id: u64,
    models: Vec<StoredModel>,
}

#[derive(Clone, Copy, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum ModelKind {
    #[default]
    Chat,
    ImageGeneration,
}

impl ModelStore {
    fn summaries(&self) -> Vec<ModelSummary> {
        self.models
            .iter()
            .map(|entry| ModelSummary {
                id: entry.id,
                protocol: entry.config.protocol,
                kind: entry.config.kind,
                base_url: entry.config.base_url.clone(),
                model_name: entry.config.model_name.clone(),
                has_api_key: entry.config.api_key.is_some(),
            })
            .collect()
    }

    fn index(&self, id: u64) -> Result<usize, String> {
        self.models
            .iter()
            .position(|entry| entry.id == id)
            .ok_or_else(|| "这条模型配置已不存在。".into())
    }
}

impl ModelConfigInput {
    fn endpoint(&self) -> Result<Url, String> {
        let mut url = Url::parse(self.base_url.trim()).map_err(|_| "请输入有效的 Base URL。")?;
        if !matches!(url.scheme(), "http" | "https")
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return Err(
                "Base URL 须为 HTTP 或 HTTPS 地址，且不能包含凭据、查询参数或片段。".into(),
            );
        }

        let suffix = match (self.kind, self.protocol) {
            (ModelKind::Chat, Protocol::Openai) => "/chat/completions",
            (ModelKind::Chat, Protocol::Anthropic) => "/messages",
            (ModelKind::ImageGeneration, Protocol::Openai) => "/images/generations",
            (ModelKind::ImageGeneration, Protocol::Anthropic) => {
                return Err("文生图需要使用 OpenAI 兼容的图像生成接口。".into());
            }
        };
        let path = url.path().trim_end_matches('/');
        let endpoint_path = if path.is_empty() {
            format!("/v1{suffix}")
        } else if path.ends_with(suffix) {
            path.to_string()
        } else {
            format!("{path}{suffix}")
        };
        url.set_path(&endpoint_path);
        Ok(url)
    }

    fn key_header(&self) -> Result<Option<HeaderValue>, String> {
        self.api_key
            .as_deref()
            .map(|key| {
                let value = match self.protocol {
                    Protocol::Openai => format!("Bearer {key}"),
                    Protocol::Anthropic => key.to_owned(),
                };
                let mut header =
                    HeaderValue::from_str(&value).map_err(|_| "API Key 含有无效字符。")?;
                header.set_sensitive(true);
                Ok(header)
            })
            .transpose()
    }

    fn resolve(&mut self, existing: Option<&Self>) -> Result<Url, String> {
        self.base_url = self.base_url.trim().to_owned();
        self.model_name = self.model_name.trim().to_owned();
        if self.model_name.is_empty() {
            return Err("请输入服务商提供的模型名称。".into());
        }
        let endpoint = self.endpoint()?;
        if let Some(key) = self.api_key.take() {
            let key = key.trim();
            self.api_key = (!key.is_empty()).then(|| key.to_owned());
        } else if let Some(previous) = existing.filter(|config| config.api_key.is_some()) {
            if previous.kind != self.kind
                || previous.protocol != self.protocol
                || previous.endpoint()? != endpoint
            {
                return Err("更改接口格式或请求地址时，请重新输入或移除已保存的 API Key。".into());
            }
            self.api_key.clone_from(&previous.api_key);
        }
        self.key_header()?;
        Ok(endpoint)
    }
}

fn load_store(config: &mut AppConfig<'_>, legacy_path: &Path) -> Result<ModelStore, String> {
    if let Some(store) = config.get(MODEL_CONFIGS_KEY)? {
        return Ok(store);
    }

    let bytes = match fs::read(legacy_path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(ModelStore::default()),
        Err(error) => return Err(format!("无法读取旧版 models.json。{error}")),
    };
    let store = serde_json::from_slice(&bytes).map_err(|_| "旧版 models.json 格式无效。")?;
    config.set(MODEL_CONFIGS_KEY, &store)?;
    if let Err(error) = fs::remove_file(legacy_path)
        && error.kind() != io::ErrorKind::NotFound
    {
        eprintln!("模型已迁移到 config.json，无法删除旧版 models.json。{error}");
    }
    Ok(store)
}

fn with_store<T>(
    app: &AppHandle,
    operation: impl FnOnce(&mut ModelStore, &mut AppConfig<'_>) -> Result<T, String>,
) -> Result<T, String> {
    with_storage_lock(app, || {
        let path = config_path(app)?;
        let mut config = AppConfig::open(&path)?;
        let mut store = load_store(&mut config, &path.with_file_name("models.json"))?;
        operation(&mut store, &mut config)
    })
}

pub fn initialize(app: &AppHandle) -> Result<(), String> {
    with_store(app, |_, _| Ok(()))
}

#[tauri::command]
pub async fn list_model_configs(app: AppHandle) -> Result<Vec<ModelSummary>, String> {
    with_store(&app, |store, _| Ok(store.summaries()))
}

fn app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|error| format!("无法定位应用数据目录。{error}"))
}

#[tauri::command]
pub async fn list_daily_token_usage(app: AppHandle) -> Result<Vec<DailyTokenUsage>, String> {
    let directory = app_data_dir(&app)?;
    spawn_blocking(move || database::recent_model_tokens(&database::open(&directory)?))
        .await
        .map_err(|error| format!("无法读取用量统计。{error}"))?
}

#[tauri::command]
pub async fn save_model_config(
    app: AppHandle,
    id: Option<u64>,
    mut config: ModelConfigInput,
) -> Result<Vec<ModelSummary>, String> {
    with_store(&app, |store, file| {
        if let Some(id) = id {
            let index = store.index(id)?;
            config.resolve(Some(&store.models[index].config))?;
            store.models[index].config = config;
        } else {
            config.resolve(None)?;
            store.last_id = store
                .last_id
                .checked_add(1)
                .ok_or("模型配置编号已达上限。")?;
            store.models.push(StoredModel {
                id: store.last_id,
                config,
            });
        }
        file.set(MODEL_CONFIGS_KEY, &store)?;
        Ok(store.summaries())
    })
}

#[tauri::command]
pub async fn delete_model_config(app: AppHandle, id: u64) -> Result<Vec<ModelSummary>, String> {
    with_store(&app, |store, file| {
        let index = store.index(id)?;
        store.models.remove(index);
        file.set(MODEL_CONFIGS_KEY, &store)?;
        Ok(store.summaries())
    })
}

#[tauri::command]
pub async fn test_model_connection(
    app: AppHandle,
    id: Option<u64>,
    mut config: ModelConfigInput,
) -> Result<(), String> {
    let endpoint = if let Some(id) = id {
        with_store(&app, |store, _| {
            let index = store.index(id)?;
            config.resolve(Some(&store.models[index].config))
        })?
    } else {
        config.resolve(None)?
    };
    check_connection(config, endpoint, app_data_dir(&app)?).await
}

async fn check_connection(
    config: ModelConfigInput,
    endpoint: Url,
    directory: PathBuf,
) -> Result<(), String> {
    if config.kind == ModelKind::ImageGeneration {
        if config.api_key.is_none() {
            return Err("请输入阿里云百炼 API Key。".into());
        }
        let model = ModelClient::new(config, endpoint, Duration::from_secs(600), directory)?;
        return model
            .test_image_generation()
            .await
            .map_err(|error| format!("连接测试失败。{error}"));
    }
    let protocol = config.protocol;
    let request = ModelClient::new(config, endpoint, Duration::from_secs(20), directory)?;
    let reply = request
        .complete(json!("Reply with OK."), 16)
        .await
        .map_err(|error| format!("连接测试失败。{error}"))?;
    let expected = match protocol {
        Protocol::Openai => reply["choices"][0]["message"].is_object(),
        Protocol::Anthropic => reply["type"] == "message" && reply["content"].is_array(),
    };
    if !expected {
        return Err("服务商响应与所选接口格式不匹配。".into());
    }
    Ok(())
}

pub struct ModelClient {
    config: ModelConfigInput,
    endpoint: Url,
    client: Client,
    app_data_dir: PathBuf,
}

impl ModelClient {
    fn new(
        config: ModelConfigInput,
        endpoint: Url,
        timeout: Duration,
        app_data_dir: PathBuf,
    ) -> Result<Self, String> {
        let client = Client::builder()
            .redirect(Policy::none())
            .timeout(timeout)
            .build()
            .map_err(|_| "无法初始化模型连接。")?;
        Ok(Self {
            config,
            endpoint,
            client,
            app_data_dir,
        })
    }

    pub fn load(app: &AppHandle, id: Option<u64>) -> Result<Self, String> {
        let config = with_store(app, |store, _| {
            let entry = match id {
                Some(id) => &store.models[store.index(id)?],
                None => store
                    .models
                    .iter()
                    .find(|entry| entry.config.kind == ModelKind::Chat)
                    .ok_or("请先在「模型配置」中添加支持图片输入的模型。")?,
            };
            if entry.config.kind != ModelKind::Chat {
                return Err("请选择支持图片输入的对话模型。".into());
            }
            Ok(entry.config.clone())
        })?;
        let endpoint = config.endpoint()?;
        Self::new(
            config,
            endpoint,
            Duration::from_secs(60),
            app_data_dir(app)?,
        )
    }

    pub async fn describe_image(&self, prompt: &str, png: &str) -> Result<String, String> {
        let content = match self.config.protocol {
            Protocol::Openai => json!({
                "type": "image_url",
                "image_url": { "url": format!("data:image/png;base64,{png}") }
            }),
            Protocol::Anthropic => json!({
                "type": "image",
                "source": { "type": "base64", "media_type": "image/png", "data": png }
            }),
        };
        let reply = self
            .complete(json!([{ "type": "text", "text": prompt }, content]), 2048)
            .await?;
        let text = match self.config.protocol {
            Protocol::Openai => {
                let choice = &reply["choices"][0];
                if matches!(
                    choice["finish_reason"].as_str(),
                    Some("length" | "content_filter")
                ) {
                    return Err("模型未返回完整的图片分析结果。".into());
                }
                choice["message"]["content"]
                    .as_str()
                    .unwrap_or_default()
                    .to_owned()
            }
            Protocol::Anthropic => {
                if matches!(
                    reply["stop_reason"].as_str(),
                    Some("max_tokens" | "refusal")
                ) {
                    return Err("模型未返回完整的图片分析结果。".into());
                }
                reply["content"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|block| block["type"] == "text")
                    .filter_map(|block| block["text"].as_str())
                    .collect()
            }
        };
        if text.trim().is_empty() {
            return Err("模型未返回图片分析结果，请确认所选模型支持图片输入。".into());
        }
        Ok(text)
    }

    fn request(&self) -> Result<RequestBuilder, String> {
        let mut request = self.client.post(self.endpoint.clone());
        let openai = self.config.protocol == Protocol::Openai;
        if !openai {
            request = request.header("anthropic-version", "2023-06-01");
        }
        if let Some(key) = self.config.key_header()? {
            request = if openai {
                request.header(AUTHORIZATION, key)
            } else {
                request.header("x-api-key", key)
            };
        }
        Ok(request)
    }

    async fn record_usage(&self, usage: &Value) {
        if let Some(tokens) = self.config.protocol.total_tokens(usage) {
            let directory = self.app_data_dir.clone();
            let saved = spawn_blocking(move || {
                database::record_model_tokens(&database::open(&directory)?, tokens)
            })
            .await;
            match saved {
                Ok(Ok(())) => {}
                Ok(Err(error)) => eprintln!("无法保存模型用量。{error}"),
                Err(error) => eprintln!("无法保存模型用量。{error}"),
            }
        }
    }

    async fn test_image_generation(&self) -> Result<(), String> {
        let reply = self
            .request_image(json!({
                "prompt": "纯白背景上的一个蓝色圆形",
                "size": "512x512",
                "prompt_extend": false,
                "response_format": "url",
            }))
            .await?;
        let image_url = reply["data"][0]["url"]
            .as_str()
            .and_then(|url| Url::parse(url).ok());
        if image_url.is_some_and(|url| matches!(url.scheme(), "http" | "https") && url.has_host()) {
            Ok(())
        } else {
            Err("服务商未返回有效的图片地址。".into())
        }
    }

    async fn request_image(&self, mut body: Value) -> Result<Value, String> {
        body["model"] = json!(self.config.model_name);
        body["n"] = json!(1);
        let response = self
            .request()?
            .json(&body)
            .send()
            .await
            .map_err(network_error)?;
        model_reply(response).await
    }

    async fn complete(&self, content: Value, max_tokens: u32) -> Result<Value, String> {
        let openai = self.config.protocol == Protocol::Openai;
        let token_field = if openai {
            "max_completion_tokens"
        } else {
            "max_tokens"
        };
        let mut body = json!({
            "model": self.config.model_name,
            "messages": [{"role": "user", "content": content}],
        });
        body[token_field] = json!(max_tokens);
        let request = self.request()?;

        let mut response = request
            .try_clone()
            .ok_or("无法创建模型请求。")?
            .json(&body)
            .send()
            .await
            .map_err(network_error)?;
        let status = response.status();
        // Older OpenAI-compatible services may require the earlier token limit field.
        if openai
            && matches!(
                status,
                StatusCode::BAD_REQUEST | StatusCode::UNPROCESSABLE_ENTITY
            )
        {
            let detail = response.json::<Value>().await.unwrap_or_default();
            if !detail["error"].to_string().contains(token_field) {
                return Err(model_http_error(status));
            }
            body.as_object_mut().unwrap().remove(token_field);
            body["max_tokens"] = json!(max_tokens);
            response = request.json(&body).send().await.map_err(network_error)?;
        }
        let reply = model_reply(response).await?;
        self.record_usage(&reply["usage"]).await;
        Ok(reply)
    }
}

async fn model_reply(response: Response) -> Result<Value, String> {
    let status = response.status();
    if !status.is_success() {
        return Err(model_http_error(status));
    }
    response.json().await.map_err(|error| {
        if error.is_decode() {
            "服务商返回了无法读取的响应，请检查接口地址。".into()
        } else {
            network_error(error)
        }
    })
}

fn model_http_error(status: StatusCode) -> String {
    let message = match status.as_u16() {
        300..=399 => "请填写服务商最终的接口地址。",
        400 | 422 => "请检查接口格式、模型名称及模型支持的输入类型。",
        401 | 403 => "请检查 API Key 和模型访问权限。",
        404 => "请检查 Base URL 和模型名称。",
        429 => "请检查服务商的用量额度或稍后重试。",
        _ => "请检查接口格式、模型名称和服务商状态。",
    };
    format!("模型请求失败（HTTP {}）。{message}", status.as_u16())
}

fn network_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "模型请求超时，请检查网络后重试。".into()
    } else {
        "无法连接模型服务，请检查 Base URL 和网络。".into()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
        thread,
    };

    fn config(protocol: Protocol, base_url: &str, api_key: Option<&str>) -> ModelConfigInput {
        ModelConfigInput {
            protocol,
            kind: ModelKind::Chat,
            base_url: base_url.into(),
            model_name: "local-model".into(),
            api_key: api_key.map(str::to_owned),
        }
    }

    #[test]
    fn saved_keys_are_private_and_only_reused_for_the_same_endpoint() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.json");
        let legacy = directory.path().join("models.json");
        let original = br#"{"last_id":4,"models":[{"id":1,"protocol":"openai","baseUrl":"https://example.com/v1","modelName":"local-model","apiKey":"secret"}]}"#;
        fs::write(&legacy, original).unwrap();
        fs::write(
            &path,
            br#"{"galleryDirectory":"/example/image-gallery","other":{"enabled":true}}"#,
        )
        .unwrap();

        let mut file = AppConfig::open(&path).unwrap();
        load_store(&mut file, &legacy).unwrap();
        assert!(!legacy.exists());
        let mut file = AppConfig::open(&path).unwrap();
        let store = load_store(&mut file, &legacy).unwrap();
        assert_eq!(store.last_id, 4);
        assert_eq!(
            file.get::<String>("galleryDirectory").unwrap().as_deref(),
            Some("/example/image-gallery")
        );
        assert_eq!(
            file.get::<Value>("other").unwrap(),
            Some(json!({"enabled":true}))
        );

        let summary = serde_json::to_value(store.summaries()).unwrap();
        assert_eq!(summary[0]["hasApiKey"], true);
        assert_eq!(summary[0]["kind"], "chat");
        assert!(summary[0].get("apiKey").is_none());

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }

        let saved = &store.models[0].config;
        let mut edit = config(
            Protocol::Openai,
            "https://example.com/v1/chat/completions/",
            None,
        );
        edit.resolve(Some(saved)).unwrap();
        assert_eq!(edit.api_key.as_deref(), Some("secret"));

        let mut moved = config(Protocol::Openai, "https://different.example/v1", None);
        assert!(moved.resolve(Some(saved)).is_err());
        moved.api_key = Some(String::new());
        moved.resolve(Some(saved)).unwrap();
        assert!(moved.api_key.is_none());
    }

    #[test]
    fn leaves_legacy_models_in_place_when_migration_cannot_read_config() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.json");
        let legacy = directory.path().join("models.json");
        fs::write(&path, b"invalid config").unwrap();
        let original = br#"{"last_id":0,"models":[]}"#;
        fs::write(&legacy, original).unwrap();

        assert!(
            AppConfig::open(&path)
                .and_then(|mut file| load_store(&mut file, &legacy))
                .is_err()
        );
        assert_eq!(fs::read(&legacy).unwrap(), original);
        assert_eq!(fs::read(&path).unwrap(), b"invalid config");
    }

    #[test]
    fn tests_image_generation_using_the_bailian_images_endpoint() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base_url = format!(
            "http://{}/compatible-mode/v1/",
            listener.local_addr().unwrap()
        );
        let server = thread::spawn(move || {
            let (mut connection, _) = listener.accept().unwrap();
            connection
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            let mut reader = BufReader::new(&mut connection);
            let mut headers = String::new();
            loop {
                let mut line = String::new();
                assert!(reader.read_line(&mut line).unwrap() > 0);
                if line == "\r\n" {
                    break;
                }
                headers.push_str(&line);
            }
            let headers = headers.to_ascii_lowercase();
            assert!(headers.starts_with("post /compatible-mode/v1/images/generations http/1.1"));
            assert!(
                headers
                    .lines()
                    .any(|line| line == "authorization: bearer test-key")
            );
            let length = headers
                .lines()
                .find_map(|line| line.strip_prefix("content-length: "))
                .unwrap()
                .parse()
                .unwrap();
            let mut bytes = vec![0; length];
            reader.read_exact(&mut bytes).unwrap();
            let body: Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(body["model"], "qwen-image-3.0");
            assert_eq!(body["size"], "512x512");
            assert_eq!(body["n"], 1);
            assert_eq!(body["response_format"], "url");
            assert!(body["prompt"].is_string());
            assert!(body.get("messages").is_none());
            let reply = r#"{"data":[{"url":"https://example.com/test.png"}]}"#;
            write!(connection, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}", reply.len()).unwrap();
        });

        let mut image_config = config(Protocol::Openai, &base_url, Some("test-key"));
        image_config.kind = ModelKind::ImageGeneration;
        image_config.model_name = "qwen-image-3.0".into();
        let endpoint = image_config.resolve(None).unwrap();
        let mut edit = config(Protocol::Openai, endpoint.as_str(), None);
        edit.kind = ModelKind::ImageGeneration;
        assert_eq!(edit.resolve(Some(&image_config)).unwrap(), endpoint);
        assert_eq!(edit.api_key.as_deref(), Some("test-key"));

        let storage = tempfile::tempdir().unwrap();
        tauri::async_runtime::block_on(check_connection(
            image_config,
            endpoint,
            storage.path().to_owned(),
        ))
        .unwrap();
        server.join().unwrap();
    }

    #[test]
    fn uses_the_selected_protocol_for_text_and_image_requests() {
        const IMAGE_REPLY: &str = r#"{"tags":["旅行"],"category":null}"#;
        for (protocol, path, key_header, reply, expected_tokens) in [
            (
                Protocol::Openai,
                "/proxy/v1/chat/completions",
                "authorization: bearer test-key",
                json!({"choices": [{"message": {"role": "assistant", "content": "OK"}}], "usage": {"total_tokens": 8}}),
                128,
            ),
            (
                Protocol::Anthropic,
                "/proxy/v1/messages",
                "x-api-key: test-key",
                json!({"type": "message", "content": [{"type": "text", "text": "OK"}]}),
                160,
            ),
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let base = format!("http://{}/proxy/v1/", listener.local_addr().unwrap());
            let server = thread::spawn(move || {
                // Exercise the retry path for older OpenAI-compatible servers.
                let attempts = if protocol == Protocol::Openai { 2 } else { 1 };
                for attempt in 0..=attempts {
                    let (mut connection, _) = listener.accept().unwrap();
                    connection
                        .set_read_timeout(Some(Duration::from_secs(2)))
                        .unwrap();
                    let mut reader = BufReader::new(&mut connection);
                    let mut headers = String::new();
                    loop {
                        let mut line = String::new();
                        assert!(reader.read_line(&mut line).unwrap() > 0);
                        if line == "\r\n" {
                            break;
                        }
                        headers.push_str(&line);
                    }
                    let headers = headers.to_ascii_lowercase();
                    assert!(headers.starts_with(&format!("post {path} http/1.1")));
                    assert!(headers.lines().any(|line| line == key_header));
                    assert_eq!(
                        headers.contains("anthropic-version: 2023-06-01"),
                        protocol == Protocol::Anthropic
                    );
                    let length: usize = headers
                        .lines()
                        .find_map(|line| line.strip_prefix("content-length: "))
                        .unwrap()
                        .parse()
                        .unwrap();
                    let mut bytes = vec![0; length];
                    reader.read_exact(&mut bytes).unwrap();
                    let body: Value = serde_json::from_slice(&bytes).unwrap();
                    assert_eq!(body["model"], "local-model");
                    assert_eq!(body["messages"][0]["role"], "user");

                    let (status, response) = if attempt == attempts {
                        let content = &body["messages"][0]["content"];
                        assert_eq!(content[0], json!({"type": "text", "text": "分析图片。"}));
                        let response = match protocol {
                            Protocol::Openai => {
                                assert_eq!(body["max_completion_tokens"], 2048);
                                assert_eq!(
                                    content[1],
                                    json!({"type": "image_url", "image_url": {"url": "data:image/png;base64,aW1hZ2U="}})
                                );
                                json!({"choices": [{"message": {"content": IMAGE_REPLY}, "finish_reason": "stop"}], "usage": {"prompt_tokens": 100, "completion_tokens": 20}})
                            }
                            Protocol::Anthropic => {
                                assert_eq!(body["max_tokens"], 2048);
                                assert_eq!(
                                    content[1],
                                    json!({"type": "image", "source": {"type": "base64", "data": "aW1hZ2U=", "media_type": "image/png"}})
                                );
                                json!({"content": [{"type": "thinking", "thinking": "ignored"}, {"type": "text", "text": IMAGE_REPLY}], "stop_reason": "end_turn", "usage": {"input_tokens": 100, "output_tokens": 20, "cache_read_input_tokens": 30, "cache_creation_input_tokens": 10}})
                            }
                        };
                        ("200 OK", response)
                    } else if protocol == Protocol::Openai && attempt == 0 {
                        assert_eq!(body["max_completion_tokens"], 16);
                        (
                            "400 Bad Request",
                            json!({"error": {"param": "max_completion_tokens"}}),
                        )
                    } else {
                        assert_eq!(body["max_tokens"], 16);
                        assert!(body.get("max_completion_tokens").is_none());
                        ("200 OK", reply.clone())
                    };
                    let response = response.to_string();
                    write!(connection, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}", response.len()).unwrap();
                }
            });
            let mut config = config(protocol, &base, Some("test-key"));
            let endpoint = config.resolve(None).unwrap();
            let storage = tempfile::tempdir().unwrap();
            tauri::async_runtime::block_on(async {
                check_connection(config.clone(), endpoint.clone(), storage.path().to_owned())
                    .await
                    .unwrap();
                let model = ModelClient::new(
                    config,
                    endpoint,
                    Duration::from_secs(2),
                    storage.path().to_owned(),
                )
                .unwrap();
                assert_eq!(
                    model
                        .describe_image("分析图片。", "aW1hZ2U=")
                        .await
                        .unwrap(),
                    IMAGE_REPLY
                );
            });
            server.join().unwrap();

            let db = database::open(storage.path()).unwrap();
            db.execute(
                "INSERT INTO daily_token_usage (day, tokens)
                 VALUES (date('now', 'localtime', '-1 day'), 55),
                        (date('now', 'localtime', '-30 days'), 900)",
                [],
            )
            .unwrap();
            let days = database::recent_model_tokens(&db).unwrap();
            assert_eq!(days.len(), 30);
            assert!(days[..28].iter().all(|day| day.tokens == 0));
            assert_eq!(days[28].tokens, 55);
            assert_eq!(days[29].tokens, expected_tokens);
        }
    }
}

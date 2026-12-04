use std::{
    fs, io,
    path::{Path, PathBuf},
    time::Duration,
};

use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::{
    Client, RequestBuilder, Response, StatusCode, Url,
    header::{AUTHORIZATION, HeaderValue},
    redirect::Policy,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, async_runtime::spawn_blocking};

use crate::app_config::{AppConfig, config_path, with_storage_lock};
use crate::database::{self, DailyModelUsage, UsageScene};

pub mod chat;
pub mod whiteboard;

const MODEL_CONFIGS_KEY: &str = "modelConfigs";

const BAILIAN_TTS_MODEL: &str = "qwen-audio-3.1-tts-flash";

#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum ModelProtocol {
    Openai,
    Anthropic,
    Dashscope,
}

impl ModelProtocol {
    fn total_tokens(self, usage: &Value) -> Option<i64> {
        let count = |key: &str| usage[key].as_i64().filter(|&value| value >= 0);
        match self {
            Self::Openai => count("total_tokens")
                .or_else(|| count("prompt_tokens")?.checked_add(count("completion_tokens")?)),
            Self::Anthropic => count("input_tokens")?
                .checked_add(count("cache_creation_input_tokens").unwrap_or(0))?
                .checked_add(count("cache_read_input_tokens").unwrap_or(0))?
                .checked_add(count("output_tokens")?),
            Self::Dashscope => count("total_tokens")
                .or_else(|| count("input_tokens")?.checked_add(count("output_tokens")?)),
        }
    }

    fn chat_protocol(self) -> Result<Protocol, String> {
        match self {
            Self::Openai => Ok(Protocol::Openai),
            Self::Anthropic => Ok(Protocol::Anthropic),
            Self::Dashscope => Err("请选择对话模型。".into()),
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Protocol {
    Openai,
    Anthropic,
}

#[cfg(test)]
impl From<Protocol> for ModelProtocol {
    fn from(protocol: Protocol) -> Self {
        match protocol {
            Protocol::Openai => Self::Openai,
            Protocol::Anthropic => Self::Anthropic,
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelConfigInput {
    protocol: ModelProtocol,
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
    protocol: ModelProtocol,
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
    SpeechSynthesis,
}

impl ModelKind {
    fn usage_kind(self) -> &'static str {
        match self {
            Self::Chat => "chat",
            Self::ImageGeneration => "imageGeneration",
            Self::SpeechSynthesis => "speechSynthesis",
        }
    }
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

        let (api_path, suffix) = match (self.kind, self.protocol) {
            (ModelKind::Chat, ModelProtocol::Openai) => ("/v1", "/chat/completions"),
            (ModelKind::Chat, ModelProtocol::Anthropic) => ("/v1", "/messages"),
            (ModelKind::ImageGeneration, ModelProtocol::Openai) => ("/v1", "/images/generations"),
            (ModelKind::ImageGeneration, ModelProtocol::Anthropic) => {
                return Err("文生图需要使用 OpenAI 兼容的图像生成接口。".into());
            }
            (ModelKind::SpeechSynthesis, ModelProtocol::Dashscope) => {
                ("/api/v1", "/services/audio/tts/SpeechSynthesizer")
            }
            (ModelKind::SpeechSynthesis, _) | (_, ModelProtocol::Dashscope) => {
                return Err("请选择与模型类型匹配的接口格式。".into());
            }
        };
        let path = url.path().trim_end_matches('/');
        let endpoint_path = if path.is_empty() {
            format!("{api_path}{suffix}")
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
                    ModelProtocol::Openai | ModelProtocol::Dashscope => format!("Bearer {key}"),
                    ModelProtocol::Anthropic => key.to_owned(),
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
        if self.kind == ModelKind::SpeechSynthesis && self.model_name != BAILIAN_TTS_MODEL {
            return Err(format!("语音合成模型请选择 {BAILIAN_TTS_MODEL}。"));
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
pub async fn list_daily_model_usage(app: AppHandle) -> Result<Vec<DailyModelUsage>, String> {
    let directory = app_data_dir(&app)?;
    spawn_blocking(move || database::recent_model_usage(&database::open(&directory)?))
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
    if config.kind != ModelKind::Chat && config.api_key.is_none() {
        return Err("请输入阿里云百炼 API Key。".into());
    }
    let kind = config.kind;
    let timeout = match kind {
        ModelKind::Chat => 20,
        ModelKind::ImageGeneration => 600,
        ModelKind::SpeechSynthesis => 60,
    };
    let model = ModelClient::new(
        config,
        endpoint,
        Duration::from_secs(timeout),
        directory,
        UsageScene::ConnectionTest,
    )?;
    match kind {
        ModelKind::Chat => model.test_chat().await,
        ModelKind::ImageGeneration => model.test_image_generation().await,
        ModelKind::SpeechSynthesis => model.test_speech_synthesis().await,
    }
    .map_err(|error| format!("连接测试失败。{error}"))
}

pub struct ModelClient {
    config: ModelConfigInput,
    endpoint: Url,
    client: Client,
    app_data_dir: PathBuf,
    usage_scene: UsageScene,
}

impl ModelClient {
    fn new(
        config: ModelConfigInput,
        endpoint: Url,
        timeout: Duration,
        app_data_dir: PathBuf,
        usage_scene: UsageScene,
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
            usage_scene,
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
            UsageScene::Gallery,
        )
    }

    pub(crate) fn podcast_chat(app: &AppHandle) -> Result<Self, String> {
        Self::load_for_podcast(
            app,
            ModelKind::Chat,
            120,
            "请先在「模型配置」中添加对话模型。",
        )
    }

    pub(crate) fn podcast_speech(app: &AppHandle) -> Result<Self, String> {
        let client = Self::load_for_podcast(
            app,
            ModelKind::SpeechSynthesis,
            60,
            "请先在「模型配置」中添加阿里云百炼语音合成模型。",
        )?;
        if client.config.api_key.is_none() {
            return Err("请在语音合成模型配置中填写阿里云百炼 API Key。".into());
        }
        Ok(client)
    }

    pub(crate) fn podcast_image(app: &AppHandle) -> Result<Self, String> {
        let config = with_store(app, |store, _| {
            store
                .models
                .iter()
                .find(|entry| {
                    entry.config.kind == ModelKind::ImageGeneration
                        && entry.config.api_key.is_some()
                })
                .map(|entry| entry.config.clone())
                .ok_or_else(|| "请在「模型配置」中添加带 API Key 的文生图模型。".into())
        })?;
        let endpoint = config.endpoint()?;
        Self::new(
            config,
            endpoint,
            Duration::from_secs(600),
            app_data_dir(app)?,
            UsageScene::Podcast,
        )
    }

    fn load_for_podcast(
        app: &AppHandle,
        kind: ModelKind,
        timeout: u64,
        missing: &str,
    ) -> Result<Self, String> {
        let config = with_store(app, |store, _| {
            let mut choices = store
                .models
                .iter()
                .filter(|entry| entry.config.kind == kind);
            let first = choices.next().ok_or(missing)?;
            let entry = if kind == ModelKind::SpeechSynthesis && first.config.api_key.is_none() {
                choices
                    .find(|entry| entry.config.api_key.is_some())
                    .unwrap_or(first)
            } else {
                first
            };
            Ok(entry.config.clone())
        })?;
        let endpoint = config.endpoint()?;
        Self::new(
            config,
            endpoint,
            Duration::from_secs(timeout),
            app_data_dir(app)?,
            UsageScene::Podcast,
        )
    }

    pub(crate) fn speech_region(&self) -> Option<&'static str> {
        let host = self.endpoint.host_str()?;
        if host == "dashscope.aliyuncs.com" || host.ends_with(".cn-beijing.maas.aliyuncs.com") {
            Some("北京")
        } else if host == "dashscope-intl.aliyuncs.com"
            || host.ends_with(".ap-southeast-1.maas.aliyuncs.com")
        {
            Some("新加坡")
        } else {
            None
        }
    }

    pub(crate) async fn podcast_text(
        &self,
        system: &str,
        input: Value,
        max_tokens: u32,
    ) -> Result<String, String> {
        let reply = self
            .complete_with_system(json!(input.to_string()), max_tokens, Some(system))
            .await?;
        self.text_reply(&reply, "播客数据")
    }

    fn text_reply(&self, reply: &Value, output: &str) -> Result<String, String> {
        let text = match self.config.protocol.chat_protocol()? {
            Protocol::Openai => {
                let choice = &reply["choices"][0];
                if matches!(
                    choice["finish_reason"].as_str(),
                    Some("length" | "content_filter")
                ) {
                    return Err(format!("对话模型没有返回完整的{output}。"));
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
                    return Err(format!("对话模型没有返回完整的{output}。"));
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
            return Err(format!("对话模型未返回{output}。"));
        }
        Ok(text)
    }

    pub async fn describe_image(&self, prompt: &str, png: &str) -> Result<String, String> {
        let protocol = self.config.protocol.chat_protocol()?;
        let content = match protocol {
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
        let text = match protocol {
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
        let anthropic = self.config.protocol == ModelProtocol::Anthropic;
        if anthropic {
            request = request.header("anthropic-version", "2023-06-01");
        }
        if let Some(key) = self.config.key_header()? {
            request = if anthropic {
                request.header("x-api-key", key)
            } else {
                request.header(AUTHORIZATION, key)
            };
        }
        Ok(request)
    }

    async fn test_chat(&self) -> Result<(), String> {
        let protocol = self.config.protocol.chat_protocol()?;
        let reply = self.complete(json!("Reply with OK."), 16).await?;
        let expected = match protocol {
            Protocol::Openai => reply["choices"][0]["message"].is_object(),
            Protocol::Anthropic => reply["type"] == "message" && reply["content"].is_array(),
        };
        if expected {
            Ok(())
        } else {
            Err("服务商响应与所选接口格式不匹配。".into())
        }
    }

    async fn test_speech_synthesis(&self) -> Result<(), String> {
        self.speech_url("你好，语音合成连接测试。", "longanhuan_v3.1", 24_000, None)
            .await?;
        Ok(())
    }

    async fn speech_url(
        &self,
        text: &str,
        voice: &str,
        sample_rate: u32,
        instruction: Option<&str>,
    ) -> Result<Url, String> {
        let mut input = json!({
            "text": text,
            "voice": voice,
            "format": "wav",
            "sample_rate": sample_rate,
        });
        if let Some(instruction) = instruction {
            input["instruction"] = json!(instruction);
        }
        let response = self
            .request()?
            .json(&json!({
                "model": self.config.model_name,
                "input": input,
            }))
            .send()
            .await
            .map_err(network_error)?;
        let reply = model_reply(response).await?;
        let audio_url = reply["output"]["audio"]["url"]
            .as_str()
            .and_then(|url| Url::parse(url).ok())
            .filter(|url| {
                matches!(url.scheme(), "http" | "https")
                    && url.has_host()
                    && url.username().is_empty()
                    && url.password().is_none()
            })
            .ok_or("百炼未返回有效的音频地址。")?;
        self.record_usage(&reply["usage"], 0).await;
        Ok(audio_url)
    }

    pub(crate) async fn synthesize_wav(
        &self,
        text: &str,
        voice: &str,
        sample_rate: u32,
        instruction: &str,
    ) -> Result<Vec<u8>, String> {
        const MAX_AUDIO_BYTES: usize = 8 * 1024 * 1024;
        let url = self
            .speech_url(text, voice, sample_rate, Some(instruction))
            .await?;
        // The download URL is signed by the provider and takes no model credentials.
        let mut response = self.client.get(url).send().await.map_err(network_error)?;
        if !response.status().is_success() {
            return Err(format!(
                "语音片段下载失败（HTTP {}）。",
                response.status().as_u16()
            ));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(network_error)? {
            if chunk.len() > MAX_AUDIO_BYTES - bytes.len() {
                return Err("语音片段文件过大。".into());
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    }

    async fn record_usage(&self, usage: &Value, images: i64) {
        database::save_model_usage(
            self.app_data_dir.clone(),
            self.usage_scene,
            self.config.kind.usage_kind(),
            self.config.model_name.clone(),
            self.config.protocol.total_tokens(usage),
            images,
        )
        .await;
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
        let reply = model_reply(response).await?;
        let usage = &reply["usage"];
        let images = ["output_image_count", "image_count"]
            .into_iter()
            .find_map(|key| usage[key].as_i64().filter(|&count| count >= 0))
            .unwrap_or_else(|| {
                reply["data"].as_array().map_or(0, |results| {
                    results
                        .iter()
                        .filter(|result| {
                            ["b64_json", "url"].iter().any(|key| {
                                result[*key].as_str().is_some_and(|image| !image.is_empty())
                            })
                        })
                        .count() as i64
                })
            });
        self.record_usage(usage, images).await;
        Ok(reply)
    }

    pub(crate) async fn generate_png(
        &self,
        prompt: &str,
        size: Option<&str>,
    ) -> Result<(String, Vec<u8>), String> {
        let mut body = json!({"prompt": prompt, "response_format": "b64_json"});
        if let Some(size) = size {
            body["size"] = json!(size);
            // The cover prompt already specifies the layout and crop.
            body["prompt_extend"] = json!(false);
        }
        let mut reply = self.request_image(body).await?;
        let data = match reply.pointer_mut("/data/0/b64_json").map(Value::take) {
            Some(Value::String(data)) => data,
            _ => return Err("文生图服务未返回图片。".into()),
        };
        let data = match data.strip_prefix("data:image/png;base64,") {
            Some(encoded) => encoded.to_owned(),
            None => data,
        };
        let bytes = STANDARD
            .decode(&data)
            .map_err(|_| "文生图服务返回的图片编码无效。")?;
        if !matches!(image::guess_format(&bytes), Ok(image::ImageFormat::Png)) {
            return Err("文生图服务未返回 PNG 图片。".into());
        }
        Ok((data, bytes))
    }

    async fn complete(&self, content: Value, max_tokens: u32) -> Result<Value, String> {
        self.complete_with_system(content, max_tokens, None).await
    }

    async fn complete_with_system(
        &self,
        content: Value,
        max_tokens: u32,
        system: Option<&str>,
    ) -> Result<Value, String> {
        let openai = self.config.protocol.chat_protocol()? == Protocol::Openai;
        let token_field = if openai {
            "max_completion_tokens"
        } else {
            "max_tokens"
        };
        let mut body = json!({
            "model": self.config.model_name,
            "messages": [{"role": "user", "content": content}],
        });
        if let Some(system) = system {
            if openai {
                body["messages"]
                    .as_array_mut()
                    .unwrap()
                    .insert(0, json!({"role": "system", "content": system}));
            } else {
                body["system"] = json!(system);
            }
        }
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
        self.record_usage(&reply["usage"], 0).await;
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
            protocol: protocol.into(),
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
        const COVER: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jNvQAAAAASUVORK5CYII=";
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base_url = format!(
            "http://{}/compatible-mode/v1/",
            listener.local_addr().unwrap()
        );
        let server = thread::spawn(move || {
            for (size, format, reply) in [
                (
                    "512x512",
                    "url",
                    json!({
                        "data": [{"url": "https://example.com/test.png"}],
                        "usage": {"input_image_count": 0, "image_count": 1}
                    }),
                ),
                ("1024x512", "b64_json", json!({"data":[{"b64_json":COVER}]})),
            ] {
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
                assert!(
                    headers.starts_with("post /compatible-mode/v1/images/generations http/1.1")
                );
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
                assert_eq!(body["size"], size);
                assert_eq!(body["n"], 1);
                assert_eq!(body["response_format"], format);
                assert_eq!(body["prompt_extend"], false);
                assert!(body["prompt"].is_string());
                assert!(body.get("messages").is_none());
                let reply = reply.to_string();
                write!(connection, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}", reply.len()).unwrap();
            }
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
        let image_client = ModelClient::new(
            image_config.clone(),
            endpoint.clone(),
            Duration::from_secs(2),
            storage.path().to_owned(),
            UsageScene::Podcast,
        )
        .unwrap();
        tauri::async_runtime::block_on(check_connection(
            image_config,
            endpoint,
            storage.path().to_owned(),
        ))
        .unwrap();
        let (encoded, bytes) =
            tauri::async_runtime::block_on(image_client.generate_png("播客封面", Some("1024x512")))
                .unwrap();
        assert_eq!(encoded, COVER);
        assert!(matches!(
            image::guess_format(&bytes),
            Ok(image::ImageFormat::Png)
        ));
        server.join().unwrap();
        let db = database::open(storage.path()).unwrap();
        let days = database::recent_model_usage(&db).unwrap();
        let entries = &days.last().unwrap().entries;
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].scene, "connectionTest");
        assert_eq!(entries[1].scene, "podcast");
        assert!(entries.iter().all(|entry| {
            entry.kind == "imageGeneration"
                && entry.model == "qwen-image-3.0"
                && entry.tokens == 0
                && entry.requests == 1
                && entry.images == 1
        }));
    }

    #[test]
    fn tests_bailian_speech_synthesis_with_the_native_http_api() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base_url = format!("http://{}", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            let (mut connection, _) = listener.accept().unwrap();
            connection
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            let mut reader = BufReader::new(&mut connection);
            let mut request_line = String::new();
            reader.read_line(&mut request_line).unwrap();
            assert_eq!(
                request_line,
                "POST /api/v1/services/audio/tts/SpeechSynthesizer HTTP/1.1\r\n"
            );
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
            assert!(
                headers
                    .lines()
                    .any(|line| line == "authorization: bearer test-key")
            );
            assert!(!headers.contains("x-dashscope-sse:"));
            let length = headers
                .lines()
                .find_map(|line| line.strip_prefix("content-length: "))
                .unwrap()
                .parse()
                .unwrap();
            let mut bytes = vec![0; length];
            reader.read_exact(&mut bytes).unwrap();
            let body: Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(body["model"], "qwen-audio-3.1-tts-flash");
            assert_eq!(body["input"]["voice"], "longanhuan_v3.1");
            assert_eq!(body["input"]["format"], "wav");
            assert!(body["input"]["text"].is_string());
            assert!(body["input"].get("instruction").is_none());
            let reply = r#"{"output":{"audio":{"url":"https://example.com/test.wav"}},"usage":{"input_tokens":4,"output_tokens":23}}"#;
            write!(connection, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}", reply.len()).unwrap();
        });

        let mut config: ModelConfigInput = serde_json::from_value(json!({
            "kind": "speechSynthesis",
            "protocol": "dashscope",
            "baseUrl": base_url,
            "modelName": "qwen-audio-3.1-tts-flash",
            "apiKey": "test-key",
        }))
        .unwrap();
        let endpoint = config.resolve(None).unwrap();
        for url in [format!("{base_url}/api/v1/"), endpoint.to_string()] {
            let mut edit = config.clone();
            edit.base_url = url;
            edit.api_key = None;
            assert_eq!(edit.resolve(Some(&config)).unwrap(), endpoint);
            assert_eq!(edit.api_key.as_deref(), Some("test-key"));
        }

        let storage = tempfile::tempdir().unwrap();
        let directory = storage.path().to_owned();
        tauri::async_runtime::block_on(check_connection(config, endpoint, directory.clone()))
            .unwrap();
        server.join().unwrap();
        let db = database::open(&directory).unwrap();
        let days = database::recent_model_usage(&db).unwrap();
        let entries = &days.last().unwrap().entries;
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].scene, "connectionTest");
        assert_eq!(entries[0].kind, "speechSynthesis");
        assert_eq!(entries[0].tokens, 27);
        assert_eq!(entries[0].requests, 1);
    }

    #[test]
    fn downloads_podcast_speech_without_forwarding_the_model_key() {
        const INSTRUCTION: &str = "请用中文口语，用好奇的语气询问。";
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base_url = format!("http://{}", listener.local_addr().unwrap());
        let mut capture = Vec::from(24_000u32.to_le_bytes());
        capture.extend_from_slice(&1_000i16.to_le_bytes());
        let mut wav = Vec::new();
        crate::recording_audio::RecordingAudio::from_capture(&capture)
            .unwrap()
            .write(&mut wav)
            .unwrap();
        let expected = wav.clone();
        let url = base_url.clone();
        let server = thread::spawn(move || {
            let reply =
                json!({"output": {"audio": {"url": format!("{url}/test.wav?signature=test")}}});
            for (line, body, content_type) in [
                (
                    "POST /api/v1/services/audio/tts/SpeechSynthesizer HTTP/1.1",
                    reply.to_string().into_bytes(),
                    "application/json",
                ),
                ("GET /test.wav?signature=test HTTP/1.1", wav, "audio/wav"),
            ] {
                let (mut connection, _) = listener.accept().unwrap();
                connection
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                let mut reader = BufReader::new(&mut connection);
                let mut request_line = String::new();
                reader.read_line(&mut request_line).unwrap();
                assert_eq!(request_line.trim_end(), line);
                let mut headers = String::new();
                loop {
                    let mut header = String::new();
                    assert!(reader.read_line(&mut header).unwrap() > 0);
                    if header == "\r\n" {
                        break;
                    }
                    headers.push_str(&header.to_ascii_lowercase());
                }
                if line.starts_with("POST") {
                    assert!(headers.contains("authorization: bearer test-key"));
                    let length = headers
                        .lines()
                        .find_map(|line| line.strip_prefix("content-length: "))
                        .unwrap()
                        .parse()
                        .unwrap();
                    let mut data = vec![0; length];
                    reader.read_exact(&mut data).unwrap();
                    let request: Value = serde_json::from_slice(&data).unwrap();
                    assert_eq!(
                        request["input"],
                        json!({
                            "text": "播客台词", "voice": "longanlingxin_v3.1",
                            "format": "wav", "sample_rate": 24_000,
                            "instruction": INSTRUCTION,
                        })
                    );
                } else {
                    assert!(!headers.contains("authorization:"));
                }
                write!(connection, "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()).unwrap();
                connection.write_all(&body).unwrap();
            }
        });
        let mut config = ModelConfigInput {
            protocol: ModelProtocol::Dashscope,
            kind: ModelKind::SpeechSynthesis,
            base_url,
            model_name: BAILIAN_TTS_MODEL.into(),
            api_key: Some("test-key".into()),
        };
        let endpoint = config.resolve(None).unwrap();
        let directory = tempfile::tempdir().unwrap();
        let model = ModelClient::new(
            config,
            endpoint,
            Duration::from_secs(2),
            directory.path().to_owned(),
            UsageScene::Podcast,
        )
        .unwrap();
        let audio = tauri::async_runtime::block_on(model.synthesize_wav(
            "播客台词",
            "longanlingxin_v3.1",
            24_000,
            INSTRUCTION,
        ))
        .unwrap();
        assert_eq!(audio, expected);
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
                    UsageScene::Gallery,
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
                 VALUES (date('now', 'localtime'), 13),
                        (date('now', 'localtime', '-1 day'), 55),
                        (date('now', 'localtime', '-30 days'), 900)",
                [],
            )
            .unwrap();
            // A second call with no reported tokens still increments the same series.
            database::record_model_usage(&db, UsageScene::Gallery, "chat", "local-model", None, 0)
                .unwrap();
            let days = database::recent_model_usage(&db).unwrap();
            assert_eq!(days.len(), 30);
            assert!(
                days[..28]
                    .iter()
                    .all(|day| day.legacy_tokens == 0 && day.entries.is_empty())
            );
            assert_eq!(days[28].legacy_tokens, 55);
            assert!(days[28].entries.is_empty());
            assert_eq!(days[29].legacy_tokens, 13);
            let entries = &days[29].entries;
            assert_eq!(entries.len(), 2);
            assert_eq!(entries[0].scene, "connectionTest");
            assert_eq!(entries[0].requests, 1);
            assert_eq!(entries[1].scene, "gallery");
            assert_eq!(entries[1].requests, 2);
            assert!(
                entries
                    .iter()
                    .all(|entry| entry.model == "local-model" && entry.kind == "chat")
            );
            assert_eq!(
                entries.iter().map(|entry| entry.tokens).sum::<i64>(),
                expected_tokens
            );
        }
    }
}

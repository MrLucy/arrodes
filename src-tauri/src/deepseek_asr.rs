use std::time::Duration;

use reqwest::{Client, StatusCode, multipart};
use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Manager, WebviewWindow,
    ipc::{InvokeBody, Request},
};

use crate::{
    app_config::{AppConfig, config_path, with_storage_lock},
    database::{self, UsageScene},
    recording_audio::RecordingAudio,
};

const API_KEY: &str = "deepseekAsrApiKey";
const ENDPOINT: &str = "https://api.deepseek.com/v1/tools/asr";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepSeekAsrConfig {
    endpoint: &'static str,
    has_api_key: bool,
}

impl DeepSeekAsrConfig {
    fn read(config: &AppConfig<'_>) -> Result<Self, String> {
        Ok(Self {
            endpoint: ENDPOINT,
            has_api_key: config.get::<Option<String>>(API_KEY)?.flatten().is_some(),
        })
    }
}

#[derive(Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum DeepSeekAsrUpdate {
    Save { api_key: String },
    Remove,
}

impl DeepSeekAsrUpdate {
    fn apply(self, config: &mut AppConfig<'_>) -> Result<DeepSeekAsrConfig, String> {
        let api_key = match &self {
            Self::Save { api_key } => {
                let api_key = api_key.trim();
                if api_key.is_empty() {
                    return Err("请输入 DeepSeek API Key。".into());
                }
                if !api_key.bytes().all(|byte| byte.is_ascii_graphic()) {
                    return Err("DeepSeek API Key 含有无效字符。".into());
                }
                Some(api_key)
            }
            Self::Remove => None,
        };
        config.set(API_KEY, api_key)?;
        DeepSeekAsrConfig::read(config)
    }
}

fn with_config<T>(
    window: &WebviewWindow,
    operation: impl FnOnce(&mut AppConfig<'_>) -> Result<T, String>,
) -> Result<T, String> {
    if window.label() != "main" {
        return Err("请在主窗口管理语音识别配置。".into());
    }
    let app = window.app_handle();
    with_storage_lock(app, || {
        let path = config_path(app)?;
        operation(&mut AppConfig::open(&path)?)
    })
}

#[tauri::command]
pub async fn get_deepseek_asr_config(window: WebviewWindow) -> Result<DeepSeekAsrConfig, String> {
    with_config(&window, |config| DeepSeekAsrConfig::read(config))
}

#[tauri::command]
pub async fn update_deepseek_asr_config(
    window: WebviewWindow,
    update: DeepSeekAsrUpdate,
) -> Result<DeepSeekAsrConfig, String> {
    let config = with_config(&window, |config| update.apply(config))?;
    if config.has_api_key {
        crate::recordings::schedule(window.app_handle(), false, true);
    }
    Ok(config)
}

pub fn api_key(app: &AppHandle) -> Result<Option<String>, String> {
    with_storage_lock(app, || {
        let path = config_path(app)?;
        Ok(AppConfig::open(&path)?
            .get::<Option<String>>(API_KEY)?
            .flatten())
    })
}

#[tauri::command]
pub async fn transcribe_note_dictation(
    window: WebviewWindow,
    request: Request<'_>,
) -> Result<String, String> {
    if window.label() != "main" {
        return Err("请在笔记面板中使用语音转写。".into());
    }
    let body = match request.body() {
        InvokeBody::Raw(body) => body.clone(),
        InvokeBody::Json(body) => {
            Vec::<u8>::deserialize(body).map_err(|_| "未收到有效的录音数据。")?
        }
    };
    let audio = RecordingAudio::from_capture(&body)?;
    let key = api_key(window.app_handle())?.ok_or("请先在设置 → 模型中配置 DeepSeek 语音识别。")?;
    let client = Client::new();
    let mut transcript = Vec::new();
    let mut start = 0;
    while start < audio.sample_count() {
        let end = audio.segment_end(start);
        let text = transcribe(
            window.app_handle(),
            UsageScene::Notes,
            &client,
            &key,
            audio.segment_wav(start, end)?,
        )
        .await?;
        if !text.is_empty() {
            transcript.push(text);
        }
        start = end;
    }
    Ok(transcript.join(" "))
}

#[derive(Deserialize)]
struct AsrResponse {
    text: String,
}

pub async fn transcribe(
    app: &AppHandle,
    scene: UsageScene,
    client: &Client,
    api_key: &str,
    wav: Vec<u8>,
) -> Result<String, String> {
    let file = multipart::Part::bytes(wav)
        .file_name("recording.wav")
        .mime_str("audio/wav")
        .map_err(|_| "无法准备待转写的音频。")?;
    let response = client
        .post(ENDPOINT)
        .bearer_auth(api_key)
        .timeout(Duration::from_secs(90))
        .multipart(multipart::Form::new().part("file", file))
        .send()
        .await
        .map_err(|error| {
            if error.is_timeout() {
                "语音识别请求超时，请重试。"
            } else {
                "无法连接 DeepSeek 语音识别服务，请检查网络后重试。"
            }
        })?;
    match response.status() {
        StatusCode::OK => {
            let result = response
                .json::<AsrResponse>()
                .await
                .map_err(|_| "语音识别返回了无法读取的结果。")?;
            match app.path().app_data_dir() {
                Ok(directory) => {
                    database::save_model_usage(
                        directory,
                        scene,
                        "speechRecognition",
                        "DeepSeek ASR".into(),
                        None,
                        0,
                    )
                    .await;
                }
                Err(error) => eprintln!("无法保存模型用量。{error}"),
            }
            Ok(result.text.trim().to_owned())
        }
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
            Err("语音识别验证失败，请检查 DeepSeek API Key。".into())
        }
        StatusCode::PAYMENT_REQUIRED => Err("DeepSeek 账户余额不足。".into()),
        StatusCode::TOO_MANY_REQUESTS => Err("语音识别请求过多，请稍后重试。".into()),
        status => Err(format!(
            "语音识别失败（HTTP {}），请重试。",
            status.as_u16()
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn stores_and_removes_asr_key_without_exposing_it_or_changing_other_settings() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.json");
        let mut config = AppConfig::open(&path).unwrap();
        let models = json!({ "lastId": 0, "models": [] });
        config.set("modelConfigs", &models).unwrap();
        assert!(!DeepSeekAsrConfig::read(&config).unwrap().has_api_key);

        let update = serde_json::from_value::<DeepSeekAsrUpdate>(
            json!({ "action": "save", "apiKey": "  sk-test  " }),
        )
        .unwrap();
        assert_eq!(
            serde_json::to_value(update.apply(&mut config).unwrap()).unwrap(),
            json!({ "endpoint": ENDPOINT, "hasApiKey": true })
        );

        let mut config = AppConfig::open(&path).unwrap();
        assert!(
            DeepSeekAsrUpdate::Save {
                api_key: "invalid\nkey".into(),
            }
            .apply(&mut config)
            .is_err()
        );
        assert_eq!(
            config.get::<String>(API_KEY).unwrap().as_deref(),
            Some("sk-test")
        );
        assert!(
            !DeepSeekAsrUpdate::Remove
                .apply(&mut config)
                .unwrap()
                .has_api_key
        );

        let config = AppConfig::open(&path).unwrap();
        assert!(!DeepSeekAsrConfig::read(&config).unwrap().has_api_key);
        assert_eq!(config.get("modelConfigs").unwrap(), Some(models));
    }
}

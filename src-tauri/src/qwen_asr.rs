use std::{
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use reqwest::{Client, RequestBuilder, Response, StatusCode, Url, multipart};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::json;
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::app_config::{AppConfig, config_path, with_storage_lock};

const CONFIG_KEY: &str = "qwenAsrConfig";
pub(crate) const MODEL: &str = "qwen-audio-3.1-asr-flash-filetrans";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Region {
    #[default]
    Beijing,
    Singapore,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Credentials {
    region: Region,
    workspace: String,
    api_key: String,
}

impl Credentials {
    pub fn endpoint(&self) -> String {
        let region = match self.region {
            Region::Beijing => "cn-beijing",
            Region::Singapore => "ap-southeast-1",
        };
        format!(
            "https://{}.{region}.maas.aliyuncs.com/api/v1",
            self.workspace
        )
    }

    fn validate(&self) -> Result<(), String> {
        let workspace = self.workspace.as_bytes();
        if workspace.is_empty()
            || workspace.len() > 63
            || workspace[0] == b'-'
            || workspace[workspace.len() - 1] == b'-'
            || !workspace
                .iter()
                .all(|&byte| byte.is_ascii_alphanumeric() || byte == b'-')
        {
            return Err("请输入百炼业务空间 ID。".into());
        }
        if self.api_key.is_empty() || !self.api_key.bytes().all(|byte| byte.is_ascii_graphic()) {
            return Err("请输入有效的百炼 API Key。".into());
        }
        Ok(())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QwenAsrConfig {
    region: Region,
    workspace: String,
    has_api_key: bool,
}

impl QwenAsrConfig {
    fn from_credentials(credentials: Option<&Credentials>) -> Self {
        Self {
            region: credentials.map_or(Region::default(), |config| config.region),
            workspace: credentials.map_or_else(String::new, |config| config.workspace.clone()),
            has_api_key: credentials.is_some(),
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum QwenAsrUpdate {
    Save(Credentials),
    Remove,
}

fn with_config<T>(
    app: &AppHandle,
    operation: impl FnOnce(&mut AppConfig<'_>) -> Result<T, String>,
) -> Result<T, String> {
    with_storage_lock(app, || {
        let path = config_path(app)?;
        operation(&mut AppConfig::open(&path)?)
    })
}

pub fn credentials(app: &AppHandle) -> Result<Option<Credentials>, String> {
    with_config(app, |config| {
        let credentials = config.get::<Option<Credentials>>(CONFIG_KEY)?.flatten();
        if let Some(credentials) = &credentials {
            credentials.validate()?;
        }
        Ok(credentials)
    })
}

#[tauri::command]
pub async fn get_qwen_asr_config(window: WebviewWindow) -> Result<QwenAsrConfig, String> {
    if window.label() != "main" {
        return Err("请在主窗口管理说话人分离配置。".into());
    }
    Ok(QwenAsrConfig::from_credentials(
        credentials(window.app_handle())?.as_ref(),
    ))
}

#[tauri::command]
pub async fn update_qwen_asr_config(
    window: WebviewWindow,
    update: QwenAsrUpdate,
) -> Result<QwenAsrConfig, String> {
    if window.label() != "main" {
        return Err("请在主窗口管理说话人分离配置。".into());
    }
    let app = window.app_handle();
    let credentials = match update {
        QwenAsrUpdate::Save(mut credentials) => {
            credentials.workspace = credentials.workspace.trim().to_ascii_lowercase();
            credentials.api_key = credentials.api_key.trim().to_owned();
            credentials.validate()?;
            Some(credentials)
        }
        QwenAsrUpdate::Remove => None,
    };
    with_config(app, |config| config.set(CONFIG_KEY, &credentials))?;
    crate::recordings::schedule(app, false, true);
    Ok(QwenAsrConfig::from_credentials(credentials.as_ref()))
}

#[derive(Deserialize)]
struct Envelope<T> {
    data: T,
}

#[derive(Deserialize)]
struct UploadPolicy {
    upload_dir: String,
    upload_host: String,
    policy: String,
    signature: String,
    oss_access_key_id: String,
    x_oss_object_acl: String,
    x_oss_forbid_overwrite: String,
    max_file_size_mb: Option<serde_json::Value>,
}

#[derive(Deserialize)]
struct TaskResponse<T> {
    output: T,
}

#[derive(Deserialize)]
struct SubmittedTask {
    task_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
enum TaskStatus {
    Pending,
    Running,
    Succeeded,
    Failed,
    Canceled,
    Unknown,
}

#[derive(Deserialize)]
struct Task {
    task_status: TaskStatus,
    code: Option<String>,
    #[serde(default)]
    results: Vec<TaskResult>,
}

#[derive(Deserialize)]
struct TaskResult {
    subtask_status: TaskStatus,
    transcription_url: Option<String>,
    code: Option<String>,
}

#[derive(Deserialize)]
struct Transcript {
    transcripts: Vec<Channel>,
}

#[derive(Deserialize)]
struct Channel {
    sentences: Vec<Sentence>,
}

#[derive(Deserialize)]
pub struct Sentence {
    begin_time: u64,
    end_time: u64,
    text: String,
    speaker_id: Option<i64>,
}

impl Sentence {
    pub fn into_segment(self, duration_ms: u64) -> Option<crate::recordings::TranscriptSegment> {
        let end = self.end_time.min(duration_ms);
        let text = self.text.trim();
        if text.is_empty() || self.begin_time >= end {
            return None;
        }
        Some(crate::recordings::TranscriptSegment {
            start_ms: self.begin_time,
            end_ms: end,
            end_sample: 0,
            text: text.to_owned(),
            speaker_id: self.speaker_id.and_then(|id| u32::try_from(id).ok()),
        })
    }
}

async fn send(request: RequestBuilder, stage: &str) -> Result<Response, String> {
    request.send().await.map_err(|error| {
        if error.is_timeout() {
            format!("百炼{stage}超时，请重试。")
        } else {
            format!("无法连接百炼{stage}服务，请检查网络后重试。")
        }
    })
}

fn http_error(status: StatusCode, stage: &str) -> String {
    match status {
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
            format!("百炼{stage}鉴权失败，请检查地域、业务空间和 API Key。")
        }
        StatusCode::TOO_MANY_REQUESTS => "百炼请求过多，请稍后重试。".into(),
        _ => format!("百炼{stage}失败（HTTP {}）。", status.as_u16()),
    }
}

async fn read_json<T: DeserializeOwned>(response: Response, stage: &str) -> Result<T, String> {
    if !response.status().is_success() {
        return Err(http_error(response.status(), stage));
    }
    response
        .json()
        .await
        .map_err(|_| format!("无法读取百炼{stage}结果。"))
}

fn oss_url(value: &str) -> Result<Url, String> {
    let url = Url::parse(value).map_err(|_| "百炼返回了无效的文件链接。")?;
    if url.scheme() != "https"
        || !url
            .host_str()
            .is_some_and(|host| host.ends_with(".aliyuncs.com"))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return Err("百炼返回了无效的文件链接。".into());
    }
    Ok(url)
}

pub async fn submit(client: &Client, config: &Credentials, path: &Path) -> Result<String, String> {
    let endpoint = config.endpoint();
    let response = send(
        client
            .get(format!("{endpoint}/uploads?action=getPolicy&model={MODEL}"))
            .bearer_auth(&config.api_key)
            .timeout(REQUEST_TIMEOUT),
        "上传凭证",
    )
    .await?;
    let Envelope { data: policy } =
        read_json::<Envelope<UploadPolicy>>(response, "上传凭证").await?;
    let metadata = std::fs::metadata(path).map_err(|_| "无法读取本地录音。")?;
    let limit = policy.max_file_size_mb.as_ref().and_then(|value| {
        value
            .as_u64()
            .or_else(|| value.as_str().and_then(|size| size.parse().ok()))
    });
    if limit.is_some_and(|limit| metadata.len() > limit.saturating_mul(1024 * 1024)) {
        return Err("录音超过百炼临时上传的大小限制，无法按说话人转写。".into());
    }

    let upload_host = oss_url(&policy.upload_host)?;
    // Retries can reuse a policy directory. A random suffix avoids overwriting an existing upload.
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "系统时间无效，无法上传录音。")?
        .as_nanos();
    let filename = format!("recording-{timestamp}.wav");
    let object = format!("{}/{filename}", policy.upload_dir);
    let file = multipart::Part::file(path)
        .await
        .map_err(|_| "无法读取本地录音。")?
        .file_name(filename)
        .mime_str("audio/wav")
        .map_err(|_| "无法准备待转写的音频。")?;
    let form = multipart::Form::new()
        .text("OSSAccessKeyId", policy.oss_access_key_id)
        .text("Signature", policy.signature)
        .text("policy", policy.policy)
        .text("key", object.clone())
        .text("x-oss-object-acl", policy.x_oss_object_acl)
        .text("x-oss-forbid-overwrite", policy.x_oss_forbid_overwrite)
        .text("success_action_status", "200")
        .part("file", file);
    let response = send(
        client
            .post(upload_host)
            .multipart(form)
            .timeout(Duration::from_secs(15 * 60)),
        "音频上传",
    )
    .await?;
    if !response.status().is_success() {
        return Err(format!(
            "录音上传失败（HTTP {}），请重试。",
            response.status().as_u16()
        ));
    }

    let response = send(
        client
            .post(format!("{endpoint}/services/audio/asr/transcription"))
            .bearer_auth(&config.api_key)
            .header("X-DashScope-Async", "enable")
            .header("X-DashScope-OssResourceResolve", "enable")
            .timeout(REQUEST_TIMEOUT)
            .json(&json!({
                "model": MODEL,
                "input": { "file_urls": [format!("oss://{object}")] },
                "parameters": { "diarization_enabled": true }
            })),
        "转写提交",
    )
    .await?;
    let result: TaskResponse<SubmittedTask> = read_json(response, "转写提交").await?;
    Ok(result.output.task_id)
}

pub enum PollResult {
    Pending,
    Complete(Vec<Sentence>),
    Expired,
    Failed(String),
}

pub async fn poll(
    client: &Client,
    config: &Credentials,
    task_id: &str,
) -> Result<PollResult, String> {
    if task_id.is_empty()
        || !task_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    {
        return Err("百炼返回了无效的任务 ID。".into());
    }
    let response = send(
        client
            .get(format!("{}/tasks/{task_id}", config.endpoint()))
            .bearer_auth(&config.api_key)
            .timeout(REQUEST_TIMEOUT),
        "转写查询",
    )
    .await?;
    if response.status() == StatusCode::NOT_FOUND {
        return Ok(PollResult::Expired);
    }
    let TaskResponse { output: task } =
        read_json::<TaskResponse<Task>>(response, "转写查询").await?;
    match task.task_status {
        TaskStatus::Pending | TaskStatus::Running => Ok(PollResult::Pending),
        TaskStatus::Unknown => Ok(PollResult::Expired),
        TaskStatus::Failed | TaskStatus::Canceled => {
            Ok(PollResult::Failed(task_error(task.code.as_deref())))
        }
        TaskStatus::Succeeded => {
            let Some(result) = task.results.into_iter().next() else {
                return Err("百炼转写任务缺少结果。".into());
            };
            if !matches!(result.subtask_status, TaskStatus::Succeeded) {
                return Ok(PollResult::Failed(task_error(result.code.as_deref())));
            }
            let url = oss_url(
                result
                    .transcription_url
                    .as_deref()
                    .ok_or("百炼转写任务缺少下载链接。")?,
            )?;
            let response = send(client.get(url).timeout(REQUEST_TIMEOUT), "转写下载").await?;
            if matches!(
                response.status(),
                StatusCode::NOT_FOUND | StatusCode::FORBIDDEN
            ) {
                return Ok(PollResult::Expired);
            }
            let transcript: Transcript = read_json(response, "转写下载").await?;
            Ok(PollResult::Complete(
                transcript
                    .transcripts
                    .into_iter()
                    .flat_map(|channel| channel.sentences)
                    .collect(),
            ))
        }
    }
}

fn task_error(code: Option<&str>) -> String {
    let code = code.filter(|code| {
        code.bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
    });
    match code {
        Some(code) => format!("百炼说话人转写失败（{code}），请重试。"),
        None => "百炼说话人转写失败，请重试。".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_the_settings_payload_and_omits_the_key_from_the_response() {
        let QwenAsrUpdate::Save(config) = serde_json::from_value(json!({
            "action": "save",
            "region": "singapore",
            "workspace": "llm-test",
            "apiKey": "sk-fake"
        }))
        .unwrap() else {
            panic!("expected a save operation");
        };
        assert!(config.validate().is_ok());
        assert_eq!(
            config.endpoint(),
            "https://llm-test.ap-southeast-1.maas.aliyuncs.com/api/v1"
        );
        assert_eq!(
            serde_json::to_value(QwenAsrConfig::from_credentials(Some(&config))).unwrap(),
            json!({ "region": "singapore", "workspace": "llm-test", "hasApiKey": true })
        );
    }

    #[test]
    fn preserves_sentence_intervals_and_speaker_zero() {
        let transcript: Transcript = serde_json::from_value(json!({
            "transcripts": [{
                "sentences": [
                    { "begin_time": 160, "end_time": 2100, "text": "我先开始。", "speaker_id": 0 },
                    { "begin_time": 2200, "end_time": 5000, "text": "继续。", "speaker_id": 1 },
                    { "begin_time": 5100, "end_time": 5200, "text": "超出录音" }
                ]
            }]
        }))
        .unwrap();
        let segments: Vec<_> = transcript
            .transcripts
            .into_iter()
            .flat_map(|channel| channel.sentences)
            .filter_map(|sentence| sentence.into_segment(4900))
            .collect();
        assert_eq!(segments.len(), 2);
        assert_eq!(segments[0].speaker_id, Some(0));
        assert_eq!(segments[0].start_ms, 160);
        assert_eq!(segments[1].speaker_id, Some(1));
        assert_eq!(segments[1].end_ms, 4900);
    }
}

use std::{
    collections::BTreeMap,
    fs,
    io::{BufReader, ErrorKind},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, Manager, WebviewWindow,
    async_runtime::{self, Mutex, spawn_blocking},
    ipc::{InvokeBody, Request},
};
use tempfile::Builder;

use crate::{
    database, deepseek_asr, qwen_asr,
    recording_audio::{RecordingAudio, WaveformLevels, waveform_levels},
};

const RECORDINGS_FOLDER: &str = "recordings";
const RECORDINGS_CHANGED: &str = "recordings-changed";
const UNGROUPED_NAME: &str = "未分组";
const SPEAKER_POLL_INTERVAL: Duration = Duration::from_secs(5);

#[derive(Default)]
pub struct TranscriptionQueue(Mutex<()>);

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TranscriptSegment {
    pub start_ms: u64,
    pub end_ms: u64,
    pub end_sample: usize,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speaker_id: Option<u32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recording {
    id: i64,
    name: Option<String>,
    group_id: Option<i64>,
    path: String,
    duration_ms: i64,
    created_at: String,
    segments: Vec<TranscriptSegment>,
    speaker_names: BTreeMap<u32, String>,
    uses_speaker_transcription: bool,
    status: String,
    error: Option<String>,
}

#[derive(Serialize)]
pub struct RecordingGroup {
    id: i64,
    name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingLibrary {
    recordings: Vec<Recording>,
    groups: Vec<RecordingGroup>,
    ungrouped_name: String,
}

fn app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|error| format!("无法定位录音目录。{error}"))
}

fn notify(app: &AppHandle) {
    if let Err(error) = app.emit_to("main", RECORDINGS_CHANGED, ()) {
        eprintln!("{error}");
    }
}

#[tauri::command]
pub async fn save_recording(window: WebviewWindow, request: Request<'_>) -> Result<String, String> {
    if !matches!(window.label(), "main" | "notch-panel") {
        return Err("请在录音面板中保存录音。".into());
    }
    let body = match request.body() {
        InvokeBody::Raw(body) => body.clone(),
        // Tauri sends a byte array when the webview falls back to postMessage.
        InvokeBody::Json(body) => {
            Vec::<u8>::deserialize(body).map_err(|_| "未收到有效的录音数据。".to_string())?
        }
    };
    let app = window.app_handle();
    let directory = app_data_dir(app)?;
    let path = spawn_blocking(move || persist_recording(&directory, &body))
        .await
        .map_err(|error| error.to_string())??;
    notify(app);
    schedule(app, false, false);
    Ok(path)
}

fn persist_recording(app_data: &Path, body: &[u8]) -> Result<String, String> {
    let audio = RecordingAudio::from_capture(body)?;
    let directory = app_data.join(RECORDINGS_FOLDER);
    let file_error = |error| format!("无法保存录音文件。{error}");
    fs::create_dir_all(&directory).map_err(file_error)?;
    let mut file = Builder::new()
        .prefix("recording-")
        .suffix(".tmp")
        .tempfile_in(&directory)
        .map_err(file_error)?;
    audio.write(file.as_file_mut()).map_err(file_error)?;
    file.as_file().sync_all().map_err(file_error)?;

    let path = file.path().with_extension("wav");
    let path_text = path.to_str().ok_or("录音路径包含无法保存的字符。")?;
    let db = database::open(app_data)?;
    file.persist_noclobber(&path)
        .map_err(|error| file_error(error.error))?;
    if let Err(error) = db.execute(
        "INSERT INTO recordings (id, path, duration_ms)
         VALUES (MAX(COALESCE((SELECT MAX(id) FROM recordings), 0),
                     COALESCE((SELECT last_id FROM recording_id_sequence WHERE singleton = 1), 0)) + 1,
                 ?1, ?2)",
        params![path_text, audio.millis_at(audio.sample_count()) as i64],
    ) {
        let _ = fs::remove_file(&path);
        return Err(database::db_error(error));
    }
    Ok(path_text.to_owned())
}

#[tauri::command]
pub async fn get_recording_library(window: WebviewWindow) -> Result<RecordingLibrary, String> {
    if window.label() != "main" {
        return Err("请在主窗口查看录音。".into());
    }
    let directory = app_data_dir(window.app_handle())?;
    spawn_blocking(move || {
        let mut db = database::open(&directory)?;
        let snapshot = db.transaction().map_err(database::db_error)?;
        Ok(RecordingLibrary {
            groups: read_recording_groups(&snapshot)?,
            recordings: read_recordings(&snapshot)?,
            ungrouped_name: read_ungrouped_name(&snapshot)?,
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

fn read_recording_groups(db: &Connection) -> Result<Vec<RecordingGroup>, String> {
    let mut statement = db
        .prepare("SELECT id, name FROM recording_groups WHERE id > 0 ORDER BY id")
        .map_err(database::db_error)?;
    statement
        .query_map([], |row| {
            Ok(RecordingGroup {
                id: row.get(0)?,
                name: row.get(1)?,
            })
        })
        .map_err(database::db_error)?
        .collect::<Result<_, _>>()
        .map_err(database::db_error)
}

fn read_ungrouped_name(db: &Connection) -> Result<String, String> {
    db.query_row(
        "SELECT name FROM recording_groups WHERE id = 0",
        [],
        |row| row.get(0),
    )
    .optional()
    .map(|name| name.unwrap_or_else(|| UNGROUPED_NAME.to_owned()))
    .map_err(database::db_error)
}

#[tauri::command]
pub async fn create_recording_group(window: WebviewWindow, name: String) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请在主窗口新建录音分组。".into());
    }
    let app = window.app_handle();
    let directory = app_data_dir(app)?;
    spawn_blocking(move || insert_recording_group(&database::open(&directory)?, &name))
        .await
        .map_err(|error| error.to_string())??;
    notify(app);
    Ok(())
}

fn insert_recording_group(db: &Connection, name: &str) -> Result<(), String> {
    let name = name.trim();
    if name.is_empty() || name == UNGROUPED_NAME || name.chars().any(char::is_control) {
        return Err("请输入有效的分组名称。".into());
    }
    let inserted = db
        .execute(
            "INSERT INTO recording_groups (name) VALUES (?1) ON CONFLICT(name) DO NOTHING",
            [name],
        )
        .map_err(database::db_error)?;
    if inserted == 0 {
        return Err("已存在同名分组。".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn rename_recording_group(
    window: WebviewWindow,
    group_id: Option<i64>,
    name: String,
) -> Result<String, String> {
    if window.label() != "main" {
        return Err("请在主窗口修改录音分组名称。".into());
    }
    let app = window.app_handle();
    let directory = app_data_dir(app)?;
    let name = spawn_blocking(move || {
        update_recording_group_name(&database::open(&directory)?, group_id, &name)
    })
    .await
    .map_err(|error| error.to_string())??;
    notify(app);
    Ok(name)
}

fn update_recording_group_name(
    db: &Connection,
    group_id: Option<i64>,
    name: &str,
) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty()
        || name.chars().any(char::is_control)
        || (group_id.is_some() && name == UNGROUPED_NAME)
    {
        return Err("请输入有效的分组名称。".into());
    }

    // ID 0 stores the label for recordings whose group_id is NULL.
    let updated = match group_id {
        Some(id) => db.execute(
            "UPDATE recording_groups SET name = ?1 WHERE id = ?2 AND id > 0",
            params![name, id],
        ),
        None => db.execute(
            "INSERT INTO recording_groups (id, name) VALUES (0, ?1)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name",
            [name],
        ),
    };

    match updated {
        Ok(0) => Err("找不到这个录音分组。".into()),
        Ok(_) => Ok(name.to_owned()),
        Err(error)
            if error.sqlite_error().is_some_and(|failure| {
                failure.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE
            }) =>
        {
            Err("已存在同名分组。".into())
        }
        Err(error) => Err(database::db_error(error)),
    }
}

#[tauri::command]
pub async fn move_recording_to_group(
    window: WebviewWindow,
    id: i64,
    group_id: Option<i64>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请在主窗口移动录音。".into());
    }
    let app = window.app_handle();
    let directory = app_data_dir(app)?;
    spawn_blocking(move || update_recording_group(&database::open(&directory)?, id, group_id))
        .await
        .map_err(|error| error.to_string())??;
    notify(app);
    Ok(())
}

fn update_recording_group(db: &Connection, id: i64, group_id: Option<i64>) -> Result<(), String> {
    let updated = db
        .execute(
            "UPDATE recordings SET group_id = ?1
             WHERE id = ?2 AND (?1 IS NULL OR EXISTS (
                 SELECT 1 FROM recording_groups WHERE id = ?1 AND id > 0
             ))",
            params![group_id, id],
        )
        .map_err(database::db_error)?;
    if updated == 0 {
        return Err("找不到这条录音或目标分组。".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn rename_recording(
    window: WebviewWindow,
    id: i64,
    name: String,
) -> Result<String, String> {
    if window.label() != "main" {
        return Err("请在主窗口修改录音名称。".into());
    }
    let app = window.app_handle();
    let directory = app_data_dir(app)?;
    let name =
        spawn_blocking(move || update_recording_name(&database::open(&directory)?, id, &name))
            .await
            .map_err(|error| error.to_string())??;
    notify(app);
    Ok(name)
}

fn update_recording_name(db: &Connection, id: i64, name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().any(char::is_control) {
        return Err("请输入有效的单行录音名称。".into());
    }
    let updated = db
        .execute(
            "UPDATE recordings SET name = ?1 WHERE id = ?2",
            params![name, id],
        )
        .map_err(database::db_error)?;
    if updated == 0 {
        return Err("找不到这条录音。".into());
    }
    Ok(name.to_owned())
}

#[tauri::command]
pub async fn delete_recording(window: WebviewWindow, id: i64) -> Result<Option<String>, String> {
    if window.label() != "main" {
        return Err("请在主窗口删除录音。".into());
    }
    let app = window.app_handle();
    let directory = app_data_dir(app)?;
    let warning = spawn_blocking(move || remove_recording(&directory, id))
        .await
        .map_err(|error| error.to_string())??;
    notify(app);
    Ok(warning)
}

fn remove_recording(app_data: &Path, id: i64) -> Result<Option<String>, String> {
    let mut db = database::open(app_data)?;
    let transaction = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(database::db_error)?;
    let path: Option<String> = transaction
        .query_row(
            "DELETE FROM recordings WHERE id = ?1 RETURNING path",
            [id],
            |row| row.get(0),
        )
        .optional()
        .map_err(database::db_error)?;
    let Some(path) = path else {
        return Ok(None);
    };
    // An in-flight transcription may still hold this ID after deletion.
    transaction
        .execute(
            "INSERT INTO recording_id_sequence (singleton, last_id) VALUES (1, ?1)
             ON CONFLICT(singleton) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)",
            [id],
        )
        .map_err(database::db_error)?;

    let path = Path::new(&path);
    let file_error = |error| format!("无法删除录音文件。{error}");
    let file = match dunce::canonicalize(path) {
        Ok(file) => file,
        Err(error) if error.kind() == ErrorKind::NotFound => {
            transaction.commit().map_err(database::db_error)?;
            return Ok(None);
        }
        Err(error) => return Err(file_error(error)),
    };
    let root = dunce::canonicalize(app_data).map_err(file_error)?;
    let recordings = root.join(RECORDINGS_FOLDER);
    let filename = path.file_name().ok_or("录音文件路径无效。")?;
    if path.parent() != Some(app_data.join(RECORDINGS_FOLDER).as_path())
        || file != recordings.join(filename)
        || !file.is_file()
    {
        return Err("录音文件路径无效。".into());
    }

    let staging = Builder::new()
        .prefix(".deleted-recording-")
        .tempdir_in(&recordings)
        .map_err(file_error)?;
    let backup = staging.path().join(filename);
    fs::rename(&file, &backup).map_err(file_error)?;
    if let Err(error) = transaction.commit() {
        if let Err(restore_error) = fs::rename(&backup, &file) {
            let _ = staging.keep();
            return Err(format!(
                "{} 无法恢复录音文件，文件仍保存在 {}。{restore_error}",
                database::db_error(error),
                backup.display()
            ));
        }
        return Err(database::db_error(error));
    }
    Ok(staging
        .close()
        .err()
        .map(|error| format!("录音已从列表移除，但音频文件无法清理。{error}")))
}

#[tauri::command]
pub async fn get_recording_waveform(
    window: WebviewWindow,
    id: i64,
) -> Result<WaveformLevels, String> {
    if window.label() != "main" {
        return Err("请在主窗口查看录音。".into());
    }
    let directory = app_data_dir(window.app_handle())?;
    spawn_blocking(move || {
        let path: String = database::open(&directory)?
            .query_row("SELECT path FROM recordings WHERE id = ?1", [id], |row| {
                row.get(0)
            })
            .optional()
            .map_err(database::db_error)?
            .ok_or("找不到这条录音。")?;
        let file = fs::File::open(path).map_err(|error| error.to_string())?;
        waveform_levels(BufReader::with_capacity(64 * 1024, file))
    })
    .await
    .map_err(|error| error.to_string())?
}

fn read_recordings(db: &Connection) -> Result<Vec<Recording>, String> {
    let mut speakers = db
        .prepare("SELECT recording_id, speaker_id, name FROM recording_speakers")
        .map_err(database::db_error)?;
    let mut names = BTreeMap::<i64, BTreeMap<u32, String>>::new();
    let speaker_rows = speakers
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .map_err(database::db_error)?;
    for row in speaker_rows {
        let (recording, speaker, name) = row.map_err(database::db_error)?;
        names.entry(recording).or_default().insert(speaker, name);
    }

    let mut statement = db
        .prepare(
            "SELECT recordings.id, path, duration_ms, created_at, segments, status, error,
                jobs.recording_id IS NOT NULL, recordings.name, recordings.group_id
             FROM recordings LEFT JOIN recording_speaker_jobs AS jobs
                ON jobs.recording_id = recordings.id
             ORDER BY recordings.id DESC",
        )
        .map_err(database::db_error)?;
    let mut rows = statement.query([]).map_err(database::db_error)?;
    let mut recordings = Vec::new();
    while let Some(row) = rows.next().map_err(database::db_error)? {
        let segments: String = row.get(4).map_err(database::db_error)?;
        let id = row.get(0).map_err(database::db_error)?;
        recordings.push(Recording {
            id,
            name: row.get(8).map_err(database::db_error)?,
            group_id: row.get(9).map_err(database::db_error)?,
            path: row.get(1).map_err(database::db_error)?,
            duration_ms: row.get(2).map_err(database::db_error)?,
            created_at: row.get(3).map_err(database::db_error)?,
            segments: serde_json::from_str(&segments).map_err(|error| error.to_string())?,
            status: row.get(5).map_err(database::db_error)?,
            error: row.get(6).map_err(database::db_error)?,
            speaker_names: names.remove(&id).unwrap_or_default(),
            uses_speaker_transcription: row.get(7).map_err(database::db_error)?,
        });
    }
    Ok(recordings)
}

#[tauri::command]
pub async fn retry_recording_transcription(window: WebviewWindow, id: i64) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请在主窗口重试转写。".into());
    }
    let app = window.app_handle();
    let directory = app_data_dir(app)?;
    let endpoint = qwen_asr::credentials(app)?.map(|config| config.endpoint());
    spawn_blocking(move || {
        let mut db = database::open(&directory)?;
        let transaction = db.transaction().map_err(database::db_error)?;
        let updated = transaction
            .execute(
                "UPDATE recordings SET status = 'queued', error = NULL
             WHERE id = ?1 AND status = 'failed'",
                [id],
            )
            .map_err(database::db_error)?;
        if let Some(endpoint) = endpoint.filter(|_| updated != 0) {
            transaction
                .execute(
                    "UPDATE recording_speaker_jobs SET endpoint = ?1, task_id = NULL
                 WHERE recording_id = ?2 AND endpoint != ?1",
                    params![endpoint, id],
                )
                .map_err(database::db_error)?;
        }
        transaction.commit().map_err(database::db_error)
    })
    .await
    .map_err(|error| error.to_string())??;
    notify(app);
    schedule(app, false, false);
    Ok(())
}

#[tauri::command]
pub async fn transcribe_recording_speakers(window: WebviewWindow, id: i64) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请在主窗口按说话人重新转写。".into());
    }
    let app = window.app_handle();
    let config = qwen_asr::credentials(app)?.ok_or("请先在模型配置中启用说话人分离。")?;
    let directory = app_data_dir(app)?;
    spawn_blocking(move || {
        queue_speaker_upgrade(&mut database::open(&directory)?, id, &config.endpoint())
    })
    .await
    .map_err(|error| error.to_string())??;
    notify(app);
    schedule(app, false, false);
    Ok(())
}

fn queue_speaker_upgrade(db: &mut Connection, id: i64, endpoint: &str) -> Result<(), String> {
    let transaction = db.transaction().map_err(database::db_error)?;
    let updated = transaction
        .execute(
            "UPDATE recordings SET status = 'queued', error = NULL
         WHERE id = ?1 AND status = 'ready'
           AND NOT EXISTS (SELECT 1 FROM recording_speaker_jobs WHERE recording_id = ?1)",
            [id],
        )
        .map_err(database::db_error)?;
    if updated == 0 {
        return Err("此录音已提交说话人转写，或当前无法重新转写。".into());
    }
    transaction
        .execute(
            "INSERT INTO recording_speaker_jobs (recording_id, endpoint) VALUES (?1, ?2)",
            params![id, endpoint],
        )
        .map_err(database::db_error)?;
    transaction.commit().map_err(database::db_error)
}

#[tauri::command]
pub async fn rename_recording_speaker(
    window: WebviewWindow,
    id: i64,
    speaker_id: u32,
    name: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请在主窗口编辑说话人名称。".into());
    }
    let app = window.app_handle();
    let directory = app_data_dir(app)?;
    spawn_blocking(move || {
        rename_speaker(&database::open(&directory)?, id, speaker_id, name.trim())
    })
    .await
    .map_err(|error| error.to_string())??;
    notify(app);
    Ok(())
}

fn rename_speaker(db: &Connection, id: i64, speaker_id: u32, name: &str) -> Result<(), String> {
    if name.chars().count() > 40 || name.chars().any(char::is_control) {
        return Err("说话人名称最多 40 个字，请使用单行文字。".into());
    }
    let segments: String = db
        .query_row(
            "SELECT segments FROM recordings WHERE id = ?1",
            [id],
            |row| row.get(0),
        )
        .optional()
        .map_err(database::db_error)?
        .ok_or("找不到这条录音。")?;
    let segments: Vec<TranscriptSegment> =
        serde_json::from_str(&segments).map_err(|error| error.to_string())?;
    if !segments
        .iter()
        .any(|segment| segment.speaker_id == Some(speaker_id))
    {
        return Err("找不到这位说话人。".into());
    }
    if name.is_empty() {
        db.execute(
            "DELETE FROM recording_speakers WHERE recording_id = ?1 AND speaker_id = ?2",
            params![id, speaker_id],
        )
        .map_err(database::db_error)?;
    } else {
        db.execute(
            "INSERT INTO recording_speakers (recording_id, speaker_id, name)
             VALUES (?1, ?2, ?3) ON CONFLICT(recording_id, speaker_id) DO UPDATE SET name = excluded.name",
            params![id, speaker_id, name],
        ).map_err(database::db_error)?;
    }
    Ok(())
}

pub fn schedule(app: &AppHandle, recover: bool, include_unconfigured: bool) {
    let app = app.clone();
    async_runtime::spawn(async move {
        let queue = app.state::<TranscriptionQueue>();
        let _worker = queue.0.lock().await;
        if let Err(error) = process_queue(&app, recover, include_unconfigured).await {
            eprintln!("录音转写队列：{error}");
        }
    });
}

async fn process_queue(
    app: &AppHandle,
    recover: bool,
    include_unconfigured: bool,
) -> Result<(), String> {
    let mut db = database::open(&app_data_dir(app)?)?;
    if recover {
        let changed = db
            .execute(
                "UPDATE recordings SET status = 'queued' WHERE status = 'transcribing'",
                [],
            )
            .map_err(database::db_error)?;
        if changed > 0 {
            notify(app);
        }
    }
    if include_unconfigured
        && (matches!(qwen_asr::credentials(app), Ok(Some(_)))
            || matches!(deepseek_asr::api_key(app), Ok(Some(_))))
    {
        db.execute(
            "UPDATE recordings SET status = 'queued' WHERE status = 'awaiting_config'",
            [],
        )
        .map_err(database::db_error)?;
    }

    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|error| error.to_string())?;
    loop {
        let next = db
            .query_row(
                "SELECT id, path, segments, duration_ms FROM recordings
                 WHERE status = 'queued' ORDER BY id LIMIT 1",
                [],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, i64>(3)?,
                    ))
                },
            )
            .optional()
            .map_err(database::db_error)?;
        let Some((id, path, segments, duration_ms)) = next else {
            return Ok(());
        };
        if !update_status(&db, id, "transcribing", None)? {
            continue;
        }
        notify(app);

        let result = match qwen_asr::credentials(app) {
            Ok(Some(config)) => {
                transcribe_speakers(&client, &config, &mut db, id, &path, duration_ms as u64).await
            }
            Ok(None) if speaker_job(&db, id)?.is_some() => Ok(false),
            Ok(None) => transcribe_deepseek(app, &client, &mut db, id, path, segments).await,
            Err(error) => Err(error),
        };
        let (status, error) = match &result {
            Ok(true) => ("ready", None),
            Ok(false) => ("awaiting_config", None),
            Err(error) => ("failed", Some(error.as_str())),
        };
        update_status(&db, id, status, error)?;
        notify(app);
    }
}

fn update_status(
    db: &Connection,
    id: i64,
    status: &str,
    error: Option<&str>,
) -> Result<bool, String> {
    let changed = db
        .execute(
            "UPDATE recordings SET status = ?1, error = ?2 WHERE id = ?3",
            params![status, error, id],
        )
        .map_err(database::db_error)?;
    Ok(changed > 0)
}

fn recording_exists(db: &Connection, id: i64) -> Result<bool, String> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM recordings WHERE id = ?1)",
        [id],
        |row| row.get(0),
    )
    .map_err(database::db_error)
}

fn speaker_job(db: &Connection, id: i64) -> Result<Option<(String, Option<String>)>, String> {
    db.query_row(
        "SELECT endpoint, task_id FROM recording_speaker_jobs WHERE recording_id = ?1",
        [id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .optional()
    .map_err(database::db_error)
}

async fn transcribe_speakers(
    client: &reqwest::Client,
    config: &qwen_asr::Credentials,
    db: &mut Connection,
    id: i64,
    path: &str,
    duration_ms: u64,
) -> Result<bool, String> {
    let endpoint = config.endpoint();
    let task_id = match speaker_job(db, id)? {
        Some((submitted_endpoint, _)) if submitted_endpoint != endpoint => {
            return Err("百炼业务空间已变更。重试后将使用当前配置重新提交录音。".into());
        }
        Some((_, task_id)) => task_id,
        None => {
            db.execute(
                "INSERT INTO recording_speaker_jobs (recording_id, endpoint) VALUES (?1, ?2)",
                params![id, endpoint],
            )
            .map_err(database::db_error)?;
            None
        }
    };
    let task_id = match task_id {
        Some(task_id) => task_id,
        None => {
            let task_id = qwen_asr::submit(client, config, Path::new(path)).await?;
            set_speaker_task(db, id, Some(&task_id))?;
            if let Err(error) = database::record_model_usage(
                db,
                database::UsageScene::Recordings,
                "speechRecognition",
                qwen_asr::MODEL,
                None,
                0,
            ) {
                eprintln!("无法保存模型用量。{error}");
            }
            tokio::time::sleep(SPEAKER_POLL_INTERVAL).await;
            task_id
        }
    };
    let deadline = Instant::now() + Duration::from_secs(30 * 60);
    loop {
        if !recording_exists(db, id)? {
            return Ok(false);
        }
        match qwen_asr::poll(client, config, &task_id).await? {
            qwen_asr::PollResult::Complete(sentences) => {
                let mut segments: Vec<_> = sentences
                    .into_iter()
                    .filter_map(|sentence| sentence.into_segment(duration_ms))
                    .collect();
                segments.sort_by_key(|segment| segment.start_ms);
                save_segment(db, id, &segments)?;
                return Ok(true);
            }
            qwen_asr::PollResult::Expired => {
                set_speaker_task(db, id, None)?;
                return Err("百炼转写任务已过期，重试后将重新提交录音。".into());
            }
            qwen_asr::PollResult::Failed(error) => {
                set_speaker_task(db, id, None)?;
                return Err(error);
            }
            qwen_asr::PollResult::Pending if Instant::now() >= deadline => {
                return Err("百炼转写仍在处理。重试可继续查询原任务。".into());
            }
            qwen_asr::PollResult::Pending => tokio::time::sleep(SPEAKER_POLL_INTERVAL).await,
        }
    }
}

fn set_speaker_task(db: &Connection, id: i64, task_id: Option<&str>) -> Result<(), String> {
    db.execute(
        "UPDATE recording_speaker_jobs SET task_id = ?1 WHERE recording_id = ?2",
        params![task_id, id],
    )
    .map_err(database::db_error)?;
    Ok(())
}

async fn transcribe_deepseek(
    app: &AppHandle,
    client: &reqwest::Client,
    db: &mut Connection,
    id: i64,
    path: String,
    segments: String,
) -> Result<bool, String> {
    let Some(mut key) = deepseek_asr::api_key(app)? else {
        return Ok(false);
    };
    let wav = spawn_blocking(move || fs::read(path))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| format!("无法读取录音文件。{error}"))?;
    let audio = RecordingAudio::from_wav(&wav)?;
    let mut segments: Vec<TranscriptSegment> =
        serde_json::from_str(&segments).map_err(|error| error.to_string())?;
    let mut start = segments.last().map_or(0, |segment| segment.end_sample);

    while start < audio.sample_count() {
        if !recording_exists(db, id)? {
            return Ok(false);
        }
        let end = audio.segment_end(start);
        let text = deepseek_asr::transcribe(
            app,
            database::UsageScene::Recordings,
            client,
            &key,
            audio.segment_wav(start, end)?,
        )
        .await?;
        segments.push(TranscriptSegment {
            start_ms: audio.millis_at(start),
            end_ms: audio.millis_at(end),
            end_sample: end,
            text,
            speaker_id: None,
        });
        save_segment(db, id, &segments)?;
        notify(app);
        start = end;
        if start < audio.sample_count() {
            let Some(current_key) = deepseek_asr::api_key(app)? else {
                return Ok(false);
            };
            key = current_key;
        }
    }
    Ok(true)
}

fn save_segment(db: &Connection, id: i64, segments: &[TranscriptSegment]) -> Result<(), String> {
    let transcript = segments
        .iter()
        .filter(|segment| !segment.text.is_empty())
        .map(|segment| segment.text.as_str())
        .collect::<Vec<_>>()
        .join("\n");
    let json = serde_json::to_string(segments).map_err(|error| error.to_string())?;
    db.execute(
        "UPDATE recordings SET segments = ?1, transcript = ?2 WHERE id = ?3",
        params![json, transcript, id],
    )
    .map_err(database::db_error)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deleting_recordings_removes_audio_and_transcription_without_reusing_ids() {
        let directory = tempfile::tempdir().unwrap();
        let app_data = directory.path();
        let rate = 16_000u32;
        let mut body = Vec::from(rate.to_le_bytes());
        body.resize(4 + rate as usize * 2, 0);
        let remaining_path = persist_recording(app_data, &body).unwrap();
        let deleted_path = persist_recording(app_data, &body).unwrap();
        let db = database::open(app_data).unwrap();
        let id = read_recordings(&db).unwrap()[0].id;
        db.execute(
            "INSERT INTO recording_speaker_jobs (recording_id, endpoint) VALUES (?1, 'asr')",
            [id],
        )
        .unwrap();
        db.execute(
            "INSERT INTO recording_speakers (recording_id, speaker_id, name) VALUES (?1, 0, '主持人')",
            [id],
        )
        .unwrap();

        assert_eq!(remove_recording(app_data, id).unwrap(), None);
        assert!(!Path::new(&deleted_path).exists());
        assert!(Path::new(&remaining_path).is_file());
        assert_eq!(read_recordings(&db).unwrap().len(), 1);
        assert!(speaker_job(&db, id).unwrap().is_none());
        let speakers: i64 = db
            .query_row("SELECT count(*) FROM recording_speakers", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(speakers, 0);

        let next_path = persist_recording(app_data, &body).unwrap();
        let next_id = read_recordings(&db).unwrap()[0].id;
        assert!(next_id > id);
        assert!(!update_status(&db, id, "ready", None).unwrap());
        assert_eq!(remove_recording(app_data, id).unwrap(), None);
        assert!(Path::new(&next_path).is_file());
        fs::remove_file(next_path).unwrap();
        assert_eq!(remove_recording(app_data, next_id).unwrap(), None);
        assert_eq!(read_recordings(&db).unwrap().len(), 1);
    }

    #[test]
    fn saved_audio_and_partial_transcript_remain_available_after_reopening() {
        let directory = tempfile::tempdir().unwrap();
        let app_data = directory.path();
        let rate = 16_000u32;
        let mut body = Vec::from(rate.to_le_bytes());
        body.resize(4 + rate as usize * 2, 0);
        let path = persist_recording(app_data, &body).unwrap();
        assert_eq!(
            Path::new(&path).parent(),
            Some(app_data.join(RECORDINGS_FOLDER).as_path())
        );
        assert_eq!(fs::read(path).unwrap().len(), 44 + rate as usize * 2);

        let db = database::open(app_data).unwrap();
        let entry = read_recordings(&db).unwrap().pop().unwrap();
        assert_eq!(entry.duration_ms, 1_000);
        assert_eq!(entry.status, "queued");
        save_segment(
            &db,
            entry.id,
            &[TranscriptSegment {
                start_ms: 0,
                end_ms: 500,
                end_sample: 8_000,
                text: "你好".into(),
                speaker_id: None,
            }],
        )
        .unwrap();
        update_status(&db, entry.id, "failed", Some("超时")).unwrap();
        drop(db);

        let db = database::open(app_data).unwrap();
        let entry = read_recordings(&db).unwrap().pop().unwrap();
        assert_eq!(entry.error.as_deref(), Some("超时"));
        assert_eq!(entry.segments[0].end_sample, 8_000);
        let transcript: String = db
            .query_row("SELECT transcript FROM recordings", [], |row| row.get(0))
            .unwrap();
        assert_eq!(transcript, "你好");
    }

    #[test]
    fn existing_recording_can_be_renamed_and_keeps_its_name_after_reopening() {
        let directory = tempfile::tempdir().unwrap();
        let app_data = directory.path();
        let db = database::open(app_data).unwrap();
        db.execute_batch(
            "ALTER TABLE recordings DROP COLUMN name;
             INSERT INTO recordings (path, duration_ms) VALUES ('existing.wav', 1000);",
        )
        .unwrap();
        drop(db);

        let db = database::open(app_data).unwrap();
        let entry = read_recordings(&db).unwrap().pop().unwrap();
        assert!(entry.name.is_none());
        assert_eq!(
            update_recording_name(&db, entry.id, "  项目讨论  ").unwrap(),
            "项目讨论"
        );
        assert!(update_recording_name(&db, entry.id, " ").is_err());
        assert!(update_recording_name(&db, entry.id + 1, "其他录音").is_err());
        drop(db);

        let db = database::open(app_data).unwrap();
        let entry = read_recordings(&db).unwrap().pop().unwrap();
        assert_eq!(entry.name.as_deref(), Some("项目讨论"));
        assert_eq!(entry.path, "existing.wav");
    }

    #[test]
    fn existing_recording_can_move_between_a_persisted_group_and_ungrouped() {
        let directory = tempfile::tempdir().unwrap();
        let db = database::open(directory.path()).unwrap();
        db.execute_batch(
            "ALTER TABLE recordings DROP COLUMN group_id;
             INSERT INTO recordings (path, duration_ms) VALUES ('existing.wav', 1000);",
        )
        .unwrap();
        drop(db);

        let db = database::open(directory.path()).unwrap();
        let entry = read_recordings(&db).unwrap().pop().unwrap();
        assert_eq!(entry.group_id, None);
        insert_recording_group(&db, "  项目讨论  ").unwrap();
        assert!(insert_recording_group(&db, "项目讨论").is_err());
        let group = read_recording_groups(&db).unwrap().pop().unwrap();
        assert_eq!(group.name, "项目讨论");
        update_recording_group(&db, entry.id, Some(group.id)).unwrap();
        assert!(update_recording_group(&db, entry.id, Some(group.id + 1)).is_err());
        drop(db);

        let db = database::open(directory.path()).unwrap();
        assert_eq!(read_recordings(&db).unwrap()[0].group_id, Some(group.id));
        update_recording_group(&db, entry.id, None).unwrap();
        assert_eq!(read_recordings(&db).unwrap()[0].group_id, None);
    }

    #[test]
    fn renaming_groups_persists_the_names_and_preserves_recording_membership() {
        let directory = tempfile::tempdir().unwrap();
        let db = database::open(directory.path()).unwrap();
        assert_eq!(read_ungrouped_name(&db).unwrap(), UNGROUPED_NAME);
        insert_recording_group(&db, "会议").unwrap();
        let id = read_recording_groups(&db).unwrap()[0].id;
        db.execute(
            "INSERT INTO recordings (path, duration_ms, group_id) VALUES
                 ('meeting.wav', 1000, ?1), ('ungrouped.wav', 1000, NULL)",
            [id],
        )
        .unwrap();

        assert_eq!(
            update_recording_group_name(&db, None, "会议").unwrap_err(),
            "已存在同名分组。"
        );
        assert!(update_recording_group_name(&db, Some(id), " ").is_err());
        assert_eq!(
            update_recording_group_name(&db, None, "  收件箱  ").unwrap(),
            "收件箱"
        );
        assert!(insert_recording_group(&db, "收件箱").is_err());
        assert_eq!(
            update_recording_group_name(&db, Some(id), "收件箱").unwrap_err(),
            "已存在同名分组。"
        );
        assert_eq!(
            update_recording_group_name(&db, Some(id), "项目会议").unwrap(),
            "项目会议"
        );
        drop(db);

        let db = database::open(directory.path()).unwrap();
        assert_eq!(read_ungrouped_name(&db).unwrap(), "收件箱");
        let groups = read_recording_groups(&db).unwrap();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].id, id);
        assert_eq!(groups[0].name, "项目会议");
        let recordings = read_recordings(&db).unwrap();
        assert_eq!(recordings[0].group_id, None);
        assert_eq!(recordings[1].group_id, Some(id));
        assert!(update_recording_group(&db, recordings[0].id, Some(0)).is_err());
    }

    #[test]
    fn queues_an_existing_transcript_and_persists_recording_scoped_speaker_names() {
        let directory = tempfile::tempdir().unwrap();
        let app_data = directory.path();
        let mut db = database::open(app_data).unwrap();
        db.execute(
            r#"INSERT INTO recordings (path, duration_ms, status, transcript, segments)
             VALUES ('existing.wav', 1000, 'ready', '旧转写',
                 '[{"startMs":0,"endMs":1000,"endSample":16000,"text":"旧转写"}]')"#,
            [],
        )
        .unwrap();
        let id = db.last_insert_rowid();
        queue_speaker_upgrade(&mut db, id, "test-endpoint").unwrap();
        assert!(queue_speaker_upgrade(&mut db, id, "test-endpoint").is_err());
        let entry = read_recordings(&db).unwrap().pop().unwrap();
        assert_eq!(entry.status, "queued");
        assert!(entry.uses_speaker_transcription);
        assert_eq!(entry.segments[0].text, "旧转写");
        assert_eq!(entry.segments[0].speaker_id, None);

        set_speaker_task(&db, id, Some("test-task")).unwrap();
        save_segment(
            &db,
            id,
            &[TranscriptSegment {
                start_ms: 200,
                end_ms: 1000,
                end_sample: 0,
                text: "新转写".into(),
                speaker_id: Some(0),
            }],
        )
        .unwrap();
        assert!(rename_speaker(&db, id, 1, "其他人").is_err());
        rename_speaker(&db, id, 0, "主持人").unwrap();
        drop(db);

        let db = database::open(app_data).unwrap();
        assert_eq!(
            speaker_job(&db, id).unwrap().unwrap().1.as_deref(),
            Some("test-task")
        );
        assert_eq!(read_recordings(&db).unwrap()[0].speaker_names[&0], "主持人");
        rename_speaker(&db, id, 0, "").unwrap();
        assert!(read_recordings(&db).unwrap()[0].speaker_names.is_empty());
    }
}

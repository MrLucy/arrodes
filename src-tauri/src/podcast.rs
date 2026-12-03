mod agents;
mod audio;
mod cover;

use std::{
    fs, io,
    path::{Path, PathBuf},
};

use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, Manager, WebviewWindow,
    async_runtime::{self, spawn_blocking},
};
use tokio::sync::Mutex;

use crate::{
    database::{self, db_error},
    model_config::ModelClient,
};

const CHANGED_EVENT: &str = "note-podcast-changed";

#[derive(Default)]
pub struct PodcastQueue {
    audio: Mutex<()>,
    cover: Mutex<()>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChapterTime {
    title: String,
    start_ms: u64,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct TranscriptCue {
    start_ms: u64,
    speaker_index: usize,
    text: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Episode {
    title: String,
    duration_ms: u64,
    speakers: Vec<String>,
    chapters: Vec<ChapterTime>,
    waveform: Vec<u8>,
    #[serde(default)]
    transcript_cues: Vec<TranscriptCue>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PublishedPodcast {
    path: String,
    episode: Option<Episode>,
    transcript: String,
    cover: cover::Cover,
    outdated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    status: String,
    stage: String,
    completed_segments: i64,
    total_segments: i64,
    outdated: bool,
    error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PodcastState {
    progress: Option<Progress>,
    published: Option<PublishedPodcast>,
}

struct Job {
    id: i64,
    note_id: i64,
    title: String,
    markdown: String,
    briefs: String,
    plan: Option<String>,
    scripts: String,
}

fn app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|error| format!("无法定位应用数据目录。{error}"))
}

fn require_main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请在主窗口生成笔记播客。".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn get_note_podcast(window: WebviewWindow, note_id: i64) -> Result<PodcastState, String> {
    require_main(&window)?;
    let directory = app_data_dir(window.app_handle())?;
    spawn_blocking(move || read_state(&database::open(&directory)?, note_id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn start_note_podcast(
    window: WebviewWindow,
    note_id: i64,
    retry: bool,
) -> Result<(), String> {
    require_main(&window)?;
    let app = window.app_handle();
    let directory = app_data_dir(app)?;
    spawn_blocking(move || enqueue(&mut database::open(&directory)?, note_id, retry))
        .await
        .map_err(|error| error.to_string())??;
    notify(app, note_id);
    schedule(app, false);
    Ok(())
}

fn read_state(db: &Connection, note_id: i64) -> Result<PodcastState, String> {
    let db = db.unchecked_transaction().map_err(db_error)?;
    let (path, transcript): (Option<String>, String) = db
        .query_row(
            "SELECT podcast_path, podcast_transcript FROM notes WHERE id = ?1",
            [note_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(db_error)?
        .ok_or("笔记不存在。")?;
    let progress = db
        .query_row(
            "SELECT job.status, job.stage, job.completed_segments, job.total_segments,
                (job.source_title <> note.title OR job.source_markdown <> note.content), job.error
         FROM podcast_jobs job JOIN notes note ON note.id = job.note_id
         WHERE job.note_id = ?1 ORDER BY job.id DESC LIMIT 1",
            [note_id],
            |row| {
                Ok(Progress {
                    status: row.get(0)?,
                    stage: row.get(1)?,
                    completed_segments: row.get(2)?,
                    total_segments: row.get(3)?,
                    outdated: row.get(4)?,
                    error: row.get(5)?,
                })
            },
        )
        .optional()
        .map_err(db_error)?;
    let published = if let Some(path) = path {
        let record: Option<(i64, String, bool)> = db.query_row(
            "SELECT job.id, job.episode, (job.source_title <> note.title OR job.source_markdown <> note.content)
             FROM podcast_jobs job JOIN notes note ON note.id = job.note_id
             WHERE job.note_id = ?1 AND job.status = 'ready' ORDER BY job.id DESC LIMIT 1",
            [note_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        ).optional().map_err(db_error)?;
        let (episode, outdated, cover) = match record {
            Some((id, metadata, outdated)) => (
                Some(decode(&metadata)?),
                outdated,
                cover::state(&db, id, Path::new(&path))?,
            ),
            None => (None, false, cover::Cover::default()),
        };
        Some(PublishedPodcast {
            path,
            episode,
            transcript,
            cover,
            outdated,
        })
    } else {
        None
    };
    db.commit().map_err(db_error)?;
    Ok(PodcastState {
        progress,
        published,
    })
}

fn enqueue(db: &mut Connection, note_id: i64, retry: bool) -> Result<(), String> {
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let recent: Option<(i64, String)> = tx
        .query_row(
            "SELECT id, status FROM podcast_jobs WHERE note_id = ?1 ORDER BY id DESC LIMIT 1",
            [note_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(db_error)?;
    if recent
        .as_ref()
        .is_some_and(|(_, status)| matches!(status.as_str(), "queued" | "running"))
    {
        return Ok(());
    }
    if retry {
        let (id, _) = recent
            .filter(|(_, status)| status == "failed")
            .ok_or("没有可重试的播客任务。")?;
        tx.execute(
            "UPDATE podcast_jobs SET status = 'queued', error = NULL WHERE id = ?1",
            [id],
        )
        .map_err(db_error)?;
    } else {
        let (title, markdown): (String, String) = tx
            .query_row(
                "SELECT title, content FROM notes WHERE id = ?1",
                [note_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(db_error)?
            .ok_or("笔记不存在。")?;
        if markdown.trim().is_empty() {
            return Err("请先在笔记中填写正文。".into());
        }
        if markdown.chars().count() > agents::MAX_SOURCE_CHARS {
            return Err("笔记正文超过 16 万字符，请缩短后再生成播客。".into());
        }
        tx.execute(
            "INSERT INTO podcast_jobs (note_id, source_title, source_markdown) VALUES (?1, ?2, ?3)",
            params![note_id, title, markdown],
        )
        .map_err(db_error)?;
    }
    tx.commit().map_err(db_error)
}

pub fn schedule(app: &AppHandle, recover: bool) {
    if recover {
        cover::schedule(app);
    }
    let app = app.clone();
    async_runtime::spawn(async move {
        let queue = app.state::<PodcastQueue>();
        let _worker = queue.audio.lock().await;
        if let Err(error) = run_queue(&app, recover).await {
            eprintln!("播客队列：{error}");
        }
    });
}

fn notify(app: &AppHandle, note_id: i64) {
    if let Err(error) = app.emit_to("main", CHANGED_EVENT, note_id) {
        eprintln!("无法通知播客状态。{error}");
    }
}

fn recover_jobs(db: &Connection) -> Result<(), String> {
    db.execute(
        "UPDATE podcast_jobs SET status = 'queued' WHERE status = 'running'",
        [],
    )
    .map_err(db_error)?;
    Ok(())
}

fn claim_job(db: &mut Connection) -> Result<Option<Job>, String> {
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let job = tx
        .query_row(
            "SELECT id, note_id, source_title, source_markdown, briefs, plan, scripts
         FROM podcast_jobs WHERE status = 'queued' ORDER BY id LIMIT 1",
            [],
            |row| {
                Ok(Job {
                    id: row.get(0)?,
                    note_id: row.get(1)?,
                    title: row.get(2)?,
                    markdown: row.get(3)?,
                    briefs: row.get(4)?,
                    plan: row.get(5)?,
                    scripts: row.get(6)?,
                })
            },
        )
        .optional()
        .map_err(db_error)?;
    if let Some(job) = &job {
        tx.execute(
            "UPDATE podcast_jobs SET status = 'running' WHERE id = ?1",
            [job.id],
        )
        .map_err(db_error)?;
    }
    tx.commit().map_err(db_error)?;
    Ok(job)
}

async fn run_queue(app: &AppHandle, recover: bool) -> Result<(), String> {
    let directory = app_data_dir(app)?;
    let mut db = database::open(&directory)?;
    if recover {
        recover_jobs(&db)?;
    }
    while let Some(job) = claim_job(&mut db)? {
        notify(app, job.note_id);
        if let Err(error) = generate_episode(app, &directory, &job).await {
            db.execute(
                "UPDATE podcast_jobs SET status = 'failed', error = ?2 WHERE id = ?1 AND status = 'running'",
                params![job.id, error],
            ).map_err(db_error)?;
        }
        notify(app, job.note_id);
    }
    Ok(())
}

fn set_stage(db: &Connection, app: &AppHandle, job: &Job, stage: &str) -> Result<(), String> {
    let updated = db
        .execute(
            "UPDATE podcast_jobs SET stage = ?2 WHERE id = ?1 AND status = 'running'",
            params![job.id, stage],
        )
        .map_err(db_error)?;
    if updated == 0 {
        return Err("播客任务已不存在。".into());
    }
    notify(app, job.note_id);
    Ok(())
}

fn decode<T: serde::de::DeserializeOwned>(data: &str) -> Result<T, String> {
    serde_json::from_str(data).map_err(|_| "无法读取已保存的播客数据，请重新生成播客。".into())
}

fn encode(data: &impl Serialize) -> Result<String, String> {
    serde_json::to_string(data).map_err(|_| "无法保存播客数据。".into())
}

fn cache_path(voice_dir: &Path, job_id: i64) -> PathBuf {
    voice_dir.join(format!(".podcast-{job_id}"))
}

fn output_path(voice_dir: &Path, job_id: i64) -> PathBuf {
    voice_dir.join(format!("podcast-{job_id}.wav"))
}

pub(crate) fn artifact_paths(voice_dir: &Path, job_id: i64) -> [PathBuf; 3] {
    [
        cache_path(voice_dir, job_id),
        output_path(voice_dir, job_id),
        cover::path(voice_dir, job_id),
    ]
}

fn write_job_artifact<T>(
    db: &mut Connection,
    id: i64,
    write: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let running: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM podcast_jobs WHERE id = ?1 AND status = 'running')",
            [id],
            |row| row.get(0),
        )
        .map_err(db_error)?;
    if !running {
        return Err("播客任务已不存在。".into());
    }
    let result = write()?;
    tx.commit().map_err(db_error)?;
    Ok(result)
}

async fn generate_episode(app: &AppHandle, directory: &Path, job: &Job) -> Result<(), String> {
    let mut db = database::open(directory)?;
    let mut briefs: Vec<agents::Brief> = decode(&job.briefs)?;
    let stored_plan: Option<agents::Plan> = job.plan.as_deref().map(decode).transpose()?;
    let mut scripts: Vec<agents::Script> = decode(&job.scripts)?;
    let chunks = agents::markdown_chunks(&job.markdown);
    let needs_chat = briefs.len() < chunks.len()
        || stored_plan
            .as_ref()
            .is_none_or(|plan| scripts.len() < plan.chapters.len());
    let chat = needs_chat
        .then(|| ModelClient::podcast_chat(app))
        .transpose()?;
    let mut speech = None;

    let plan = if let Some(plan) = stored_plan {
        plan
    } else {
        let chat = chat.as_ref().ok_or("缺少播客对话模型。")?;
        let tts = ModelClient::podcast_speech(app)?;
        let catalog = agents::catalog(&db, tts.speech_region())?;
        speech = Some(tts);
        if briefs.len() < chunks.len() {
            set_stage(&db, app, job, "reading")?;
            let languages = agents::languages(&catalog);
            for (index, chunk) in chunks.iter().enumerate().skip(briefs.len()) {
                briefs.push(agents::read(chat, &job.title, chunk, index, &languages).await?);
                db.execute(
                    "UPDATE podcast_jobs SET briefs = ?2 WHERE id = ?1",
                    params![job.id, encode(&briefs)?],
                )
                .map_err(db_error)?;
            }
        }
        set_stage(&db, app, job, "planning")?;
        let language = agents::language(&briefs)?;
        let voices = agents::eligible_voices(&catalog, language);
        if voices.len() < 2 {
            return Err(format!(
                "当前语音合成配置没有两款可用于{language}双人播客的音色。"
            ));
        }
        let plan = agents::plan(chat, &job.title, language, &briefs, &voices).await?;
        db.execute(
            "UPDATE podcast_jobs SET plan = ?2 WHERE id = ?1",
            params![job.id, encode(&plan)?],
        )
        .map_err(db_error)?;
        plan
    };
    let voice_dir = directory.join("voice");
    match cover::enqueue(&db, &voice_dir, job.id, &plan.cover_prompt) {
        Ok(true) => cover::schedule(app),
        Ok(false) => {}
        Err(error) => eprintln!("无法安排播客封面生成。{error}"),
    }

    let language = agents::language(&briefs)?;
    if scripts.len() < plan.chapters.len() {
        let chat = chat.as_ref().ok_or("缺少播客对话模型。")?;
        set_stage(&db, app, job, "writing")?;
        for index in scripts.len()..plan.chapters.len() {
            let script = agents::write(chat, language, &plan, index, &briefs, &scripts).await?;
            scripts.push(script);
            db.execute(
                "UPDATE podcast_jobs SET scripts = ?2 WHERE id = ?1",
                params![job.id, encode(&scripts)?],
            )
            .map_err(db_error)?;
        }
    }

    let cache = cache_path(&voice_dir, job.id);
    write_job_artifact(&mut db, job.id, || {
        fs::create_dir_all(&cache).map_err(|error| format!("无法创建播客目录。{error}"))
    })?;
    let total: usize = scripts.iter().map(|script| script.turns.len()).sum();
    db.execute(
        "UPDATE podcast_jobs SET stage = 'synthesizing', total_segments = ?2 WHERE id = ?1",
        params![job.id, total as i64],
    )
    .map_err(db_error)?;
    notify(app, job.note_id);

    let mut segments = Vec::with_capacity(total);
    for (chapter_index, script) in scripts.iter().enumerate() {
        for (turn_index, turn) in script.turns.iter().enumerate() {
            let segment_index = segments.len() + 1;
            let path = cache.join(format!("segment-{segment_index}.wav"));
            if audio::cached_samples(&path)?.is_none() {
                if db.execute(
                        "UPDATE podcast_jobs SET completed_segments = ?2 WHERE id = ?1 AND completed_segments > ?2",
                        params![job.id, segment_index as i64 - 1],
                    ).map_err(db_error)? > 0 {
                        notify(app, job.note_id);
                    }
                if speech.is_none() {
                    let tts = ModelClient::podcast_speech(app)?;
                    let catalog = agents::catalog(&db, tts.speech_region())?;
                    if plan.speakers.iter().any(|speaker| {
                        !catalog
                            .iter()
                            .any(|voice| voice.voice_id == speaker.voice_id)
                    }) {
                        return Err(
                            "当前语音合成区域缺少策划所选的音色，请恢复配置或重新生成。".into()
                        );
                    }
                    speech = Some(tts);
                }
                let voice = &plan.speakers[turn.speaker_index].voice_id;
                let instruction = turn.speech_instruction(language);
                let audio_result = speech
                    .as_ref()
                    .unwrap()
                    .synthesize_wav(turn.text.trim(), voice, audio::SAMPLE_RATE, &instruction)
                    .await
                    .and_then(|wav| {
                        write_job_artifact(&mut db, job.id, || audio::save_segment(&path, &wav))
                    });
                audio_result.map_err(|error| format!("第 {segment_index} 段合成失败。{error}"))?;
            }
            let chapter = (turn_index == 0).then(|| plan.chapters[chapter_index].title.clone());
            segments.push((path, turn.pause, chapter));
            if db.execute(
                "UPDATE podcast_jobs SET completed_segments = ?2 WHERE id = ?1 AND completed_segments < ?2",
                params![job.id, segment_index as i64],
            ).map_err(db_error)? > 0 {
                notify(app, job.note_id);
            }
        }
    }

    set_stage(&db, app, job, "mixing")?;
    let output = output_path(&voice_dir, job.id);
    let mixing_output = output.clone();
    let data_dir = directory.to_owned();
    let job_id = job.id;
    let ((duration_ms, chapters, waveform), start_times) = spawn_blocking(move || {
        let mut mix = audio::Mix::new();
        let mut start_times = Vec::with_capacity(segments.len());
        for (path, pause, chapter) in segments {
            let samples =
                audio::cached_samples(&path)?.ok_or("语音片段已损坏或丢失，请重试生成。")?;
            start_times.push(mix.append(&samples, pause, chapter.as_deref())?);
        }
        let finished = write_job_artifact(&mut database::open(&data_dir)?, job_id, || {
            mix.finish(&mixing_output)
        })?;
        Ok::<_, String>((finished, start_times))
    })
    .await
    .map_err(|error| error.to_string())??;
    let transcript = scripts
        .iter()
        .enumerate()
        .map(|(index, script)| {
            let lines = script
                .turns
                .iter()
                .map(|turn| {
                    format!(
                        "{}：{}",
                        plan.speakers[turn.speaker_index].name,
                        turn.text.trim()
                    )
                })
                .collect::<Vec<_>>()
                .join("\n");
            format!("## {}\n\n{lines}", plan.chapters[index].title)
        })
        .collect::<Vec<_>>()
        .join("\n\n");
    let transcript_cues = scripts
        .iter()
        .flat_map(|script| &script.turns)
        .zip(start_times)
        .map(|(turn, start_ms)| TranscriptCue {
            start_ms,
            speaker_index: turn.speaker_index,
            text: turn.text.trim().to_owned(),
        })
        .collect();
    let episode = Episode {
        title: plan.title,
        duration_ms,
        speakers: plan
            .speakers
            .into_iter()
            .map(|speaker| speaker.name)
            .collect(),
        chapters,
        waveform,
        transcript_cues,
    };
    let discarded = publish(&mut db, job, &output, &transcript, &episode)?;
    clean_cache(&cache);
    for id in discarded {
        let [cache, output, cover] = artifact_paths(&voice_dir, id);
        clean_cache(&cache);
        for artifact in [output, cover] {
            if let Err(error) = fs::remove_file(artifact)
                && error.kind() != io::ErrorKind::NotFound
            {
                eprintln!("无法清理旧版播客文件。{error}");
            }
        }
    }
    Ok(())
}

fn publish(
    db: &mut Connection,
    job: &Job,
    path: &Path,
    transcript: &str,
    episode: &Episode,
) -> Result<Vec<i64>, String> {
    let path = path.to_str().ok_or("播客文件路径包含无法保存的字符。")?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    if tx.execute(
        "UPDATE podcast_jobs SET status = 'ready', episode = ?2 WHERE id = ?1 AND status = 'running'",
        params![job.id, encode(episode)?],
    ).map_err(db_error)? != 1 {
        return Err("播客任务已不存在。".into());
    }
    if tx
        .execute(
            "UPDATE notes SET podcast_path = ?2, podcast_transcript = ?3 WHERE id = ?1",
            params![job.note_id, path, transcript],
        )
        .map_err(db_error)?
        != 1
    {
        return Err("笔记不存在。".into());
    }
    let discarded = {
        let mut query = tx
            .prepare("SELECT id FROM podcast_jobs WHERE note_id = ?1 AND id < ?2")
            .map_err(db_error)?;
        query
            .query_map(params![job.note_id, job.id], |row| row.get(0))
            .map_err(db_error)?
            .collect::<Result<Vec<i64>, _>>()
            .map_err(db_error)?
    };
    tx.execute(
        "DELETE FROM podcast_jobs WHERE note_id = ?1 AND id < ?2",
        params![job.note_id, job.id],
    )
    .map_err(db_error)?;
    tx.commit().map_err(db_error)?;
    Ok(discarded)
}

fn clean_cache(path: &Path) {
    if let Err(error) = fs::remove_dir_all(path)
        && error.kind() != io::ErrorKind::NotFound
    {
        eprintln!("无法清理播客分段缓存。{error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_episodes_without_transcript_cues() {
        let episode: Episode = decode(
            r#"{"title":"旧播客","durationMs":1000,"speakers":[],"chapters":[],"waveform":[]}"#,
        )
        .unwrap();
        assert!(episode.transcript_cues.is_empty());
    }

    #[test]
    fn retries_and_recovers_same_snapshot_then_atomically_replaces_episode() {
        let directory = tempfile::tempdir().unwrap();
        let mut db = database::open(directory.path()).unwrap();
        db.execute("INSERT INTO notes (id, title, content, podcast_path) VALUES (1, '原笔记', '正文', '/old.wav')", []).unwrap();
        enqueue(&mut db, 1, false).unwrap();
        enqueue(&mut db, 1, false).unwrap();
        let first = claim_job(&mut db).unwrap().unwrap();
        assert!(claim_job(&mut db).unwrap().is_none());
        db.execute("UPDATE notes SET content = '新正文' WHERE id = 1", [])
            .unwrap();
        db.execute(
            "UPDATE podcast_jobs SET status = 'failed', completed_segments = 2 WHERE id = ?1",
            [first.id],
        )
        .unwrap();
        let before_retry = read_state(&db, 1).unwrap();
        assert_eq!(before_retry.published.unwrap().path, "/old.wav");
        let progress = before_retry.progress.unwrap();
        assert!(progress.outdated);
        assert_eq!(progress.completed_segments, 2);
        enqueue(&mut db, 1, true).unwrap();
        let retry = claim_job(&mut db).unwrap().unwrap();
        assert_eq!(retry.id, first.id);
        assert_eq!(retry.markdown, "正文");
        recover_jobs(&db).unwrap();
        let resumed = claim_job(&mut db).unwrap().unwrap();
        assert_eq!(resumed.id, first.id);
        let episode = Episode {
            title: "播客".into(),
            duration_ms: 1_000,
            speakers: vec!["甲".into()],
            chapters: vec![],
            waveform: vec![],
            transcript_cues: vec![TranscriptCue {
                start_ms: 120,
                speaker_index: 0,
                text: "第一段".into(),
            }],
        };
        let output = directory.path().join("voice/podcast-1.wav");
        assert!(
            publish(&mut db, &resumed, &output, "逐字稿", &episode)
                .unwrap()
                .is_empty()
        );
        let current = read_state(&db, 1).unwrap().published.unwrap();
        assert_eq!(Path::new(&current.path), output);
        assert_eq!(current.transcript, "逐字稿");
        let cue = &current.episode.as_ref().unwrap().transcript_cues[0];
        assert_eq!(
            (cue.start_ms, cue.speaker_index, cue.text.as_str()),
            (120, 0, "第一段")
        );
        assert!(current.outdated);
        let transcript: String = db
            .query_row(
                "SELECT podcast_transcript FROM notes WHERE id = 1",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(transcript, "逐字稿");
        enqueue(&mut db, 1, false).unwrap();
        let next = claim_job(&mut db).unwrap().unwrap();
        assert_eq!(next.markdown, "新正文");
        let regenerating = read_state(&db, 1).unwrap().published.unwrap();
        assert_eq!(regenerating.path, current.path);
        assert_eq!(regenerating.transcript, current.transcript);
        assert_eq!(
            publish(
                &mut db,
                &next,
                &directory.path().join("voice/podcast-2.wav"),
                "第二版",
                &episode
            )
            .unwrap(),
            [first.id]
        );
        let replacement = read_state(&db, 1).unwrap().published.unwrap();
        assert_eq!(replacement.transcript, "第二版");
        assert!(!replacement.outdated);
    }
}

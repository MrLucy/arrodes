use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::Serialize;
use tauri::{
    AppHandle, Manager,
    async_runtime::{self, spawn_blocking},
};

use crate::{
    database::{self, db_error},
    model_config::ModelClient,
};

use super::{PodcastQueue, app_data_dir, notify};

const SIZE: &str = "1024x512";

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Cover {
    path: Option<PathBuf>,
    pending: bool,
    error: Option<String>,
}

pub(super) fn path(voice_dir: &Path, id: i64) -> PathBuf {
    voice_dir.join(format!("podcast-{id}-cover.png"))
}

pub(super) fn state(db: &Connection, id: i64, audio: &Path) -> Result<Cover, String> {
    if let Some(cover) = audio.parent().map(|directory| path(directory, id))
        && cover.is_file()
    {
        return Ok(Cover {
            path: Some(cover),
            ..Cover::default()
        });
    }
    let error: Option<Option<String>> = db
        .query_row(
            "SELECT error FROM podcast_cover_jobs WHERE job_id = ?1",
            [id],
            |row| row.get(0),
        )
        .optional()
        .map_err(db_error)?;
    Ok(Cover {
        path: None,
        pending: error == Some(None),
        error: error.flatten(),
    })
}

pub(super) fn enqueue(
    db: &Connection,
    voice_dir: &Path,
    id: i64,
    prompt: &str,
) -> Result<bool, String> {
    if path(voice_dir, id).is_file() {
        return Ok(false);
    }
    db.execute(
        "INSERT INTO podcast_cover_jobs (job_id, prompt) VALUES (?1, ?2)
         ON CONFLICT(job_id) DO UPDATE SET error = NULL WHERE error IS NOT NULL",
        params![id, prompt],
    )
    .map_err(db_error)?;
    Ok(true)
}

pub(super) fn schedule(app: &AppHandle) {
    let app = app.clone();
    async_runtime::spawn(async move {
        let queue = app.state::<PodcastQueue>();
        let _worker = queue.cover.lock().await;
        if let Err(error) = process_queue(&app).await {
            eprintln!("播客封面队列：{error}");
        }
    });
}

async fn process_queue(app: &AppHandle) -> Result<(), String> {
    let directory = app_data_dir(app)?;
    let db = database::open(&directory)?;
    let voice_dir = directory.join("voice");
    loop {
        let next = db
            .query_row(
                "SELECT cover.job_id, job.note_id, cover.prompt FROM podcast_cover_jobs cover
             JOIN podcast_jobs job ON job.id = cover.job_id WHERE cover.error IS NULL
             ORDER BY cover.job_id LIMIT 1",
                [],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, String>(2)?,
                    ))
                },
            )
            .optional()
            .map_err(db_error)?;
        let Some((id, note_id, prompt)) = next else {
            return Ok(());
        };
        let path = path(&voice_dir, id);
        let result = generate(app, &directory, id, path, &prompt).await;
        if let Err(error) = result {
            db.execute(
                "UPDATE podcast_cover_jobs SET error = ?2 WHERE job_id = ?1",
                params![id, error],
            )
            .map_err(db_error)?;
        }
        notify(app, note_id);
    }
}

async fn generate(
    app: &AppHandle,
    directory: &Path,
    id: i64,
    path: PathBuf,
    prompt: &str,
) -> Result<(), String> {
    let bytes = if path.is_file() {
        None
    } else {
        let model = ModelClient::podcast_image(app)?;
        let prompt = format!(
            "为双人播客生成一张横向 2:1 的封面背景。{prompt}\n画面主体适合横幅裁切，             底部保持简洁，留给播放器波形。画面中不要添加文字、台标、波形或界面元素。"
        );
        Some(model.generate_png(&prompt, Some(SIZE)).await?.1)
    };
    let directory = directory.to_path_buf();
    spawn_blocking(move || {
        let mut db = database::open(&directory)?;
        finish(&mut db, id, &path, bytes.as_deref())
    })
    .await
    .map_err(|error| error.to_string())?
}

fn finish(db: &mut Connection, id: i64, path: &Path, bytes: Option<&[u8]>) -> Result<(), String> {
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    // The episode may have been superseded while the remote request was in flight.
    let pending = tx
        .execute(
            "DELETE FROM podcast_cover_jobs WHERE job_id = ?1 AND error IS NULL",
            [id],
        )
        .map_err(db_error)?;
    if pending == 1
        && let Some(bytes) = bytes
    {
        let parent = path.parent().ok_or("播客封面的保存目录无效。")?;
        let file_error = |error| format!("无法保存播客封面。{error}");
        fs::create_dir_all(parent).map_err(file_error)?;
        let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(file_error)?;
        temp.write_all(bytes).map_err(file_error)?;
        temp.as_file().sync_all().map_err(file_error)?;
        temp.persist(path)
            .map_err(|error| file_error(error.error))?;
    }
    tx.commit().map_err(db_error)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn associates_covers_with_their_episode_and_skips_superseded_requests() {
        let directory = tempfile::tempdir().unwrap();
        let voice = directory.path().join("voice");
        let mut db = database::open(directory.path()).unwrap();
        db.execute("INSERT INTO notes (id, title) VALUES (1, '测试')", [])
            .unwrap();
        db.execute(
            "INSERT INTO podcast_jobs (id, note_id, source_title, source_markdown, status)
                    VALUES (1, 1, '测试', '', 'ready'), (2, 1, '测试', '', 'running')",
            [],
        )
        .unwrap();
        assert!(enqueue(&db, &voice, 1, "封面主题").unwrap());
        let audio = voice.join("podcast-1.wav");
        assert!(state(&db, 1, &audio).unwrap().pending);
        let first = path(&voice, 1);
        finish(&mut db, 1, &first, Some(b"image bytes")).unwrap();
        let ready = state(&db, 1, &audio).unwrap();
        assert_eq!(ready.path.as_deref(), Some(first.as_path()));
        assert!(!ready.pending);
        assert!(!enqueue(&db, &voice, 1, "封面主题").unwrap());

        assert!(enqueue(&db, &voice, 2, "另一张封面").unwrap());
        db.execute("DELETE FROM podcast_jobs WHERE id = 2", [])
            .unwrap();
        let late = path(&voice, 2);
        finish(&mut db, 2, &late, Some(b"stale image")).unwrap();
        assert!(!late.exists());
    }
}

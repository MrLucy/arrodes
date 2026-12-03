use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
};

use rusqlite::{Connection, OptionalExtension, Row, TransactionBehavior, params};
use serde::Serialize;
use serde_json::Value;
use tauri::{Manager, WebviewWindow, async_runtime::spawn_blocking};
use uuid::Uuid;

use crate::database::{self, db_error};

const UNTITLED: &str = "未命名白板";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WhiteboardSummary {
    id: String,
    title: String,
    scene_revision: i64,
    created_at: String,
    updated_at: String,
}

#[derive(Serialize)]
pub struct Whiteboard {
    #[serde(flatten)]
    summary: WhiteboardSummary,
    scene: String,
}

#[tauri::command]
pub async fn list_whiteboards(window: WebviewWindow) -> Result<Vec<WhiteboardSummary>, String> {
    with_library(window, |db, _| {
        let mut statement = db
            .prepare(
                "SELECT id, title, scene_revision, created_at, updated_at
                 FROM whiteboards ORDER BY updated_at DESC, rowid DESC",
            )
            .map_err(db_error)?;
        statement
            .query_map([], read_summary)
            .map_err(db_error)?
            .collect::<Result<_, _>>()
            .map_err(db_error)
    })
    .await
}

#[tauri::command]
pub async fn get_whiteboard(window: WebviewWindow, id: String) -> Result<Whiteboard, String> {
    with_library(window, move |db, root| {
        open_whiteboard(db, root, parse_id(&id)?)
    })
    .await
}

#[tauri::command]
pub async fn create_whiteboard(window: WebviewWindow, scene: String) -> Result<Whiteboard, String> {
    with_library(window, |db, root| insert_whiteboard(db, root, scene)).await
}

#[tauri::command]
pub async fn save_whiteboard(
    window: WebviewWindow,
    id: String,
    expected_revision: i64,
    title: String,
    scene: Option<String>,
) -> Result<WhiteboardSummary, String> {
    with_library(window, move |db, root| {
        update_whiteboard(
            db,
            root,
            parse_id(&id)?,
            expected_revision,
            &title,
            scene.as_deref(),
        )
    })
    .await
}

async fn with_library<T: Send + 'static>(
    window: WebviewWindow,
    operation: impl FnOnce(&mut Connection, &Path) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    if window.label() != "main" {
        return Err("请在主窗口打开白板。".into());
    }
    let app_data = window
        .app_handle()
        .path()
        .app_data_dir()
        .map_err(|error| format!("无法定位白板目录。{error}"))?;
    spawn_blocking(move || {
        operation(
            &mut database::open(&app_data)?,
            &app_data.join("whiteboards"),
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

fn read_summary(row: &Row<'_>) -> rusqlite::Result<WhiteboardSummary> {
    Ok(WhiteboardSummary {
        id: row.get(0)?,
        title: row.get(1)?,
        scene_revision: row.get(2)?,
        created_at: row.get(3)?,
        updated_at: row.get(4)?,
    })
}

fn find_whiteboard(db: &Connection, id: Uuid) -> Result<WhiteboardSummary, String> {
    db.query_row(
        "SELECT id, title, scene_revision, created_at, updated_at FROM whiteboards WHERE id = ?1",
        [id.to_string()],
        read_summary,
    )
    .optional()
    .map_err(db_error)?
    .ok_or_else(|| "找不到这张白板。".into())
}

fn parse_id(id: &str) -> Result<Uuid, String> {
    Uuid::parse_str(id).map_err(|_| "白板 ID 无效。".into())
}

fn scene_path(directory: &Path, revision: i64) -> PathBuf {
    directory.join(format!("scene-{revision}.excalidraw"))
}

fn validate_scene(scene: &str) -> Result<(), String> {
    let invalid = || "白板文件格式无效。".to_owned();
    let value: Value = serde_json::from_str(scene).map_err(|_| invalid())?;
    if value["type"].as_str() == Some("excalidraw")
        && value["version"].as_u64().is_some()
        && value["elements"].is_array()
        && value["appState"].is_object()
        && value["files"].is_object()
    {
        Ok(())
    } else {
        Err(invalid())
    }
}

fn write_scene(directory: &Path, revision: i64, scene: &str) -> io::Result<()> {
    let mut file = tempfile::NamedTempFile::new_in(directory)?;
    file.write_all(scene.as_bytes())?;
    file.as_file().sync_all()?;
    file.persist(scene_path(directory, revision))?;
    #[cfg(unix)]
    fs::File::open(directory)?.sync_all()?;
    Ok(())
}

fn open_whiteboard(db: &mut Connection, root: &Path, id: Uuid) -> Result<Whiteboard, String> {
    // Hold the same write lock as savers until the selected revision has been read.
    let transaction = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let summary = find_whiteboard(&transaction, id)?;
    let path = scene_path(&root.join(id.to_string()), summary.scene_revision);
    let scene = fs::read_to_string(path).map_err(|error| format!("无法读取白板文件。{error}"))?;
    transaction.commit().map_err(db_error)?;
    Ok(Whiteboard { summary, scene })
}

fn insert_whiteboard(
    db: &mut Connection,
    root: &Path,
    scene: String,
) -> Result<Whiteboard, String> {
    validate_scene(&scene)?;
    let id = Uuid::new_v4();
    let directory = root.join(id.to_string());
    fs::create_dir_all(root).map_err(|error| format!("无法创建白板目录。{error}"))?;
    fs::create_dir(&directory).map_err(|error| format!("无法创建白板目录。{error}"))?;
    let result = (|| {
        let transaction = db.transaction().map_err(db_error)?;
        transaction
            .execute(
                "INSERT INTO whiteboards (id, title) VALUES (?1, ?2)",
                params![id.to_string(), UNTITLED],
            )
            .map_err(db_error)?;
        let summary = find_whiteboard(&transaction, id)?;
        write_scene(&directory, summary.scene_revision, &scene)
            .map_err(|error| format!("无法写入白板文件。{error}"))?;
        #[cfg(unix)]
        fs::File::open(root)
            .and_then(|file| file.sync_all())
            .map_err(|error| format!("无法同步白板目录。{error}"))?;
        transaction.commit().map_err(db_error)?;
        Ok(Whiteboard { summary, scene })
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&directory);
    }
    result
}

fn update_whiteboard(
    db: &mut Connection,
    root: &Path,
    id: Uuid,
    expected_revision: i64,
    title: &str,
    scene: Option<&str>,
) -> Result<WhiteboardSummary, String> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 120 {
        return Err("白板名称需包含 1 至 120 个字符。".into());
    }
    if let Some(scene) = scene {
        validate_scene(scene)?;
    }
    let transaction = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let previous = find_whiteboard(&transaction, id)?;
    if previous.scene_revision != expected_revision {
        return Err("白板已被更新，当前修改无法保存。".into());
    }
    let directory = root.join(id.to_string());
    let revision = if let Some(scene) = scene {
        let revision = expected_revision + 1;
        write_scene(&directory, revision, scene)
            .map_err(|error| format!("无法写入白板文件。{error}"))?;
        revision
    } else {
        expected_revision
    };
    transaction
        .execute(
            "UPDATE whiteboards SET title = ?1, scene_revision = ?2,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?3",
            params![title, revision, id.to_string()],
        )
        .map_err(db_error)?;
    let updated = find_whiteboard(&transaction, id)?;
    transaction.commit().map_err(db_error)?;
    if scene.is_some() {
        let _ = fs::remove_file(scene_path(&directory, expected_revision));
    }
    Ok(updated)
}

#[cfg(test)]
mod tests {
    use super::*;

    const BLANK: &str =
        r#"{"type":"excalidraw","version":2,"elements":[],"appState":{},"files":{}}"#;
    const WITH_IMAGE: &str = r#"{"type":"excalidraw","version":2,"elements":[{"type":"image","fileId":"image"}],"appState":{},"files":{"image":{"dataURL":"data:image/png;base64,AA=="}}}"#;

    #[test]
    fn saves_and_reopens_the_current_scene_and_its_images() {
        let app_data = tempfile::tempdir().unwrap();
        let root = app_data.path().join("whiteboards");
        let mut db = database::open(app_data.path()).unwrap();
        let board = insert_whiteboard(&mut db, &root, BLANK.into()).unwrap();
        let id = parse_id(&board.summary.id).unwrap();
        update_whiteboard(&mut db, &root, id, 1, "项目草图", Some(WITH_IMAGE)).unwrap();
        assert!(update_whiteboard(&mut db, &root, id, 1, "过期的修改", Some(BLANK)).is_err());
        let renamed = update_whiteboard(&mut db, &root, id, 2, "图片白板", None).unwrap();
        assert_eq!(renamed.scene_revision, 2);
        drop(db);

        let mut db = database::open(app_data.path()).unwrap();
        let loaded = open_whiteboard(&mut db, &root, id).unwrap();
        assert_eq!(loaded.summary.title, "图片白板");
        assert_eq!(loaded.scene, WITH_IMAGE);
        assert!(!scene_path(&root.join(id.to_string()), 1).exists());
    }

    #[test]
    fn failed_database_update_keeps_the_committed_scene_readable_and_retryable() {
        let app_data = tempfile::tempdir().unwrap();
        let root = app_data.path().join("whiteboards");
        let mut db = database::open(app_data.path()).unwrap();
        let board = insert_whiteboard(&mut db, &root, BLANK.into()).unwrap();
        let id = parse_id(&board.summary.id).unwrap();
        db.execute_batch("CREATE TRIGGER fail_save BEFORE UPDATE ON whiteboards BEGIN SELECT RAISE(ABORT, 'simulated error'); END;").unwrap();

        assert!(update_whiteboard(&mut db, &root, id, 1, "失败的修改", Some(WITH_IMAGE)).is_err());
        assert_eq!(open_whiteboard(&mut db, &root, id).unwrap().scene, BLANK);
        db.execute_batch("DROP TRIGGER fail_save;").unwrap();
        update_whiteboard(&mut db, &root, id, 1, "重新保存", Some(WITH_IMAGE)).unwrap();
        assert_eq!(
            open_whiteboard(&mut db, &root, id).unwrap().scene,
            WITH_IMAGE
        );
    }
}

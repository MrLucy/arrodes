use std::{
    collections::HashSet,
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use image::ImageFormat;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::Serialize;
use tauri::{AppHandle, Manager, WebviewWindow, async_runtime::spawn_blocking};

use crate::{database, podcast};

const NOTES_FOLDER: &str = "notes";
const IMAGES_FOLDER: &str = "images";
const UNTITLED: &str = "未命名";
const SUMMARY_LIMIT: usize = 80;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSummary {
    id: i64,
    folder_id: Option<i64>,
    title: String,
    summary: String,
    created_at: String,
    updated_at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    id: i64,
    folder_id: Option<i64>,
    title: String,
    summary: String,
    content: String,
    markdown_path: Option<String>,
    image_directory: String,
    podcast_path: Option<String>,
    podcast_transcript: String,
    created_at: String,
    updated_at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteFolder {
    id: i64,
    parent_id: Option<i64>,
    name: String,
}

fn app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|error| format!("无法定位笔记目录。{error}"))
}

fn require_main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请在主窗口查看笔记。".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn list_notes(window: WebviewWindow) -> Result<Vec<NoteSummary>, String> {
    require_main(&window)?;
    let directory = app_data_dir(window.app_handle())?;
    spawn_blocking(move || {
        let db = database::open(&directory)?;
        read_summaries(&db)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn list_note_folders(window: WebviewWindow) -> Result<Vec<NoteFolder>, String> {
    require_main(&window)?;
    let directory = app_data_dir(window.app_handle())?;
    spawn_blocking(move || read_folders(&database::open(&directory)?))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn create_note_folder(
    window: WebviewWindow,
    name: String,
    parent_id: Option<i64>,
) -> Result<NoteFolder, String> {
    require_main(&window)?;
    let directory = app_data_dir(window.app_handle())?;
    spawn_blocking(move || insert_folder(&database::open(&directory)?, &name, parent_id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn rename_note_folder(
    window: WebviewWindow,
    id: i64,
    name: String,
) -> Result<NoteFolder, String> {
    require_main(&window)?;
    let directory = app_data_dir(window.app_handle())?;
    spawn_blocking(move || update_folder_name(&database::open(&directory)?, id, &name))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn delete_note_folder(window: WebviewWindow, id: i64) -> Result<(), String> {
    require_main(&window)?;
    let directory = app_data_dir(window.app_handle())?;
    spawn_blocking(move || remove_empty_folder(&database::open(&directory)?, id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn move_note_to_folder(
    window: WebviewWindow,
    id: i64,
    folder_id: Option<i64>,
) -> Result<(), String> {
    require_main(&window)?;
    let directory = app_data_dir(window.app_handle())?;
    spawn_blocking(move || update_note_folder(&database::open(&directory)?, id, folder_id))
        .await
        .map_err(|error| error.to_string())?
}

fn read_folders(db: &Connection) -> Result<Vec<NoteFolder>, String> {
    let mut statement = db
        .prepare("SELECT id, parent_id, name FROM note_folders ORDER BY id")
        .map_err(database::db_error)?;
    statement
        .query_map([], |row| {
            Ok(NoteFolder {
                id: row.get(0)?,
                parent_id: row.get(1)?,
                name: row.get(2)?,
            })
        })
        .map_err(database::db_error)?
        .collect::<Result<_, _>>()
        .map_err(database::db_error)
}

fn require_folder(db: &Connection, id: Option<i64>) -> Result<(), String> {
    if let Some(id) = id {
        let exists = db
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM note_folders WHERE id = ?1)",
                [id],
                |row| row.get::<_, bool>(0),
            )
            .map_err(database::db_error)?;
        if !exists {
            return Err("找不到目标文件夹。".into());
        }
    }
    Ok(())
}

fn insert_folder(
    db: &Connection,
    name: &str,
    parent_id: Option<i64>,
) -> Result<NoteFolder, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().any(char::is_control) {
        return Err("请输入有效的文件夹名称。".into());
    }
    require_folder(db, parent_id)?;
    let inserted = db
        .execute(
            "INSERT INTO note_folders (name, parent_id) VALUES (?1, ?2) ON CONFLICT DO NOTHING",
            params![name, parent_id],
        )
        .map_err(database::db_error)?;
    if inserted == 0 {
        return Err("已存在同名文件夹。".into());
    }
    Ok(NoteFolder {
        id: db.last_insert_rowid(),
        parent_id,
        name: name.to_owned(),
    })
}

fn update_folder_name(db: &Connection, id: i64, name: &str) -> Result<NoteFolder, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().any(char::is_control) {
        return Err("请输入有效的文件夹名称。".into());
    }
    let parent_id: Option<i64> = db
        .query_row(
            "SELECT parent_id FROM note_folders WHERE id = ?1",
            [id],
            |row| row.get(0),
        )
        .optional()
        .map_err(database::db_error)?
        .ok_or_else(|| "找不到目标文件夹。".to_string())?;
    let taken: bool = db
        .query_row(
            "SELECT EXISTS (
                 SELECT 1 FROM note_folders
                 WHERE parent_id IS ?1 AND name = ?2 AND id <> ?3
             )",
            params![parent_id, name, id],
            |row| row.get(0),
        )
        .map_err(database::db_error)?;
    if taken {
        return Err("已存在同名文件夹。".into());
    }
    db.execute(
        "UPDATE note_folders SET name = ?1 WHERE id = ?2",
        params![name, id],
    )
    .map_err(database::db_error)?;
    Ok(NoteFolder {
        id,
        parent_id,
        name: name.to_owned(),
    })
}

fn remove_empty_folder(db: &Connection, id: i64) -> Result<(), String> {
    let deleted = db
        .execute(
            "DELETE FROM note_folders
             WHERE id = ?1
               AND NOT EXISTS (SELECT 1 FROM notes WHERE folder_id = ?1)
               AND NOT EXISTS (SELECT 1 FROM note_folders WHERE parent_id = ?1)",
            [id],
        )
        .map_err(database::db_error)?;
    if deleted == 0 {
        require_folder(db, Some(id))?;
        return Err("只能删除没有笔记或子文件夹的空文件夹。".into());
    }
    Ok(())
}

fn update_note_folder(db: &Connection, id: i64, folder_id: Option<i64>) -> Result<(), String> {
    let updated = db
        .execute(
            "UPDATE notes SET folder_id = ?1 WHERE id = ?2 AND (?1 IS NULL OR EXISTS (
                SELECT 1 FROM note_folders WHERE id = ?1
            ))",
            params![folder_id, id],
        )
        .map_err(database::db_error)?;
    if updated == 0 {
        return Err("找不到该笔记或目标文件夹。".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn get_note(window: WebviewWindow, id: i64) -> Result<Note, String> {
    require_main(&window)?;
    let directory = app_data_dir(window.app_handle())?;
    spawn_blocking(move || {
        let db = database::open(&directory)?;
        read_note(&db, &directory, id)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn create_note(window: WebviewWindow, folder_id: Option<i64>) -> Result<Note, String> {
    require_main(&window)?;
    let directory = app_data_dir(window.app_handle())?;
    spawn_blocking(move || insert_note(&mut database::open(&directory)?, &directory, folder_id))
        .await
        .map_err(|error| error.to_string())?
}

fn insert_note(
    db: &mut Connection,
    directory: &Path,
    folder_id: Option<i64>,
) -> Result<Note, String> {
    require_folder(db, folder_id)?;
    let transaction = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(database::db_error)?;
    transaction
        .execute(
            "INSERT INTO notes (id, title, folder_id)
             VALUES (MAX(COALESCE((SELECT MAX(id) FROM notes), 0),
                         COALESCE((SELECT last_id FROM note_id_sequence WHERE singleton = 1), 0)) + 1,
                     ?1, ?2)",
            params![UNTITLED, folder_id],
        )
        .map_err(database::db_error)?;
    let id = transaction.last_insert_rowid();
    let path = note_markdown_path(directory, id)?;
    transaction
        .execute(
            "UPDATE notes SET markdown_path = ?1 WHERE id = ?2",
            params![path_text(&path)?, id],
        )
        .map_err(database::db_error)?;
    let note = read_note(&transaction, directory, id)?;
    write_markdown(&path, "")?;
    transaction.commit().map_err(database::db_error)?;
    Ok(note)
}

/// 保存正文时同步摘要、时间与 Markdown 文件，列表与编辑器保持一致。
#[tauri::command]
pub async fn save_note(
    window: WebviewWindow,
    id: i64,
    title: String,
    content: String,
) -> Result<Note, String> {
    require_main(&window)?;
    let directory = app_data_dir(window.app_handle())?;
    spawn_blocking(move || {
        let mut db = database::open(&directory)?;
        let transaction = db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(database::db_error)?;
        let path = stored_markdown_path(&transaction, &directory, id)?;
        write_markdown(&path, &content)?;
        let summary = summarize(&content);
        transaction
            .execute(
                "UPDATE notes SET title = ?1, summary = ?2, content = ?3, markdown_path = ?4,
                    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                 WHERE id = ?5",
                params![
                    normalized_title(&title),
                    summary,
                    content,
                    path_text(&path)?,
                    id
                ],
            )
            .map_err(database::db_error)?;
        let note = read_note(&transaction, &directory, id)?;
        transaction.commit().map_err(database::db_error)?;
        Ok(note)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn delete_note(window: WebviewWindow, id: i64) -> Result<Option<String>, String> {
    require_main(&window)?;
    let directory = app_data_dir(window.app_handle())?;
    spawn_blocking(move || remove_note(&mut database::open(&directory)?, &directory, id))
        .await
        .map_err(|error| error.to_string())?
}

fn local_image_name(path: &str) -> Option<&str> {
    let name = path.strip_prefix("images/")?;
    let (stem, extension) = name.split_once('.')?;
    (!stem.is_empty()
        && stem
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '_' | '-'))
        && matches!(
            extension,
            "png" | "jpg" | "gif" | "webp" | "bmp" | "tiff" | "ico" | "avif"
        ))
    .then_some(name)
}

fn note_image_names(content: &str) -> impl Iterator<Item = &str> {
    // Match the relative paths the editor uses, including paths in Markdown reference definitions.
    content
        .split(|c: char| !(c.is_alphanumeric() || matches!(c, '_' | '-' | '.' | '/')))
        .filter_map(local_image_name)
}

fn prepare_note_assets(
    db: &Connection,
    directory: &Path,
    note: &Note,
) -> Result<HashSet<PathBuf>, String> {
    let mut paths = HashSet::new();
    let notes_dir = directory.join(NOTES_FOLDER);
    let markdown = stored_markdown_path(db, directory, note.id)?;
    if markdown.parent() == Some(&notes_dir) && markdown.extension().is_some_and(|ext| ext == "md")
    {
        paths.insert(markdown);
    }
    let voice = directory.join("voice");
    if let Some(path) = note.podcast_path.as_deref().map(Path::new)
        && path.parent() == Some(&voice)
        && path.extension().is_some_and(|ext| ext == "wav")
    {
        paths.insert(path.to_owned());
    }
    let mut jobs = db
        .prepare("SELECT id FROM podcast_jobs WHERE note_id = ?1")
        .map_err(database::db_error)?;
    for job in jobs
        .query_map([note.id], |row| row.get(0))
        .map_err(database::db_error)?
    {
        paths.extend(podcast::artifact_paths(
            &voice,
            job.map_err(database::db_error)?,
        ));
    }
    let mut images: HashSet<String> = note_image_names(&note.content).map(str::to_owned).collect();
    let mut owned = db
        .prepare("SELECT path, note_id FROM note_images")
        .map_err(database::db_error)?;
    for entry in owned
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })
        .map_err(database::db_error)?
    {
        let (path, owner) = entry.map_err(database::db_error)?;
        if let Some(name) = local_image_name(&path) {
            if owner == note.id {
                images.insert(name.to_owned());
            } else {
                images.remove(name);
            }
        }
    }
    if !images.is_empty() {
        let mut others = db
            .prepare("SELECT id, content FROM notes WHERE id <> ?1")
            .map_err(database::db_error)?;
        for row in others
            .query_map([note.id], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(database::db_error)?
        {
            let (other_id, content) = row.map_err(database::db_error)?;
            for name in note_image_names(&content) {
                if images.remove(name) {
                    db.execute(
                        "UPDATE note_images SET note_id = ?1 WHERE path = ?2 AND note_id = ?3",
                        params![other_id, format!("{IMAGES_FOLDER}/{name}"), note.id],
                    )
                    .map_err(database::db_error)?;
                }
            }
        }
    }
    let image_dir = image_directory(directory);
    paths.extend(images.into_iter().map(|name| image_dir.join(name)));
    Ok(paths)
}

fn remove_note(db: &mut Connection, directory: &Path, id: i64) -> Result<Option<String>, String> {
    let transaction = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(database::db_error)?;
    let note = read_note(&transaction, directory, id)?;
    let paths = prepare_note_assets(&transaction, directory, &note)?;
    let file_error = |error| format!("无法删除笔记文件。{error}");
    let root = dunce::canonicalize(directory).map_err(file_error)?;
    let staging = tempfile::Builder::new()
        .prefix(".deleted-note-")
        .tempdir_in(&root)
        .map_err(file_error)?;
    let mut staged = Vec::new();
    let result = (|| {
        for path in paths {
            let relative = path
                .strip_prefix(directory)
                .map_err(|_| "笔记文件路径无效。")?;
            let expected = root.join(relative);
            let resolved = match dunce::canonicalize(&path) {
                Ok(path) => path,
                Err(error) if error.kind() == ErrorKind::NotFound => continue,
                Err(error) => return Err(file_error(error)),
            };
            // A symlink may point to a file owned by another note or stored outside Arrodes.
            if resolved != expected {
                continue;
            }
            let metadata = fs::symlink_metadata(&resolved).map_err(file_error)?;
            let cache = relative.parent() == Some(Path::new("voice"))
                && relative
                    .file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.starts_with(".podcast-"));
            if !(metadata.is_file() || cache && metadata.is_dir()) {
                continue;
            }
            let backup = staging.path().join(staged.len().to_string());
            fs::rename(&resolved, &backup).map_err(file_error)?;
            staged.push((resolved, backup));
        }
        transaction
            .execute(
                "INSERT INTO note_id_sequence (singleton, last_id) VALUES (1, ?1)
             ON CONFLICT(singleton) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)",
                [id],
            )
            .map_err(database::db_error)?;
        transaction
            .execute("DELETE FROM notes WHERE id = ?1", [id])
            .map_err(database::db_error)?;
        Ok(())
    })();
    if let Err(error) = result {
        return Err(restore_note_assets(staging, staged, error));
    }
    if let Err(error) = transaction.commit() {
        return Err(restore_note_assets(
            staging,
            staged,
            database::db_error(error),
        ));
    }
    Ok(staging
        .close()
        .err()
        .map(|error| format!("笔记已删除，但部分素材无法清理。{error}")))
}

fn restore_note_assets(
    staging: tempfile::TempDir,
    paths: Vec<(PathBuf, PathBuf)>,
    error: String,
) -> String {
    let mut restore_failed = false;
    for (original, backup) in paths.into_iter().rev() {
        if fs::rename(backup, original).is_err() {
            restore_failed = true;
        }
    }
    if restore_failed {
        let location = staging.keep();
        return format!("{error}未能还原的文件保存在「{}」。", location.display());
    }
    error
}

#[tauri::command]
pub async fn save_note_image(
    window: WebviewWindow,
    note_id: i64,
    title: String,
    data: String,
) -> Result<String, String> {
    require_main(&window)?;
    let directory = app_data_dir(window.app_handle())?;
    spawn_blocking(move || {
        let bytes = STANDARD
            .decode(data)
            .map_err(|_| "未收到有效的图片数据。".to_owned())?;
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|error| format!("无法获取图片保存时间。{error}"))?
            .as_millis();
        persist_owned_note_image(
            &mut database::open(&directory)?,
            &directory,
            note_id,
            &title,
            &bytes,
            timestamp,
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

fn persist_owned_note_image(
    db: &mut Connection,
    directory: &Path,
    id: i64,
    title: &str,
    bytes: &[u8],
    timestamp: u128,
) -> Result<String, String> {
    let transaction = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(database::db_error)?;
    stored_markdown_path(&transaction, directory, id)?;
    let path = persist_note_image(directory, title, bytes, timestamp)?;
    let result = transaction
        .execute(
            "INSERT INTO note_images (path, note_id) VALUES (?1, ?2)",
            params![path, id],
        )
        .and_then(|_| transaction.commit());
    if let Err(error) = result {
        let file = directory.join(NOTES_FOLDER).join(&path);
        if let Err(cleanup) = fs::remove_file(file) {
            return Err(format!(
                "{}无法清理图片文件。{cleanup}",
                database::db_error(error)
            ));
        }
        return Err(database::db_error(error));
    }
    Ok(path)
}

fn image_directory(directory: &Path) -> PathBuf {
    directory.join(NOTES_FOLDER).join(IMAGES_FOLDER)
}

fn image_title(title: &str) -> String {
    let title: String = title.trim().chars().take(48).collect();
    let title = title
        .split(|character: char| !character.is_alphanumeric() && character != '_')
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    if title.is_empty() {
        UNTITLED.to_owned()
    } else {
        title
    }
}

fn persist_note_image(
    directory: &Path,
    title: &str,
    bytes: &[u8],
    mut timestamp: u128,
) -> Result<String, String> {
    let extension = match image::guess_format(bytes) {
        Ok(ImageFormat::Png) => "png",
        Ok(ImageFormat::Jpeg) => "jpg",
        Ok(ImageFormat::Gif) => "gif",
        Ok(ImageFormat::WebP) => "webp",
        Ok(ImageFormat::Bmp) => "bmp",
        Ok(ImageFormat::Tiff) => "tiff",
        Ok(ImageFormat::Ico) => "ico",
        Ok(ImageFormat::Avif) => "avif",
        _ => return Err("不支持此图片格式。".to_owned()),
    };

    let title = image_title(title);
    let directory = image_directory(directory);
    let file_error = |error| format!("无法保存笔记图片。{error}");
    fs::create_dir_all(&directory).map_err(file_error)?;
    let mut file = tempfile::NamedTempFile::new_in(&directory).map_err(file_error)?;
    file.write_all(bytes).map_err(file_error)?;
    file.as_file().sync_all().map_err(file_error)?;

    loop {
        let name = format!("{title}-{timestamp}.{extension}");
        match file.persist_noclobber(directory.join(&name)) {
            Ok(_) => return Ok(format!("{IMAGES_FOLDER}/{name}")),
            Err(error) if error.error.kind() == ErrorKind::AlreadyExists => {
                file = error.file;
                timestamp += 1;
            }
            Err(error) => return Err(file_error(error.error)),
        }
    }
}

fn read_summaries(db: &Connection) -> Result<Vec<NoteSummary>, String> {
    let mut statement = db
        .prepare(
            "SELECT id, title, summary, created_at, updated_at, folder_id
             FROM notes
             ORDER BY updated_at DESC, id DESC",
        )
        .map_err(database::db_error)?;
    statement
        .query_map([], |row| {
            Ok(NoteSummary {
                id: row.get(0)?,
                title: row.get(1)?,
                summary: row.get(2)?,
                created_at: row.get(3)?,
                updated_at: row.get(4)?,
                folder_id: row.get(5)?,
            })
        })
        .map_err(database::db_error)?
        .collect::<Result<_, _>>()
        .map_err(database::db_error)
}

fn read_note(db: &Connection, directory: &Path, id: i64) -> Result<Note, String> {
    let image_directory = image_directory(directory);
    let image_directory = path_text(&image_directory)?.to_owned();
    db.query_row(
        "SELECT id, title, summary, content, markdown_path, podcast_path, podcast_transcript,
            created_at, updated_at, folder_id
         FROM notes WHERE id = ?1",
        [id],
        |row| {
            Ok(Note {
                id: row.get(0)?,
                title: row.get(1)?,
                summary: row.get(2)?,
                content: row.get(3)?,
                markdown_path: row.get(4)?,
                image_directory,
                podcast_path: row.get(5)?,
                podcast_transcript: row.get(6)?,
                created_at: row.get(7)?,
                updated_at: row.get(8)?,
                folder_id: row.get(9)?,
            })
        },
    )
    .optional()
    .map_err(database::db_error)?
    .ok_or_else(|| "笔记不存在。".to_string())
}

fn stored_markdown_path(db: &Connection, directory: &Path, id: i64) -> Result<PathBuf, String> {
    let saved: Option<String> = db
        .query_row(
            "SELECT markdown_path FROM notes WHERE id = ?1",
            [id],
            |row| row.get(0),
        )
        .optional()
        .map_err(database::db_error)?
        .ok_or_else(|| "笔记不存在。".to_string())?;
    match saved {
        Some(path) => Ok(PathBuf::from(path)),
        None => note_markdown_path(directory, id),
    }
}

fn note_markdown_path(directory: &Path, id: i64) -> Result<PathBuf, String> {
    Ok(directory.join(NOTES_FOLDER).join(format!("note-{id}.md")))
}

fn write_markdown(path: &Path, content: &str) -> Result<(), String> {
    let file_error = |error| format!("无法保存笔记文件。{error}");
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(file_error)?;
    }
    fs::write(path, content).map_err(file_error)
}

fn path_text(path: &Path) -> Result<&str, String> {
    path.to_str()
        .ok_or_else(|| "笔记路径包含无法保存的字符。".to_string())
}

fn normalized_title(title: &str) -> String {
    let title = title.trim();
    if title.is_empty() {
        UNTITLED.to_owned()
    } else {
        truncate(title, SUMMARY_LIMIT)
    }
}

/// 列表简介取正文第一段有效文字：优先跳过标题行，去掉 Markdown 标记后截断。
fn summarize(content: &str) -> String {
    let lines: Vec<&str> = content
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with("```") && !line.starts_with("---"))
        .collect();
    let line = lines
        .iter()
        .find(|line| !line.starts_with('#'))
        .or_else(|| lines.first());
    line.map(|line| truncate(&plain_text(line), SUMMARY_LIMIT))
        .unwrap_or_default()
}

fn plain_text(line: &str) -> String {
    let mut text = line.trim_start_matches(['#', '>', '-', '*', '+', '|', ' ', '\t']);
    let digits = text.chars().take_while(char::is_ascii_digit).count();
    if digits > 0 && text[digits..].starts_with(". ") {
        text = text[digits + 2..].trim_start();
    }
    let text: String = text
        .chars()
        .filter(|character| !matches!(character, '*' | '_' | '`'))
        .collect();
    text.trim().to_owned()
}

fn truncate(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_owned();
    }
    let mut short: String = text.chars().take(limit).collect();
    short.push('…');
    short
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deletes_note_materials_and_preserves_shared_images() {
        let temp = tempfile::tempdir().unwrap();
        let directory = temp.path();
        let mut db = database::open(directory).unwrap();
        let other = insert_note(&mut db, directory, None).unwrap();
        let note = insert_note(&mut db, directory, None).unwrap();
        let bytes = include_bytes!("../tests/fixtures/gallery-image.webp");
        let exclusive =
            persist_owned_note_image(&mut db, directory, note.id, "private", bytes, 1).unwrap();
        let shared =
            persist_owned_note_image(&mut db, directory, note.id, "shared", bytes, 1).unwrap();
        let legacy = persist_note_image(directory, "legacy", bytes, 1).unwrap();
        let notes_dir = directory.join(NOTES_FOLDER);
        db.execute(
            "UPDATE notes SET content = ?1 WHERE id = ?2",
            params![format!("![]({legacy})"), note.id],
        )
        .unwrap();
        db.execute(
            "UPDATE notes SET content = ?1 WHERE id = ?2",
            params![format!("![]({shared})"), other.id],
        )
        .unwrap();

        db.execute(
            "INSERT INTO podcast_jobs (note_id, source_title, source_markdown, status) VALUES (?1, '笔记', '正文', 'running')",
            [note.id],
        ).unwrap();
        let job = db.last_insert_rowid();
        db.execute(
            "INSERT INTO podcast_cover_jobs (job_id, prompt) VALUES (?1, '封面')",
            [job],
        )
        .unwrap();
        let [cache, audio, cover] = podcast::artifact_paths(&directory.join("voice"), job);
        fs::create_dir_all(&cache).unwrap();
        fs::write(cache.join("segment-1.wav"), b"segment").unwrap();
        fs::write(&audio, b"audio").unwrap();
        fs::write(&cover, b"cover").unwrap();
        let unrelated = directory.join("voice/podcast-999.wav");
        fs::write(&unrelated, b"unrelated").unwrap();

        assert_eq!(remove_note(&mut db, directory, note.id).unwrap(), None);
        assert!(read_note(&db, directory, note.id).is_err());
        for path in [
            notes_dir.join(&legacy),
            notes_dir.join(&exclusive),
            cache,
            audio,
            cover,
            note.markdown_path.unwrap().into(),
        ] {
            assert!(!path.exists(), "{}", path.display());
        }
        assert!(unrelated.is_file());
        assert!(notes_dir.join(&shared).is_file());
        assert_eq!(
            db.query_row(
                "SELECT note_id FROM note_images WHERE path = ?1",
                [&shared],
                |row| row.get::<_, i64>(0)
            )
            .unwrap(),
            other.id
        );
        assert!(
            !db.query_row(
                "SELECT EXISTS(SELECT 1 FROM podcast_cover_jobs WHERE job_id = ?1)",
                [job],
                |row| row.get::<_, bool>(0)
            )
            .unwrap()
        );

        let next = insert_note(&mut db, directory, None).unwrap();
        assert!(next.id > note.id);
        assert!(persist_owned_note_image(&mut db, directory, note.id, "late", bytes, 1).is_err());
        remove_note(&mut db, directory, other.id).unwrap();
        assert!(!notes_dir.join(&shared).exists());
    }

    #[test]
    fn restores_staged_files_if_note_deletion_fails() {
        let temp = tempfile::tempdir().unwrap();
        let directory = temp.path();
        let mut db = database::open(directory).unwrap();
        let note = insert_note(&mut db, directory, None).unwrap();
        let markdown = PathBuf::from(note.markdown_path.unwrap());
        fs::write(&markdown, "笔记正文").unwrap();
        let bytes = include_bytes!("../tests/fixtures/gallery-image.webp");
        let image =
            persist_owned_note_image(&mut db, directory, note.id, "private", bytes, 1).unwrap();
        db.execute_batch(
            "CREATE TRIGGER reject_note_delete BEFORE DELETE ON notes
             BEGIN SELECT RAISE(ABORT, 'blocked'); END;",
        )
        .unwrap();

        assert!(remove_note(&mut db, directory, note.id).is_err());
        assert_eq!(fs::read_to_string(markdown).unwrap(), "笔记正文");
        assert_eq!(
            fs::read(directory.join(NOTES_FOLDER).join(image)).unwrap(),
            bytes
        );
        assert!(read_note(&db, directory, note.id).is_ok());
        db.execute_batch("DROP TRIGGER reject_note_delete;")
            .unwrap();
        assert_eq!(remove_note(&mut db, directory, note.id).unwrap(), None);
    }

    #[test]
    fn summarize_skips_markdown_markers() {
        let content = "\n\n# 会议记录\n\n- **目标**：本周完成\n";
        assert_eq!(summarize(content), "目标：本周完成");
    }

    #[test]
    fn summarize_falls_back_to_heading() {
        assert_eq!(summarize("# 只有标题\n"), "只有标题");
    }

    #[test]
    fn summarize_strips_ordered_markers_and_emphasis() {
        assert_eq!(summarize("1. `上线` 前提"), "上线 前提");
    }

    #[test]
    fn saves_content_to_markdown_file() {
        let directory = tempfile::tempdir().expect("temp dir");
        let db = database::open(directory.path()).expect("open db");
        db.execute("INSERT INTO notes (title) VALUES (?1)", [UNTITLED])
            .expect("insert note");
        let id = db.last_insert_rowid();
        let path = note_markdown_path(directory.path(), id).expect("note path");
        let content = "# 会议记录\n\n本周完成验收。";
        write_markdown(&path, content).expect("write markdown");
        assert_eq!(fs::read_to_string(&path).expect("read markdown"), content);

        let updated = db
            .execute(
                "UPDATE notes SET summary = ?1, content = ?2, markdown_path = ?3 WHERE id = ?4",
                params![summarize(content), content, path_text(&path).unwrap(), id],
            )
            .expect("update note");
        assert_eq!(updated, 1);

        let note = read_note(&db, directory.path(), id).expect("read note");
        assert_eq!(note.title, UNTITLED);
        assert_eq!(note.summary, "本周完成验收。");
        assert_eq!(note.markdown_path.as_deref(), path.to_str());
        assert_eq!(note.podcast_transcript, "");
    }

    #[test]
    fn saves_pasted_image_next_to_the_markdown_with_a_unique_timestamp() {
        let directory = tempfile::tempdir().expect("temp dir");
        let png = b"\x89PNG\r\n\x1a\n";
        let first = persist_note_image(directory.path(), "../项目/会议", png, 123)
            .expect("save first image");
        let second = persist_note_image(directory.path(), "../项目/会议", png, 123)
            .expect("save second image");
        assert_eq!(first, "images/项目-会议-123.png");
        assert_eq!(second, "images/项目-会议-124.png");

        let markdown = note_markdown_path(directory.path(), 1).expect("note path");
        let notes = markdown.parent().expect("notes directory");
        assert_eq!(fs::read(notes.join(first)).expect("first image"), png);
        assert_eq!(fs::read(notes.join(second)).expect("second image"), png);
        assert!(persist_note_image(directory.path(), "文档", b"not an image", 123).is_err());
    }

    #[test]
    fn lists_notes_by_updated_time() {
        let directory = tempfile::tempdir().expect("temp dir");
        let db = database::open(directory.path()).expect("open db");
        db.execute("INSERT INTO notes (title) VALUES ('旧笔记')", [])
            .expect("insert first");
        db.execute(
            "INSERT INTO notes (title, updated_at) VALUES ('新笔记', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+1 hour'))",
            [],
        )
        .expect("insert second");
        let rows = read_summaries(&db).expect("list notes");
        assert_eq!(rows[0].title, "新笔记");
        assert_eq!(rows[1].title, "旧笔记");
    }

    #[test]
    fn migrates_existing_notes_and_persists_folder_moves() {
        let directory = tempfile::tempdir().unwrap();
        let db = database::open(directory.path()).unwrap();
        db.execute_batch(
            "ALTER TABLE notes DROP COLUMN folder_id;
             INSERT INTO notes (title, content) VALUES ('旧笔记', '正文');",
        )
        .unwrap();
        drop(db);

        let db = database::open(directory.path()).unwrap();
        let first = read_summaries(&db).unwrap().pop().unwrap();
        assert_eq!(first.folder_id, None);
        assert!(insert_folder(&db, " ", None).is_err());
        let folder = insert_folder(&db, "  项目  ", None).unwrap();
        assert!(insert_folder(&db, "项目", None).is_err());
        update_note_folder(&db, first.id, Some(folder.id)).unwrap();
        assert!(update_note_folder(&db, first.id, Some(folder.id + 1)).is_err());
        drop(db);

        let db = database::open(directory.path()).unwrap();
        assert_eq!(read_folders(&db).unwrap()[0].name, "项目");
        let note = read_note(&db, directory.path(), first.id).unwrap();
        assert_eq!(note.folder_id, Some(folder.id));
        assert_eq!(note.content, "正文");
        assert_eq!(note.updated_at, first.updated_at);
        update_note_folder(&db, note.id, None).unwrap();
        assert_eq!(read_summaries(&db).unwrap()[0].folder_id, None);
    }

    #[test]
    fn migrates_flat_folders_and_creates_notes_in_persisted_subfolders() {
        let directory = tempfile::tempdir().unwrap();
        let db = database::open(directory.path()).unwrap();
        db.execute_batch(
            "PRAGMA foreign_keys = OFF;
             DROP TABLE note_folders;
             CREATE TABLE note_folders (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE) STRICT;
             INSERT INTO note_folders (id, name) VALUES (4, '项目');
             INSERT INTO notes (id, folder_id, title) VALUES (9, 4, '旧笔记');",
        )
        .unwrap();
        drop(db);

        let mut db = database::open(directory.path()).unwrap();
        let root = read_folders(&db).unwrap().pop().unwrap();
        assert_eq!((root.id, root.parent_id), (4, None));
        assert_eq!(
            read_note(&db, directory.path(), 9).unwrap().folder_id,
            Some(root.id)
        );
        assert!(insert_folder(&db, "项目", None).is_err());
        assert!(insert_folder(&db, "未知目录", Some(99)).is_err());
        let child = insert_folder(&db, "项目", Some(root.id)).unwrap();
        assert!(insert_folder(&db, "项目", Some(root.id)).is_err());
        let grandchild = insert_folder(&db, "项目", Some(child.id)).unwrap();
        assert!(insert_note(&mut db, directory.path(), Some(99)).is_err());
        let created = insert_note(&mut db, directory.path(), Some(grandchild.id)).unwrap();
        assert_eq!(created.folder_id, Some(grandchild.id));
        assert!(Path::new(created.markdown_path.as_deref().unwrap()).is_file());
        drop(db);

        let db = database::open(directory.path()).unwrap();
        let folders = read_folders(&db).unwrap();
        assert_eq!(folders[1].parent_id, Some(root.id));
        assert_eq!(folders[2].parent_id, Some(child.id));
        assert_eq!(
            read_note(&db, directory.path(), created.id)
                .unwrap()
                .folder_id,
            Some(grandchild.id)
        );
        assert!(
            db.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |row| {
                row.get::<_, i64>(0)
            })
            .unwrap()
                == 0
        );
    }

    #[test]
    fn deletes_only_empty_note_folders() {
        let directory = tempfile::tempdir().unwrap();
        let mut db = database::open(directory.path()).unwrap();
        let parent = insert_folder(&db, "项目", None).unwrap();
        let child = insert_folder(&db, "子目录", Some(parent.id)).unwrap();
        let note = insert_note(&mut db, directory.path(), Some(child.id)).unwrap();

        assert!(remove_empty_folder(&db, parent.id).is_err());
        assert!(remove_empty_folder(&db, child.id).is_err());
        assert_eq!(read_folders(&db).unwrap()[1].parent_id, Some(parent.id));
        assert_eq!(read_summaries(&db).unwrap()[0].folder_id, Some(child.id));

        update_note_folder(&db, note.id, None).unwrap();
        assert!(remove_empty_folder(&db, parent.id).is_err());
        remove_empty_folder(&db, child.id).unwrap();
        remove_empty_folder(&db, parent.id).unwrap();
        assert!(remove_empty_folder(&db, parent.id).is_err());
        assert!(read_folders(&db).unwrap().is_empty());
        assert_eq!(read_summaries(&db).unwrap()[0].id, note.id);
    }

    #[test]
    fn summarize_truncates_long_lines() {
        let content = "字".repeat(200);
        let summary = summarize(&content);
        assert_eq!(summary.chars().count(), SUMMARY_LIMIT + 1);
        assert!(summary.ends_with('…'));
    }

    #[test]
    fn normalize_title_falls_back_to_untitled() {
        assert_eq!(normalized_title("   "), UNTITLED);
        assert_eq!(normalized_title("  周报  "), "周报");
    }
}

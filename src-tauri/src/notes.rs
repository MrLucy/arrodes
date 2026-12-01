use std::{
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use image::ImageFormat;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use tauri::{AppHandle, Manager, WebviewWindow, async_runtime::spawn_blocking};

use crate::database;

const NOTES_FOLDER: &str = "notes";
const IMAGES_FOLDER: &str = "images";
const UNTITLED: &str = "未命名";
const SUMMARY_LIMIT: usize = 80;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSummary {
    id: i64,
    title: String,
    summary: String,
    created_at: String,
    updated_at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    id: i64,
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

/// 新建笔记只写入标题和时间，正文留给编辑区，落盘路径在首次保存时就位。
#[tauri::command]
pub async fn create_note(window: WebviewWindow) -> Result<Note, String> {
    require_main(&window)?;
    let directory = app_data_dir(window.app_handle())?;
    spawn_blocking(move || {
        let db = database::open(&directory)?;
        db.execute("INSERT INTO notes (title) VALUES (?1)", [UNTITLED])
            .map_err(database::db_error)?;
        let id = db.last_insert_rowid();
        let path = note_markdown_path(&directory, id)?;
        write_markdown(&path, "")?;
        db.execute(
            "UPDATE notes SET markdown_path = ?1 WHERE id = ?2",
            params![path_text(&path)?, id],
        )
        .map_err(database::db_error)?;
        read_note(&db, &directory, id)
    })
    .await
    .map_err(|error| error.to_string())?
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
        let db = database::open(&directory)?;
        let path = stored_markdown_path(&db, &directory, id)?;
        write_markdown(&path, &content)?;
        let summary = summarize(&content);
        let updated = db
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
        if updated == 0 {
            return Err("笔记不存在。".to_string());
        }
        read_note(&db, &directory, id)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn save_note_image(
    window: WebviewWindow,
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
        persist_note_image(&directory, &title, &bytes, timestamp)
    })
    .await
    .map_err(|error| error.to_string())?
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
            "SELECT id, title, summary, created_at, updated_at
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
            created_at, updated_at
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

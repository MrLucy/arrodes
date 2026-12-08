use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};

use crate::image_metadata::{CaptureMetadata, ImageMetadata};
use crate::video_metadata::VideoMetadata;

#[derive(Debug, Deserialize, PartialEq, Serialize)]
pub struct PhotoTag {
    pub name: String,
    pub color: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaKind {
    Image,
    Video,
}

impl MediaKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Image => "image",
            Self::Video => "video",
        }
    }

    fn from_str(value: &str) -> Self {
        if value == "video" {
            Self::Video
        } else {
            Self::Image
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GalleryImageFile {
    pub path: PathBuf,
    pub directory: PathBuf,
    pub filename: String,
    pub bytes: u64,
    pub width: u32,
    pub height: u32,
    pub resolution: String,
    pub kind: MediaKind,
    pub duration_seconds: Option<f64>,
    pub uploaded: bool,
    pub tags: Vec<PhotoTag>,
    pub captured_at: Option<String>,
    pub imported_at: Option<String>,
    #[serde(skip)]
    pub needs_capture_metadata: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyModelUsage {
    pub day: String,
    pub legacy_tokens: i64,
    pub entries: Vec<ModelUsage>,
}

#[derive(Serialize)]
pub struct ModelUsage {
    pub scene: String,
    pub kind: String,
    pub model: String,
    pub tokens: i64,
    pub requests: i64,
    pub images: i64,
}

#[derive(Clone, Copy)]
pub enum UsageScene {
    Workspace,
    Whiteboard,
    Notes,
    Gallery,
    Podcast,
    Recordings,
    ConnectionTest,
}

impl UsageScene {
    fn as_str(self) -> &'static str {
        match self {
            Self::Workspace => "workspace",
            Self::Whiteboard => "whiteboard",
            Self::Notes => "notes",
            Self::Gallery => "gallery",
            Self::Podcast => "podcast",
            Self::Recordings => "recordings",
            Self::ConnectionTest => "connectionTest",
        }
    }
}

const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS upload_records (
        id INTEGER PRIMARY KEY,
        source_path TEXT NOT NULL,
        filename TEXT NOT NULL,
        bytes INTEGER NOT NULL CHECK (bytes >= 0),
        uploaded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS gallery_images (
        path TEXT PRIMARY KEY NOT NULL,
        directory TEXT NOT NULL,
        filename TEXT NOT NULL,
        bytes INTEGER NOT NULL CHECK (bytes >= 0),
        width INTEGER NOT NULL CHECK (width > 0),
        height INTEGER NOT NULL CHECK (height > 0),
        resolution TEXT GENERATED ALWAYS AS (width || ' × ' || height) STORED,
        kind TEXT NOT NULL DEFAULT 'image' CHECK (kind IN ('image', 'video')),
        duration_seconds REAL,
        rgb_histogram TEXT,
        tags TEXT NOT NULL DEFAULT '[]',
        file_stamp TEXT NOT NULL,
        upload_id INTEGER UNIQUE REFERENCES upload_records(id),
        capture_metadata TEXT
    );

    CREATE INDEX IF NOT EXISTS gallery_images_directory ON gallery_images(directory);

    CREATE TABLE IF NOT EXISTS daily_token_usage (
        day TEXT PRIMARY KEY NOT NULL,
        tokens INTEGER NOT NULL CHECK (tokens >= 0)
    ) STRICT;

    CREATE TABLE IF NOT EXISTS daily_model_usage (
        day TEXT NOT NULL,
        scene TEXT NOT NULL,
        kind TEXT NOT NULL,
        model TEXT NOT NULL,
        tokens INTEGER NOT NULL CHECK (tokens >= 0),
        requests INTEGER NOT NULL CHECK (requests > 0),
        images INTEGER NOT NULL DEFAULT 0 CHECK (images >= 0),
        PRIMARY KEY (day, scene, kind, model)
    ) STRICT;

    CREATE TABLE IF NOT EXISTS recording_groups (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE
    ) STRICT;

    CREATE TABLE IF NOT EXISTS recordings (
        id INTEGER PRIMARY KEY,
        name TEXT,
        group_id INTEGER REFERENCES recording_groups(id) ON DELETE SET NULL,
        path TEXT NOT NULL UNIQUE,
        duration_ms INTEGER NOT NULL CHECK (duration_ms > 0),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        transcript TEXT NOT NULL DEFAULT '',
        segments TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'queued'
            CHECK (status IN ('queued', 'transcribing', 'awaiting_config', 'ready', 'failed')),
        error TEXT
    ) STRICT;

    CREATE TABLE IF NOT EXISTS recording_speaker_jobs (
        recording_id INTEGER PRIMARY KEY REFERENCES recordings(id) ON DELETE CASCADE,
        endpoint TEXT NOT NULL,
        task_id TEXT
    ) STRICT;

    CREATE TABLE IF NOT EXISTS recording_id_sequence (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        last_id INTEGER NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS workspace_chat_turns (
        id TEXT PRIMARY KEY NOT NULL,
        conversation_id TEXT NOT NULL,
        started_at TEXT NOT NULL,
        saved_at INTEGER NOT NULL,
        revision INTEGER NOT NULL CHECK (revision > 0),
        payload TEXT NOT NULL CHECK (json_type(payload) = 'object')
    ) STRICT;

    CREATE INDEX IF NOT EXISTS workspace_chat_turns_conversation
        ON workspace_chat_turns(conversation_id, started_at);

    CREATE TABLE IF NOT EXISTS note_folders (
        id INTEGER PRIMARY KEY,
        parent_id INTEGER REFERENCES note_folders(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        UNIQUE (parent_id, name)
    ) STRICT;

    CREATE TABLE IF NOT EXISTS notes (
        id INTEGER PRIMARY KEY,
        folder_id INTEGER REFERENCES note_folders(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        markdown_path TEXT,
        podcast_path TEXT,
        podcast_transcript TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    ) STRICT;

    CREATE INDEX IF NOT EXISTS notes_updated_at ON notes(updated_at DESC);

    CREATE TABLE IF NOT EXISTS whiteboards (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT NOT NULL CHECK (length(trim(title)) > 0),
        scene_revision INTEGER NOT NULL DEFAULT 1 CHECK (scene_revision > 0),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    ) STRICT;

    CREATE INDEX IF NOT EXISTS whiteboards_updated_at ON whiteboards(updated_at DESC);

    CREATE TABLE IF NOT EXISTS note_images (
        path TEXT PRIMARY KEY NOT NULL,
        note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE
    ) STRICT;

    CREATE TABLE IF NOT EXISTS note_id_sequence (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        last_id INTEGER NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS podcast_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        source_title TEXT NOT NULL,
        source_markdown TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued'
            CHECK (status IN ('queued', 'running', 'ready', 'failed')),
        stage TEXT NOT NULL DEFAULT 'reading',
        completed_segments INTEGER NOT NULL DEFAULT 0,
        total_segments INTEGER NOT NULL DEFAULT 0,
        briefs TEXT NOT NULL DEFAULT '[]',
        plan TEXT,
        scripts TEXT NOT NULL DEFAULT '[]',
        episode TEXT,
        error TEXT
    ) STRICT;

    CREATE INDEX IF NOT EXISTS podcast_jobs_note ON podcast_jobs(note_id, id DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS podcast_jobs_active_note ON podcast_jobs(note_id)
        WHERE status IN ('queued', 'running');

    CREATE TABLE IF NOT EXISTS podcast_cover_jobs (
        job_id INTEGER PRIMARY KEY REFERENCES podcast_jobs(id) ON DELETE CASCADE,
        prompt TEXT NOT NULL,
        error TEXT
    ) STRICT;

    CREATE TABLE IF NOT EXISTS recording_speakers (
        recording_id INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
        speaker_id INTEGER NOT NULL CHECK (speaker_id >= 0),
        name TEXT NOT NULL,
        PRIMARY KEY (recording_id, speaker_id)
    ) STRICT;
";

const VOICE_CATALOG: &str = include_str!("voice_types.json");
const VOICE_SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS voice_type (
        voice TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        gender TEXT NOT NULL,
        trait TEXT,
        accent TEXT,
        local_name TEXT,
        language TEXT,
        language_code TEXT,
        languages TEXT CHECK (json_type(languages) = 'array'),
        dialects TEXT CHECK (json_type(dialects) = 'array'),
        language_hints TEXT CHECK (json_type(language_hints) = 'object'),
        scenes TEXT CHECK (json_type(scenes) = 'array'),
        regions TEXT NOT NULL CHECK (json_type(regions) = 'array'),
        ssml INTEGER NOT NULL CHECK (ssml IN (0, 1)),
        instruct INTEGER NOT NULL CHECK (instruct IN (0, 1)),
        word_timestamp INTEGER NOT NULL CHECK (word_timestamp IN (0, 1))
    ) STRICT;

    CREATE TABLE IF NOT EXISTS voice_catalog_metadata (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL CHECK (json_type(value) = 'object')
    ) STRICT;
";

pub fn initialize(app_data_dir: &Path) -> Result<(), String> {
    let mut db = open(app_data_dir)?;
    let catalog = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    crate::global_search::migrate(&catalog)?;
    // Keep the previous catalog available as an archive when upgrading its schema.
    if has_column(&catalog, "voice_type", "age")? {
        catalog
            .execute("ALTER TABLE voice_type RENAME TO voice_type_legacy", [])
            .map_err(db_error)?;
    }
    catalog.execute_batch(VOICE_SCHEMA).map_err(db_error)?;
    catalog
        .execute(
            "INSERT INTO voice_type (
                voice, name, category, gender, trait, accent, local_name, language,
                language_code, languages, dialects, language_hints, scenes, regions,
                ssml, instruct, word_timestamp
             )
             SELECT
                seed.value ->> '$.voice',
                seed.value ->> '$.name',
                seed.value ->> '$.category',
                seed.value ->> '$.gender',
                seed.value ->> '$.trait',
                seed.value ->> '$.accent',
                seed.value ->> '$.local_name',
                seed.value ->> '$.language',
                seed.value ->> '$.language_code',
                seed.value ->> '$.languages',
                seed.value ->> '$.dialects',
                seed.value ->> '$.language_hints',
                seed.value ->> '$.scenes',
                seed.value ->> '$.regions',
                seed.value ->> '$.ssml',
                seed.value ->> '$.instruct',
                seed.value ->> '$.word_timestamp'
             FROM json_each(?1, '$.voices') AS seed
             WHERE NOT EXISTS (
                SELECT 1 FROM voice_type WHERE voice = seed.value ->> '$.voice'
             )",
            [VOICE_CATALOG],
        )
        .map_err(db_error)?;
    catalog
        .execute(
            "INSERT INTO voice_catalog_metadata (key, value)
             VALUES ('emotion_control', json_extract(?1, '$.emotion_control'))
             ON CONFLICT(key) DO NOTHING",
            [VOICE_CATALOG],
        )
        .map_err(db_error)?;
    catalog.commit().map_err(db_error)
}

pub fn open(app_data_dir: &Path) -> Result<Connection, String> {
    fs::create_dir_all(app_data_dir).map_err(|error| error.to_string())?;
    let mut connection =
        Connection::open(app_data_dir.join("arrodes.sqlite3")).map_err(db_error)?;
    connection
        .busy_timeout(Duration::from_secs(5))
        .map_err(db_error)?;
    connection
        .execute_batch("PRAGMA foreign_keys = ON;")
        .map_err(db_error)?;
    connection.execute_batch(SCHEMA).map_err(db_error)?;
    let migrate_note_folders = !has_column(&connection, "note_folders", "parent_id")?;
    if !has_column(&connection, "gallery_images", "capture_metadata")?
        || !has_column(&connection, "gallery_images", "kind")?
        || !has_column(&connection, "gallery_images", "duration_seconds")?
        || !has_column(&connection, "recordings", "name")?
        || !has_column(&connection, "recordings", "group_id")?
        || !has_column(&connection, "daily_model_usage", "images")?
        || !has_column(&connection, "notes", "folder_id")?
        || migrate_note_folders
    {
        if migrate_note_folders {
            // Replacing the legacy table must leave existing notes' folder IDs intact.
            connection
                .execute_batch("PRAGMA foreign_keys = OFF;")
                .map_err(db_error)?;
        }
        let migration = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(db_error)?;
        if !has_column(&migration, "gallery_images", "capture_metadata")? {
            migration
                .execute(
                    "ALTER TABLE gallery_images ADD COLUMN capture_metadata TEXT",
                    [],
                )
                .map_err(db_error)?;
        }
        if !has_column(&migration, "gallery_images", "kind")? {
            migration
                .execute(
                    "ALTER TABLE gallery_images ADD COLUMN kind TEXT NOT NULL DEFAULT 'image'",
                    [],
                )
                .map_err(db_error)?;
        }
        if !has_column(&migration, "gallery_images", "duration_seconds")? {
            migration
                .execute(
                    "ALTER TABLE gallery_images ADD COLUMN duration_seconds REAL",
                    [],
                )
                .map_err(db_error)?;
        }
        if !has_column(&migration, "recordings", "name")? {
            migration
                .execute("ALTER TABLE recordings ADD COLUMN name TEXT", [])
                .map_err(db_error)?;
        }
        if !has_column(&migration, "recordings", "group_id")? {
            migration
                .execute(
                    "ALTER TABLE recordings ADD COLUMN group_id INTEGER REFERENCES recording_groups(id) ON DELETE SET NULL",
                    [],
                )
                .map_err(db_error)?;
        }
        if !has_column(&migration, "daily_model_usage", "images")? {
            migration
                .execute(
                    "ALTER TABLE daily_model_usage ADD COLUMN images INTEGER NOT NULL DEFAULT 0 CHECK (images >= 0)",
                    [],
                )
                .map_err(db_error)?;
        }
        if !has_column(&migration, "notes", "folder_id")? {
            migration
                .execute(
                    "ALTER TABLE notes ADD COLUMN folder_id INTEGER REFERENCES note_folders(id) ON DELETE SET NULL",
                    [],
                )
                .map_err(db_error)?;
        }
        if migrate_note_folders && !has_column(&migration, "note_folders", "parent_id")? {
            migration
                .execute_batch(
                    "CREATE TABLE note_folders_new (
                        id INTEGER PRIMARY KEY,
                        parent_id INTEGER REFERENCES note_folders_new(id) ON DELETE SET NULL,
                        name TEXT NOT NULL,
                        UNIQUE (parent_id, name)
                     ) STRICT;
                     INSERT INTO note_folders_new (id, name) SELECT id, name FROM note_folders;
                     DROP TABLE note_folders;
                     ALTER TABLE note_folders_new RENAME TO note_folders;",
                )
                .map_err(db_error)?;
        }
        migration.commit().map_err(db_error)?;
        if migrate_note_folders {
            connection
                .execute_batch("PRAGMA foreign_keys = ON;")
                .map_err(db_error)?;
        }
    }
    connection
        .execute_batch(
            "CREATE UNIQUE INDEX IF NOT EXISTS note_folders_root_name
             ON note_folders(name) WHERE parent_id IS NULL;",
        )
        .map_err(db_error)?;
    Ok(connection)
}

pub fn record_model_usage(
    db: &Connection,
    scene: UsageScene,
    kind: &str,
    model: &str,
    tokens: Option<i64>,
    images: i64,
) -> Result<(), String> {
    db.execute(
        "INSERT INTO daily_model_usage (day, scene, kind, model, tokens, requests, images)
         VALUES (date('now', 'localtime'), ?1, ?2, ?3, ?4, 1, ?5)
         ON CONFLICT(day, scene, kind, model) DO UPDATE SET
            tokens = daily_model_usage.tokens + excluded.tokens,
            requests = daily_model_usage.requests + 1,
            images = daily_model_usage.images + excluded.images",
        params![scene.as_str(), kind, model, tokens.unwrap_or(0), images],
    )
    .map_err(db_error)?;
    Ok(())
}

pub async fn save_model_usage(
    directory: PathBuf,
    scene: UsageScene,
    kind: &'static str,
    model: String,
    tokens: Option<i64>,
    images: i64,
) {
    let saved = tauri::async_runtime::spawn_blocking(move || {
        record_model_usage(&open(&directory)?, scene, kind, &model, tokens, images)
    })
    .await;
    match saved {
        Ok(Ok(())) => {}
        Ok(Err(error)) => eprintln!("无法保存模型用量。{error}"),
        Err(error) => eprintln!("无法保存模型用量。{error}"),
    }
}

pub fn recent_model_usage(db: &Connection) -> Result<Vec<DailyModelUsage>, String> {
    let mut query = db
        .prepare(
            "WITH RECURSIVE days(day) AS (
                SELECT date('now', 'localtime', '-29 days')
                UNION ALL
                SELECT date(day, '+1 day') FROM days WHERE day < date('now', 'localtime')
             )
             SELECT days.day, coalesce(legacy.tokens, 0),
                    usage.scene, usage.kind, usage.model, usage.tokens, usage.requests, usage.images
             FROM days
             LEFT JOIN daily_token_usage AS legacy ON legacy.day = days.day
             LEFT JOIN daily_model_usage AS usage ON usage.day = days.day
             ORDER BY days.day, usage.scene, usage.kind, usage.model",
        )
        .map_err(db_error)?;
    let mut rows = query.query([]).map_err(db_error)?;
    let mut days: Vec<DailyModelUsage> = Vec::new();
    while let Some(row) = rows.next().map_err(db_error)? {
        let day: String = row.get(0).map_err(db_error)?;
        if days.last().is_none_or(|entry| entry.day != day) {
            days.push(DailyModelUsage {
                day,
                legacy_tokens: row.get(1).map_err(db_error)?,
                entries: Vec::new(),
            });
        }
        if let Some(scene) = row.get(2).map_err(db_error)? {
            days.last_mut().unwrap().entries.push(ModelUsage {
                scene,
                kind: row.get(3).map_err(db_error)?,
                model: row.get(4).map_err(db_error)?,
                tokens: row.get(5).map_err(db_error)?,
                requests: row.get(6).map_err(db_error)?,
                images: row.get(7).map_err(db_error)?,
            });
        }
    }
    Ok(days)
}

fn has_column(db: &Connection, table: &str, column: &str) -> Result<bool, String> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info(?1) WHERE name = ?2)",
        [table, column],
        |row| row.get(0),
    )
    .map_err(db_error)
}

pub fn file_stamp(metadata: &fs::Metadata) -> String {
    format!("{:?}", metadata.modified().ok())
}

#[cfg(target_os = "macos")]
pub fn record_upload(
    db: &Connection,
    path: &Path,
    filename: &str,
    bytes: u64,
) -> Result<i64, String> {
    db.execute(
        "INSERT INTO upload_records (source_path, filename, bytes) VALUES (?1, ?2, ?3)",
        params![path_text(path)?, filename, sql_bytes(bytes)?],
    )
    .map_err(db_error)?;
    Ok(db.last_insert_rowid())
}

struct MediaRow<'a> {
    path: &'a Path,
    filename: &'a str,
    file: &'a fs::Metadata,
    kind: MediaKind,
    width: u32,
    height: u32,
    histogram: Option<String>,
    tags: &'a [PhotoTag],
    upload_id: Option<i64>,
    capture: Option<String>,
    duration_seconds: Option<f64>,
}

fn write_media(db: &Connection, row: MediaRow<'_>) -> Result<(), String> {
    let directory = row.path.parent().ok_or("无法读取文件所在目录。")?;
    let tags = serde_json::to_string(row.tags).map_err(|error| error.to_string())?;
    db.execute(
        "INSERT INTO gallery_images (
            path, directory, filename, bytes, width, height, kind, duration_seconds,
            rgb_histogram, tags, file_stamp, upload_id, capture_metadata
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
        ON CONFLICT(path) DO UPDATE SET
            bytes = excluded.bytes, width = excluded.width, height = excluded.height,
            kind = excluded.kind, duration_seconds = excluded.duration_seconds,
            rgb_histogram = excluded.rgb_histogram, file_stamp = excluded.file_stamp,
            capture_metadata = excluded.capture_metadata",
        params![
            path_text(row.path)?,
            path_text(directory)?,
            row.filename,
            sql_bytes(row.file.len())?,
            row.width,
            row.height,
            row.kind.as_str(),
            row.duration_seconds,
            row.histogram,
            tags,
            file_stamp(row.file),
            row.upload_id,
            row.capture
        ],
    )
    .map_err(db_error)?;
    Ok(())
}

pub fn save_image(
    db: &Connection,
    path: &Path,
    filename: &str,
    file: &fs::Metadata,
    image: ImageMetadata,
    tags: &[PhotoTag],
    upload_id: Option<i64>,
) -> Result<(), String> {
    let histogram = image
        .histogram
        .as_ref()
        .map(|channels| {
            serde_json::to_string(&channels.each_ref().map(|channel| channel.as_slice()))
        })
        .transpose()
        .map_err(|error| error.to_string())?;
    let capture = serde_json::to_string(&image.capture).map_err(|error| error.to_string())?;
    write_media(
        db,
        MediaRow {
            path,
            filename,
            file,
            kind: MediaKind::Image,
            width: image.width,
            height: image.height,
            histogram,
            tags,
            upload_id,
            capture: Some(capture),
            duration_seconds: None,
        },
    )
}

pub fn save_video(
    db: &Connection,
    path: &Path,
    filename: &str,
    file: &fs::Metadata,
    video: VideoMetadata,
    capture: Option<CaptureMetadata>,
    tags: &[PhotoTag],
    upload_id: Option<i64>,
) -> Result<(), String> {
    // Clips keep SQL NULL when the container has no capture data, so a later read can retry.
    let capture = capture
        .map(|capture| serde_json::to_string(&Some(capture)).map_err(|error| error.to_string()))
        .transpose()?;
    write_media(
        db,
        MediaRow {
            path,
            filename,
            file,
            kind: MediaKind::Video,
            width: video.width,
            height: video.height,
            histogram: None,
            tags,
            upload_id,
            capture,
            duration_seconds: Some(video.duration_seconds),
        },
    )
}

pub fn indexed_files(
    db: &Connection,
    directory: &Path,
) -> Result<std::collections::HashMap<PathBuf, (u64, String)>, String> {
    let mut query = db
        .prepare("SELECT path, bytes, file_stamp FROM gallery_images WHERE directory = ?1")
        .map_err(db_error)?;
    let rows = query
        .query_map([path_text(directory)?], |row| {
            Ok((
                PathBuf::from(row.get::<_, String>(0)?),
                (row.get::<_, i64>(1)? as u64, row.get(2)?),
            ))
        })
        .map_err(db_error)?;
    rows.collect::<Result<_, _>>().map_err(db_error)
}

pub fn list_images(
    db: &Connection,
    directory: &Path,
    uploaded_only: bool,
) -> Result<Vec<GalleryImageFile>, String> {
    let mut query = db
        .prepare(
            "SELECT images.path, images.filename, images.bytes, images.width, images.height,
                images.resolution, images.upload_id IS NOT NULL, images.tags,
                images.capture_metadata, uploads.uploaded_at, images.kind,
                images.duration_seconds
             FROM gallery_images AS images
             LEFT JOIN upload_records AS uploads ON uploads.id = images.upload_id
             WHERE images.directory = ?1 AND (NOT ?2 OR images.upload_id IS NOT NULL)
             ORDER BY images.filename, images.path",
        )
        .map_err(db_error)?;
    let rows = query
        .query_map(params![path_text(directory)?, uploaded_only], |row| {
            let tags: String = row.get(7)?;
            let capture: Option<String> = row.get(8)?;
            let kind: String = row.get(10)?;
            Ok(GalleryImageFile {
                path: PathBuf::from(row.get::<_, String>(0)?),
                directory: directory.to_path_buf(),
                filename: row.get(1)?,
                bytes: row.get::<_, i64>(2)? as u64,
                width: row.get(3)?,
                height: row.get(4)?,
                resolution: row.get(5)?,
                kind: MediaKind::from_str(&kind),
                duration_seconds: row.get(11)?,
                uploaded: row.get(6)?,
                tags: serde_json::from_str(&tags).unwrap_or_default(),
                captured_at: capture
                    .as_deref()
                    .and_then(|json| serde_json::from_str::<CaptureMetadata>(json).ok())
                    .and_then(|metadata| metadata.captured_at),
                imported_at: row.get(9)?,
                needs_capture_metadata: capture.is_none(),
            })
        })
        .map_err(db_error)?;
    rows.collect::<Result<_, _>>().map_err(db_error)
}

pub fn move_image(
    db: &Connection,
    source: &Path,
    destination: &Path,
    metadata: &fs::Metadata,
) -> Result<(), String> {
    let directory = destination.parent().ok_or("无法读取目标文件夹。")?;
    // A file removed outside Arrodes may leave an old index at the destination.
    db.execute(
        "DELETE FROM gallery_images WHERE path = ?1",
        [path_text(destination)?],
    )
    .map_err(db_error)?;
    let updated = db
        .execute(
            "UPDATE gallery_images SET path = ?1, directory = ?2, file_stamp = ?3 WHERE path = ?4",
            params![
                path_text(destination)?,
                path_text(directory)?,
                file_stamp(metadata),
                path_text(source)?
            ],
        )
        .map_err(db_error)?;
    if updated == 0 {
        return Err("图片未收录在画廊中。".into());
    }
    Ok(())
}

pub fn is_uploaded_image(db: &Connection, path: &Path) -> Result<bool, String> {
    db.query_row(
        "SELECT upload_id IS NOT NULL FROM gallery_images WHERE path = ?1",
        [path_text(path)?],
        |row| row.get(0),
    )
    .optional()
    .map(|uploaded| uploaded.unwrap_or(false))
    .map_err(db_error)
}

pub fn delete_gallery_image(db: &Connection, path: &Path) -> Result<(), String> {
    let deleted = db
        .execute(
            "DELETE FROM gallery_images WHERE path = ?1",
            [path_text(path)?],
        )
        .map_err(db_error)?;
    if deleted == 0 {
        return Err("图片未收录在画廊中。".into());
    }
    Ok(())
}

#[cfg(target_os = "macos")]
pub fn uploaded_image_path(db: &Connection, id: i64) -> Result<PathBuf, String> {
    db.query_row(
        "SELECT path FROM gallery_images WHERE upload_id = ?1",
        [id],
        |row| row.get::<_, String>(0).map(PathBuf::from),
    )
    .optional()
    .map_err(db_error)?
    .ok_or_else(|| "上传的图片已不在画廊中。".into())
}

pub fn photo_tags(db: &Connection, path: &Path) -> Result<Vec<PhotoTag>, String> {
    let tags: String = db
        .query_row(
            "SELECT tags FROM gallery_images WHERE path = ?1",
            [path_text(path)?],
            |row| row.get(0),
        )
        .optional()
        .map_err(db_error)?
        .ok_or("图片未收录在画廊中。")?;
    serde_json::from_str(&tags).map_err(|error| error.to_string())
}

pub fn set_photo_tags(db: &Connection, path: &Path, tags: &[PhotoTag]) -> Result<(), String> {
    let tags = serde_json::to_string(tags).map_err(|error| error.to_string())?;
    let updated = db
        .execute(
            "UPDATE gallery_images SET tags = ?1 WHERE path = ?2",
            params![tags, path_text(path)?],
        )
        .map_err(db_error)?;
    if updated == 0 {
        return Err("图片未收录在画廊中。".into());
    }
    Ok(())
}

pub fn photo_histogram(db: &Connection, path: &Path) -> Result<Option<Vec<Vec<u32>>>, String> {
    let histogram: Option<String> = db
        .query_row(
            "SELECT rgb_histogram FROM gallery_images WHERE path = ?1",
            [path_text(path)?],
            |row| row.get(0),
        )
        .optional()
        .map_err(db_error)?
        .flatten();
    histogram
        .map(|value| serde_json::from_str(&value))
        .transpose()
        .map_err(|error| error.to_string())
}

pub fn photo_capture_metadata(
    db: &Connection,
    path: &Path,
    read_legacy: impl FnOnce() -> Result<Option<CaptureMetadata>, String>,
) -> Result<Option<CaptureMetadata>, String> {
    let path = path_text(path)?;
    let saved: Option<String> = db
        .query_row(
            "SELECT capture_metadata FROM gallery_images WHERE path = ?1",
            [path],
            |row| row.get(0),
        )
        .optional()
        .map_err(db_error)?
        .ok_or("图片未收录在画廊中。")?;
    if let Some(json) = saved {
        return serde_json::from_str(&json).map_err(|error| error.to_string());
    }

    // SQL NULL marks an older row. JSON null records a photo with no capture data.
    let capture = read_legacy()?;
    let json = serde_json::to_string(&capture).map_err(|error| error.to_string())?;
    db.execute(
        "UPDATE gallery_images SET capture_metadata = ?1 WHERE path = ?2 AND capture_metadata IS NULL",
        params![json, path],
    )
    .map_err(db_error)?;
    Ok(capture)
}

pub fn db_error(error: rusqlite::Error) -> String {
    format!("无法访问 Arrodes 数据库。{error}")
}

fn path_text(path: &Path) -> Result<&str, String> {
    path.to_str()
        .ok_or_else(|| "文件路径包含无法保存的字符。".into())
}

fn sql_bytes(bytes: u64) -> Result<i64, String> {
    i64::try_from(bytes).map_err(|_| "文件大小超出 SQLite 整数支持范围。".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_existing_image_calls_when_adding_generated_image_counts() {
        let directory = tempfile::tempdir().unwrap();
        let db = open(directory.path()).unwrap();
        db.execute_batch(
            "ALTER TABLE daily_model_usage DROP COLUMN images;
             INSERT INTO daily_model_usage (day, scene, kind, model, tokens, requests)
             VALUES (date('now', 'localtime'), 'notes', 'imageGeneration', 'image-model', 0, 1);",
        )
        .unwrap();
        drop(db);

        let db = open(directory.path()).unwrap();
        let days = recent_model_usage(&db).unwrap();
        let saved = &days.last().unwrap().entries[0];
        assert_eq!((saved.requests, saved.images), (1, 0));

        record_model_usage(
            &db,
            UsageScene::Notes,
            "imageGeneration",
            "image-model",
            Some(10),
            1,
        )
        .unwrap();
        let days = recent_model_usage(&db).unwrap();
        let saved = &days.last().unwrap().entries[0];
        assert_eq!((saved.requests, saved.images, saved.tokens), (2, 1, 10));
    }

    #[test]
    fn initialize_restores_missing_voice_types_and_preserves_existing_rows() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path();
        initialize(path).unwrap();
        let db = open(path).unwrap();
        let voice_count = || {
            db.query_row("SELECT count(*) FROM voice_type", [], |row| {
                row.get::<_, i64>(0)
            })
            .unwrap()
        };
        assert_eq!(voice_count(), 153);

        db.execute(
            "UPDATE voice_type SET name = '自定义名称' WHERE voice = 'longanhuan_v3.1'",
            [],
        )
        .unwrap();
        db.execute(
            "DELETE FROM voice_type WHERE voice = 'longanlingxin_v3.1'",
            [],
        )
        .unwrap();

        initialize(path).unwrap();
        initialize(path).unwrap();
        let voice_name = |voice: &str| {
            db.query_row(
                "SELECT name FROM voice_type WHERE voice = ?1",
                [voice],
                |row| row.get::<_, String>(0),
            )
            .unwrap()
        };
        assert_eq!(voice_count(), 153);
        assert_eq!(voice_name("longanhuan_v3.1"), "自定义名称");
        assert_eq!(voice_name("longanlingxin_v3.1"), "龙安灵心_v3.1");
    }

    #[test]
    fn initialize_archives_the_previous_voice_catalog() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path();
        let db = open(path).unwrap();
        db.execute_batch(
            "CREATE TABLE voice_type (voice TEXT PRIMARY KEY, name TEXT NOT NULL, age TEXT NOT NULL);
             INSERT INTO voice_type VALUES ('longanyang', '龙安洋', '20~30岁');",
        )
        .unwrap();

        initialize(path).unwrap();
        initialize(path).unwrap();

        let archived_name: String = db
            .query_row(
                "SELECT name FROM voice_type_legacy WHERE voice = 'longanyang'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let (voice_count, legacy_count): (i64, i64) = db
            .query_row(
                "SELECT count(*), count(*) FILTER (WHERE voice = 'longanyang') FROM voice_type",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(archived_name, "龙安洋");
        assert_eq!((voice_count, legacy_count), (153, 0));
    }
}

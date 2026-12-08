use std::path::Path;

use rusqlite::{Connection, params};
use serde::Serialize;
use tauri::{Manager, WebviewWindow, async_runtime::spawn_blocking};

use crate::{database, gallery_storage};

const SCHEMA: &str = "
    CREATE TABLE search_documents (
        rowid INTEGER PRIMARY KEY,
        kind TEXT NOT NULL,
        item_id TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        UNIQUE (kind, item_id)
    );
    CREATE VIRTUAL TABLE workspace_fts USING fts5(
        title, body, content='search_documents', content_rowid='rowid', tokenize='trigram'
    );
    CREATE TRIGGER search_documents_insert AFTER INSERT ON search_documents BEGIN
        INSERT INTO workspace_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
    END;
    CREATE TRIGGER search_documents_delete AFTER DELETE ON search_documents BEGIN
        INSERT INTO workspace_fts(workspace_fts, rowid, title, body)
        VALUES ('delete', old.rowid, old.title, old.body);
    END;
    CREATE TRIGGER search_documents_update AFTER UPDATE ON search_documents BEGIN
        INSERT INTO workspace_fts(workspace_fts, rowid, title, body)
        VALUES ('delete', old.rowid, old.title, old.body);
        INSERT INTO workspace_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
    END;
";

pub fn migrate(db: &Connection) -> Result<(), String> {
    let installed: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name = 'workspace_fts')",
            [],
            |row| row.get(0),
        )
        .map_err(database::db_error)?;
    if installed {
        return Ok(());
    }

    db.execute_batch(SCHEMA).map_err(database::db_error)?;
    // The backfill and the write triggers use the same projection for each source.
    for (kind, table, key, columns, projection) in [
        ("note", "notes", "id", "title, content", "title, content"),
        (
            "recording",
            "recordings",
            "id",
            "name, transcript",
            "coalesce(name, '录音 ' || id), transcript",
        ),
        (
            "photo",
            "gallery_images",
            "path",
            "path, filename, tags",
            "filename,
             coalesce((SELECT group_concat(value ->> '$.name', ' ') FROM json_each(
                 CASE WHEN json_valid(tags) THEN tags ELSE '[]' END
             )), '')",
        ),
        ("whiteboard", "whiteboards", "id", "title", "title, ''"),
    ] {
        let insert = format!(
            "INSERT INTO search_documents(kind, item_id, title, body)
             SELECT '{kind}', {key}, {projection} FROM {table}"
        );
        let remove =
            format!("DELETE FROM search_documents WHERE kind = '{kind}' AND item_id = old.{key}");
        db.execute_batch(&format!(
            "{insert};
             CREATE TRIGGER search_{table}_insert AFTER INSERT ON {table} BEGIN
                 {insert} WHERE {key} = new.{key};
             END;
             CREATE TRIGGER search_{table}_update AFTER UPDATE OF {columns} ON {table} BEGIN
                 {remove};
                 {insert} WHERE {key} = new.{key};
             END;
             CREATE TRIGGER search_{table}_delete AFTER DELETE ON {table} BEGIN
                 {remove};
             END;"
        ))
        .map_err(database::db_error)?;
    }
    Ok(())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    kind: String,
    id: String,
    title: String,
    snippet: String,
    term: Option<String>,
    folder: Option<String>,
}

fn require_main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请在主窗口使用全局搜索。".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn prepare_gallery_search(window: WebviewWindow) -> Result<Vec<String>, String> {
    require_main(&window)?;
    let app = window.app_handle().clone();
    spawn_blocking(move || gallery_storage::prepare_gallery_search(&app))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn search_workspace(
    window: WebviewWindow,
    query: String,
) -> Result<Vec<SearchHit>, String> {
    require_main(&window)?;
    let app = window.app_handle().clone();
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    spawn_blocking(move || {
        let db = database::open(&directory)?;
        let gallery = gallery_storage::gallery_search_roots(&app).ok();
        search(
            &db,
            &query,
            gallery
                .as_ref()
                .map(|(root, default)| (root.as_path(), default.as_path())),
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

fn search(
    db: &Connection,
    query: &str,
    gallery: Option<(&Path, &Path)>,
) -> Result<Vec<SearchHit>, String> {
    let query: String = query.trim().chars().take(256).collect();
    let terms: Vec<_> = query.split_whitespace().take(16).collect();
    if terms.is_empty() {
        return Ok(Vec::new());
    }
    let (indexed, short): (Vec<_>, Vec<_>) = terms
        .iter()
        .copied()
        .partition(|term| term.chars().count() >= 3);
    let expression = indexed
        .iter()
        .map(|term| format!("\"{}\"", term.replace('"', "\"\"")))
        .collect::<Vec<_>>()
        .join(" AND ");
    let short = serde_json::to_string(&short).map_err(|error| error.to_string())?;
    let source = if indexed.is_empty() {
        "FROM search_documents AS doc WHERE ?1 = ''"
    } else {
        "FROM workspace_fts JOIN search_documents AS doc ON doc.rowid = workspace_fts.rowid
         WHERE workspace_fts MATCH ?1"
    };
    let order = if indexed.is_empty() {
        "instr(lower(doc.title), lower(?3)) = 0, doc.rowid DESC"
    } else {
        "bm25(workspace_fts, 6.0, 1.0), doc.rowid DESC"
    };
    let sql = format!(
        "SELECT doc.kind, doc.item_id, doc.title, doc.body {source}
         AND NOT EXISTS (
             SELECT 1 FROM json_each(?2) AS term
             WHERE instr(lower(doc.title), lower(term.value)) = 0
               AND instr(lower(doc.body), lower(term.value)) = 0
         )
         ORDER BY {order}"
    );
    let mut statement = db.prepare(&sql).map_err(database::db_error)?;
    let mut rows = if indexed.is_empty() {
        statement.query(params![expression, short, terms[0]])
    } else {
        statement.query(params![expression, short])
    }
    .map_err(database::db_error)?;

    let mut hits = Vec::new();
    while let Some(row) = rows.next().map_err(database::db_error)? {
        let kind: String = row.get(0).map_err(database::db_error)?;
        let id: String = row.get(1).map_err(database::db_error)?;
        let folder = if kind == "photo" {
            let Some((root, default)) = gallery else {
                continue;
            };
            let photo = Path::new(&id);
            if !gallery_storage::is_searchable_photo(db, root, default, photo) {
                continue;
            }
            photo
                .parent()
                .and_then(|parent| parent.strip_prefix(root).ok())
                .and_then(|relative| relative.iter().next())
                .and_then(|name| name.to_str().map(str::to_owned))
        } else {
            None
        };
        let body: String = row.get(3).map_err(database::db_error)?;
        let (snippet, term) = excerpt(&body, &terms);
        hits.push(SearchHit {
            kind,
            id,
            title: row.get(2).map_err(database::db_error)?,
            snippet,
            term,
            folder,
        });
        if hits.len() == 24 {
            break;
        }
    }
    Ok(hits)
}

fn excerpt(body: &str, terms: &[&str]) -> (String, Option<String>) {
    let lower = body.to_lowercase();
    let matched = terms
        .iter()
        .filter_map(|term| {
            lower
                .find(&term.to_lowercase())
                .map(|offset| (offset, *term))
        })
        .min_by_key(|(offset, _)| *offset);
    let start = matched
        .map(|(offset, _)| lower[..offset].chars().count().saturating_sub(24))
        .unwrap_or_default();
    let body_len = body.chars().count();
    let end = start + 120;
    let middle = body
        .chars()
        .skip(start)
        .take(120)
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let prefix = if start > 0 { "…" } else { "" };
    let suffix = if end < body_len { "…" } else { "" };
    (
        format!("{prefix}{middle}{suffix}"),
        matched.map(|(_, term)| term.to_owned()),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_index_in_sync_with_existing_and_new_workspace_content() {
        let data = tempfile::tempdir().unwrap();
        let root = data.path().join("gallery");
        let folder = root.join("相册");
        std::fs::create_dir_all(&folder).unwrap();
        let photo = folder.join("Poster.jpg");
        std::fs::write(&photo, []).unwrap();

        let mut db = database::open(data.path()).unwrap();
        db.execute_batch(
            "INSERT INTO notes (title, content) VALUES ('会议笔记', '明天下午讨论布展 plans');
             INSERT INTO recordings (path, duration_ms, transcript)
             VALUES ('meeting.wav', 1000, '我们继续讨论布展');
             INSERT INTO whiteboards (id, title) VALUES ('board', '布展方案');",
        )
        .unwrap();
        db.execute(
            r##"INSERT INTO gallery_images (path, directory, filename, bytes, width, height, file_stamp, tags)
                VALUES (?1, ?2, 'Poster.jpg', 0, 1, 1, '', '[{"name":"布展参考","color":"#ffffff"}]')"##,
            params![photo.to_str().unwrap(), folder.to_str().unwrap()],
        )
        .unwrap();

        let migration = db.transaction().unwrap();
        migrate(&migration).unwrap();
        migrate(&migration).unwrap();
        migration.commit().unwrap();

        let gallery = Some((root.as_path(), root.as_path()));
        let hits = search(&db, "布展", gallery).unwrap();
        assert_eq!(hits.len(), 4);
        let image = hits.iter().find(|hit| hit.kind == "photo").unwrap();
        assert_eq!(image.folder.as_deref(), Some("相册"));
        assert_eq!(image.term.as_deref(), Some("布展"));
        assert_eq!(search(&db, "POSTER 布展", gallery).unwrap().len(), 1);
        assert_eq!(
            search(&db, "讨论布展 plans", gallery).unwrap()[0].kind,
            "note"
        );
        assert!(search(&db, "布展 AND*", gallery).unwrap().is_empty());
        assert!(search(&db, "\" OR ]", gallery).unwrap().is_empty());
        assert!(search(&db, "ffffff", gallery).unwrap().is_empty());

        let change = db.transaction().unwrap();
        change
            .execute("UPDATE recordings SET transcript = '电源布线'", [])
            .unwrap();
        assert_eq!(search(&change, "电源布线", gallery).unwrap().len(), 1);
        change.rollback().unwrap();
        assert!(search(&db, "电源布线", gallery).unwrap().is_empty());

        db.execute_batch(
            "UPDATE notes SET content = '已改为灯光调试';
             DELETE FROM whiteboards;
             INSERT INTO whiteboards (id, title) VALUES ('new-board', '灯光调试');",
        )
        .unwrap();
        database::set_photo_tags(
            &db,
            &photo,
            &[database::PhotoTag {
                name: "灯光调试".into(),
                color: "#ffffff".into(),
            }],
        )
        .unwrap();
        assert_eq!(search(&db, "布展", gallery).unwrap()[0].kind, "recording");
        assert_eq!(search(&db, "灯光调试", gallery).unwrap().len(), 3);
        std::fs::remove_file(photo).unwrap();
        assert!(search(&db, "Poster", gallery).unwrap().is_empty());
    }
}

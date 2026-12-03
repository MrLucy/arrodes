use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{Manager, WebviewWindow, async_runtime::spawn_blocking};

use crate::database;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnSnapshot {
    conversation_id: String,
    revision: i64,
    saved_at: i64,
    turn: Value,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationSummary {
    id: String,
    first_question: String,
    updated_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredTurn {
    saved_at: i64,
    turn: Value,
}

#[tauri::command]
pub async fn save_workspace_turn(
    window: WebviewWindow,
    snapshot: TurnSnapshot,
) -> Result<(), String> {
    with_history(window, move |db| save_turn(db, snapshot)).await
}

#[tauri::command]
pub async fn list_workspace_conversations(
    window: WebviewWindow,
) -> Result<Vec<ConversationSummary>, String> {
    with_history(window, list_conversations).await
}

#[tauri::command]
pub async fn get_workspace_conversation(
    window: WebviewWindow,
    conversation_id: String,
) -> Result<Vec<StoredTurn>, String> {
    with_history(window, move |db| get_conversation(db, &conversation_id)).await
}

async fn with_history<T: Send + 'static>(
    window: WebviewWindow,
    operation: impl FnOnce(&Connection) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    if window.label() != "main" {
        return Err("请在主窗口查看历史对话。".into());
    }
    let directory = window
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    spawn_blocking(move || operation(&database::open(&directory)?))
        .await
        .map_err(|error| error.to_string())?
}

fn save_turn(db: &Connection, snapshot: TurnSnapshot) -> Result<(), String> {
    let field = |key| {
        snapshot.turn[key]
            .as_str()
            .filter(|value| !value.trim().is_empty())
            .ok_or_else(|| "对话记录不完整。".to_owned())
    };
    let id = field("id")?;
    let started_at = field("at")?;
    field("question")?;
    db.execute(
        "INSERT INTO workspace_chat_turns (id, conversation_id, started_at, saved_at, revision, payload)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(id) DO UPDATE SET
             saved_at = excluded.saved_at,
             revision = excluded.revision,
             payload = excluded.payload
         WHERE workspace_chat_turns.conversation_id = excluded.conversation_id
           AND workspace_chat_turns.revision < excluded.revision",
        params![
            id, snapshot.conversation_id, started_at, snapshot.saved_at,
            snapshot.revision, snapshot.turn.to_string(),
        ],
    )
    .map_err(database::db_error)?;
    Ok(())
}

fn list_conversations(db: &Connection) -> Result<Vec<ConversationSummary>, String> {
    let mut statement = db
        .prepare(
            "SELECT summary.conversation_id,
             (SELECT substr(json_extract(first_turn.payload, '$.question'), 1, 200)
              FROM workspace_chat_turns AS first_turn
              WHERE first_turn.conversation_id = summary.conversation_id
              ORDER BY first_turn.started_at, first_turn.rowid LIMIT 1),
             summary.updated_at
         FROM (
             SELECT conversation_id, max(started_at) AS updated_at
             FROM workspace_chat_turns GROUP BY conversation_id
         ) AS summary
         ORDER BY summary.updated_at DESC, summary.conversation_id",
        )
        .map_err(database::db_error)?;
    statement
        .query_map([], |row| {
            Ok(ConversationSummary {
                id: row.get(0)?,
                first_question: row.get(1)?,
                updated_at: row.get(2)?,
            })
        })
        .map_err(database::db_error)?
        .collect::<Result<_, _>>()
        .map_err(database::db_error)
}

fn get_conversation(db: &Connection, conversation_id: &str) -> Result<Vec<StoredTurn>, String> {
    let mut statement = db
        .prepare(
            "SELECT saved_at, payload FROM workspace_chat_turns
             WHERE conversation_id = ?1 ORDER BY started_at, rowid",
        )
        .map_err(database::db_error)?;
    let rows = statement
        .query_map([conversation_id], |row| {
            Ok((row.get(0)?, row.get::<_, String>(1)?))
        })
        .map_err(database::db_error)?;
    rows.map(|row| {
        let (saved_at, payload) = row.map_err(database::db_error)?;
        Ok(StoredTurn {
            saved_at,
            turn: serde_json::from_str(&payload)
                .map_err(|error| format!("无法读取对话记录。{error}"))?,
        })
    })
    .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn restores_chats_in_order_and_keeps_the_newest_turn_snapshot() {
        let directory = tempfile::tempdir().unwrap();
        let db = database::open(directory.path()).unwrap();
        let store = |conversation: &str, id: &str, day: &str, revision, answer: &str| {
            save_turn(
                &db,
                TurnSnapshot {
                    conversation_id: conversation.into(),
                    revision,
                    saved_at: revision * 10,
                    turn: json!({
                        "id": id,
                        "at": format!("2026-12-{day}T08:00:00.000Z"),
                        "question": format!("提问{id}"),
                        "answer": answer,
                    }),
                },
            )
            .unwrap();
        };
        store("one", "a", "01", 1, "");
        store("two", "b", "02", 1, "第二个对话");
        store("one", "c", "03", 3, "完整回复");
        store("one", "c", "03", 2, "较旧的流式回复");
        drop(db);

        let db = database::open(directory.path()).unwrap();
        let history = list_conversations(&db).unwrap();
        assert_eq!(
            history
                .iter()
                .map(|chat| chat.id.as_str())
                .collect::<Vec<_>>(),
            ["one", "two"]
        );
        assert_eq!(history[0].first_question, "提问a");
        let turns = get_conversation(&db, "one").unwrap();
        assert_eq!(turns.len(), 2);
        assert_eq!(turns[0].turn["id"], "a");
        assert_eq!(turns[1].turn["answer"], "完整回复");
        assert_eq!(turns[1].saved_at, 30);
    }
}

use std::{sync::Mutex, time::Duration};

use serde::{Deserialize, Serialize};
use tokio::{sync::oneshot, time::timeout};

use super::ChatEvent;

#[derive(Debug, Deserialize, PartialEq, Serialize)]
#[serde(tag = "operation", rename_all = "snake_case", deny_unknown_fields)]
pub enum NoteEdit {
    ReplaceDocument {
        markdown: String,
        preserve_images: Option<bool>,
    },
    Append {
        markdown: String,
    },
    ReplaceSelection {
        markdown: String,
    },
    ReplaceText {
        original: String,
        replacement: String,
    },
    InsertRelative {
        anchor: String,
        position: RelativePosition,
        markdown: String,
    },
    Rename {
        title: String,
    },
    RemoveImages {
        image_scope: ImageRemovalScope,
        image_src: Option<String>,
    },
}

#[derive(Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ImageRemovalScope {
    Source,
    All,
}

#[derive(Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RelativePosition {
    BeforeText,
    AfterText,
}

#[derive(Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum NoteImagePosition {
    Start,
    #[default]
    End,
    Cursor,
    AfterText,
    BeforeText,
}

#[derive(Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct NoteImageInsertion {
    pub image_id: String,
    #[serde(default)]
    pub position: NoteImagePosition,
    pub alt: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub anchor: Option<String>,
}

struct PendingEdit {
    call_id: String,
    sender: oneshot::Sender<Result<Option<String>, String>>,
}

#[derive(Default)]
pub(super) struct NoteEdits(Mutex<Option<PendingEdit>>);

impl NoteEdits {
    pub async fn apply(
        &self,
        call_id: &str,
        event: ChatEvent,
        emit: &mut impl FnMut(ChatEvent) -> Result<(), String>,
    ) -> Result<Option<String>, String> {
        let (sender, receiver) = oneshot::channel();
        *self.0.lock().map_err(|_| "无法准备笔记编辑。")? = Some(PendingEdit {
            call_id: call_id.to_owned(),
            sender,
        });
        let result = match emit(event) {
            Ok(()) => match timeout(Duration::from_secs(30), receiver).await {
                Ok(Ok(result)) => result,
                _ => Err("未收到编辑器的修改结果，请检查当前笔记。".into()),
            },
            Err(error) => Err(error),
        };
        self.0.lock().map_err(|_| "无法结束笔记编辑。")?.take();
        result
    }

    pub fn complete(
        &self,
        call_id: &str,
        error: Option<String>,
        image_path: Option<String>,
    ) -> Result<(), String> {
        let mut pending = self.0.lock().map_err(|_| "无法提交笔记编辑结果。")?;
        if pending.as_ref().is_none_or(|edit| edit.call_id != call_id) {
            return Err("这次笔记编辑已结束。".into());
        }
        pending
            .take()
            .unwrap()
            .sender
            .send(error.map_or(Ok(image_path), Err))
            .map_err(|_| "这次笔记编辑已结束。".into())
    }
}

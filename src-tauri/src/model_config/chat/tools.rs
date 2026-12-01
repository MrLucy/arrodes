use std::collections::BTreeMap;

use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use serde_json::{Value, json};

use super::{
    ModelClient, Protocol,
    note_edit::{ImageRemovalScope, NoteEdit, NoteImageInsertion, NoteImagePosition},
};

pub(super) const IMAGE_TOOL: &str = "generate_image";
pub(super) const EDIT_TOOL: &str = "edit_note";
pub(super) const INSERT_IMAGE_TOOL: &str = "insert_note_image";

pub(super) fn image_tool(protocol: Protocol) -> Value {
    let schema = json!({
        "type": "object",
        "properties": {"prompt": {
            "type": "string",
            "description": "直接描述所需图片的主体、构图、风格和画面文字，仅包含出图所需的信息。",
        }},
        "required": ["prompt"],
        "additionalProperties": false,
    });
    tool_definition(
        protocol,
        IMAGE_TOOL,
        "根据用户的要求生成一张新图片，适用于笔记配图、插画、封面等。图片会直接显示在对话中。",
        schema,
    )
}

pub(super) fn edit_tool(protocol: Protocol, has_selection: bool, whole_rewrite: bool) -> Value {
    let mut operations = vec!["replace_document"];
    if !whole_rewrite {
        operations.extend([
            "replace_text",
            "insert_relative",
            "append",
            "rename",
            "remove_images",
        ]);
        if has_selection {
            operations.push("replace_selection");
        }
    }
    let mut schema = json!({
        "type": "object",
        "properties": {
            "operation": {
                "type": "string",
                "enum": operations,
                "description": "replace_document 重写、重做或重新整理整篇正文，无需匹配原文。replace_text 只用于精确替换或删除具体可见文字。remove_images 删除正文中的图片引用。insert_relative 定位插入正文。append 续写到文末。rename 修改标题。replace_selection 改写发送消息时选中的正文。"
            },
            "original": {"type": "string", "description": "replace_text 对应的可见原文，保留字形和标点。"},
            "replacement": {"type": "string", "description": "replace_text 写入的新文字；传空字符串删除匹配内容。"},
            "anchor": {"type": "string", "description": "insert_relative 定位用的可见标题或段落原文。"},
            "position": {"type": "string", "enum": ["before_text", "after_text"], "description": "insert_relative 在锚点段落之前或之后插入。"},
            "title": {"type": "string", "description": "rename 要写入的新笔记标题。"},
            "image_scope": {"type": "string", "enum": ["source", "all"], "description": "remove_images 按图片引用地址删除一张；用户明确要求删除全部图片时用 all。"},
            "image_src": {"type": "string", "description": "image_scope 为 source 时填写笔记中现有图片的 Markdown 引用地址。"},
            "preserve_images": {"type": "boolean", "description": "replace_document 默认保留旧图片。整篇重写需要省略旧图片时填 false。润色或用户要求保留图片时填 true，并保留原引用。"},
            "markdown": {
                "type": "string",
                "description": "要写入的 Markdown，不加外层代码围栏。replace_document 填写新整篇正文，其余操作只填写对应的新内容。"
            }
        },
        "required": ["operation"],
        "additionalProperties": false
    });
    if whole_rewrite {
        schema["properties"]
            .as_object_mut()
            .unwrap()
            .retain(|name, _| {
                matches!(name.as_str(), "operation" | "markdown" | "preserve_images")
            });
        schema["required"] = json!(["operation", "markdown"]);
    }
    tool_definition(
        protocol,
        EDIT_TOOL,
        "按用户明确的修改要求直接编辑当前打开的笔记正文。总结、问答或只请求建议时直接回复。",
        schema,
    )
}

pub(super) fn insert_image_tool(protocol: Protocol) -> Value {
    tool_definition(
        protocol,
        INSERT_IMAGE_TOOL,
        "将本次对话中已生成的图片保存到当前笔记的 images 目录，随后把 Markdown 图片引用插入正文。使用生成结果或可用图片清单中的 imageId。",
        json!({
            "type": "object",
            "properties": {
                "image_id": {"type": "string", "description": "已生成图片的 imageId。"},
                "position": {"type": "string", "enum": ["start", "end", "cursor", "before_text", "after_text"], "description": "插到文首、文末、光标或指定段落前后。用户指定‘某段/标题下方’时用 after_text，并提供 anchor。"},
                "anchor": {"type": "string", "description": "按段落前后插入时提供标题或段落的可见原文，优先复制完整标题或段落。"},
                "alt": {"type": "string", "description": "图片的简短替代文本。"}
            },
            "required": ["image_id"],
            "additionalProperties": false
        }),
    )
}

fn tool_definition(protocol: Protocol, name: &str, description: &str, schema: Value) -> Value {
    let mut tool = json!({"name": name, "description": description});
    match protocol {
        Protocol::Openai => {
            tool["parameters"] = schema;
            json!({"type": "function", "function": tool})
        }
        Protocol::Anthropic => {
            tool["input_schema"] = schema;
            tool
        }
    }
}

#[derive(Default)]
pub(super) struct ToolStream {
    openai_calls: BTreeMap<u64, OpenAiCall>,
    openai_text: String,
    openai_reasoning: Option<String>,
    claude_blocks: BTreeMap<u64, ClaudeBlock>,
}

#[derive(Default, serde::Serialize)]
struct OpenAiFunction {
    name: String,
    arguments: String,
}

#[derive(Default)]
struct OpenAiCall {
    id: String,
    function: OpenAiFunction,
}

struct ClaudeBlock {
    content: Value,
    input_json: String,
}

pub(super) struct ToolCall {
    pub id: String,
    pub name: String,
    input: Value,
}

pub(super) struct ToolRound {
    pub assistant: Value,
    pub calls: Vec<ToolCall>,
}

impl ToolStream {
    pub fn accept_openai(&mut self, delta: &Value) {
        if let Some(text) = delta["content"].as_str() {
            self.openai_text.push_str(text);
        }
        if let Some(text) = delta["reasoning_content"].as_str() {
            self.openai_reasoning
                .get_or_insert_with(String::new)
                .push_str(text);
        }
        for call in delta["tool_calls"].as_array().into_iter().flatten() {
            let Some(index) = call["index"].as_u64() else {
                continue;
            };
            let entry = self.openai_calls.entry(index).or_default();
            if let Some(id) = call["id"].as_str() {
                entry.id = id.to_owned();
            }
            if let Some(name) = call["function"]["name"].as_str() {
                entry.function.name = name.to_owned();
            }
            if let Some(arguments) = call["function"]["arguments"].as_str() {
                entry.function.arguments.push_str(arguments);
            }
        }
    }

    pub fn accept_anthropic(&mut self, event: &Value) {
        let Some(index) = event["index"].as_u64() else {
            return;
        };
        match event["type"].as_str() {
            Some("content_block_start") => {
                self.claude_blocks.insert(
                    index,
                    ClaudeBlock {
                        content: event["content_block"].clone(),
                        input_json: String::new(),
                    },
                );
            }
            Some("content_block_delta") => {
                let Some(block) = self.claude_blocks.get_mut(&index) else {
                    return;
                };
                let delta = &event["delta"];
                let field = match delta["type"].as_str() {
                    Some("input_json_delta") => {
                        if let Some(part) = delta["partial_json"].as_str() {
                            block.input_json.push_str(part);
                        }
                        return;
                    }
                    Some("text_delta") => "text",
                    Some("thinking_delta") => "thinking",
                    Some("signature_delta") => "signature",
                    _ => return,
                };
                if let Some(part) = delta[field].as_str() {
                    let value = block.content.as_object_mut().map(|object| {
                        object
                            .entry(field)
                            .or_insert_with(|| Value::String(String::new()))
                    });
                    if let Some(Value::String(text)) = value {
                        text.push_str(part);
                    }
                }
            }
            _ => {}
        }
    }

    pub fn finish(self, protocol: Protocol) -> Result<ToolRound, String> {
        let mut calls = Vec::new();
        let assistant = match protocol {
            Protocol::Openai => {
                let mut wire_calls = Vec::new();
                for call in self.openai_calls.into_values() {
                    let input = serde_json::from_str(&call.function.arguments).unwrap_or_default();
                    wire_calls.push(
                        json!({"id": call.id, "type": "function", "function": call.function}),
                    );
                    calls.push(ToolCall {
                        id: call.id,
                        name: call.function.name,
                        input,
                    });
                }
                let content = (!self.openai_text.is_empty()).then_some(self.openai_text);
                let mut assistant =
                    json!({"role": "assistant", "content": content, "tool_calls": wire_calls});
                if let Some(reasoning) = self.openai_reasoning {
                    assistant["reasoning_content"] = json!(reasoning);
                }
                assistant
            }
            Protocol::Anthropic => {
                let mut content = Vec::new();
                for mut block in self.claude_blocks.into_values() {
                    if block.content["type"] == "tool_use" {
                        let input: Value = if block.input_json.is_empty() {
                            block.content["input"].clone()
                        } else {
                            serde_json::from_str(&block.input_json).unwrap_or_default()
                        };
                        block.content["input"] = if input.is_object() {
                            input.clone()
                        } else {
                            json!({})
                        };
                        calls.push(ToolCall {
                            id: block.content["id"].as_str().unwrap_or_default().to_owned(),
                            name: block.content["name"]
                                .as_str()
                                .unwrap_or_default()
                                .to_owned(),
                            input,
                        });
                    }
                    content.push(block.content);
                }
                json!({"role": "assistant", "content": content})
            }
        };
        let mut ids = std::collections::HashSet::new();
        if calls.is_empty()
            || calls
                .iter()
                .any(|call| call.id.is_empty() || !ids.insert(&call.id))
        {
            return Err("模型返回了不完整的工具调用。".into());
        }
        Ok(ToolRound { assistant, calls })
    }
}

impl ToolCall {
    pub fn note_image(&self) -> Result<NoteImageInsertion, String> {
        let image = NoteImageInsertion::deserialize(&self.input)
            .map_err(|_| "笔记图片插入工具的参数无效。")?;
        let anchored = matches!(
            image.position,
            NoteImagePosition::AfterText | NoteImagePosition::BeforeText
        );
        if anchored
            && image
                .anchor
                .as_deref()
                .is_none_or(|text| text.trim().is_empty())
        {
            return Err("请提供图片插入位置对应的原文。".into());
        }
        if !anchored && image.anchor.is_some() {
            return Err("按原文定位时请使用 before_text 或 after_text。".into());
        }
        Ok(image)
    }

    pub fn note_edit(&self, has_selection: bool) -> Result<NoteEdit, String> {
        let edit = NoteEdit::deserialize(&self.input).map_err(|_| "笔记编辑工具的参数无效。")?;
        match &edit {
            NoteEdit::ReplaceSelection { .. } if !has_selection => {
                return Err("发送消息时没有选中要替换的内容。".into());
            }
            NoteEdit::ReplaceText { original, .. } if original.trim().is_empty() => {
                return Err("请输入要匹配的原文。".into());
            }
            NoteEdit::InsertRelative { anchor, .. } if anchor.trim().is_empty() => {
                return Err("请输入插入位置的原文。".into());
            }
            NoteEdit::Rename { title }
                if title.trim().is_empty()
                    || title.chars().count() > 80
                    || title.contains(['\r', '\n']) =>
            {
                return Err("请输入 80 字以内的单行标题。".into());
            }
            NoteEdit::RemoveImages {
                image_scope: ImageRemovalScope::Source,
                image_src,
            } if image_src.as_deref().is_none_or(|src| src.trim().is_empty()) => {
                return Err("请提供要删除的图片引用。".into());
            }
            NoteEdit::RemoveImages {
                image_scope: ImageRemovalScope::All,
                image_src: Some(_),
            } => {
                return Err("删除所有图片时无需指定单张图片的地址。".into());
            }
            NoteEdit::ReplaceDocument { markdown, .. }
            | NoteEdit::Append { markdown }
            | NoteEdit::ReplaceSelection { markdown }
            | NoteEdit::InsertRelative { markdown, .. }
                if markdown.trim().is_empty() =>
            {
                return Err("笔记编辑工具需要填写 Markdown 正文。".into());
            }
            _ => {}
        }
        Ok(edit)
    }

    pub async fn generate(&self, image_model: &ModelClient) -> Result<(String, String), String> {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct ImageInput<'a> {
            prompt: &'a str,
        }

        let input = ImageInput::deserialize(&self.input).map_err(|_| "图片生成工具的参数无效。")?;
        let prompt = input.prompt.trim();
        if prompt.is_empty() {
            return Err("图片生成工具需要填写提示词。".into());
        }
        let mut reply = image_model
            .request_image(json!({
                "prompt": prompt,
                "response_format": "b64_json",
            }))
            .await?;
        let Some(Value::String(data)) = reply
            .get_mut("data")
            .and_then(|data| data.get_mut(0))
            .and_then(|image| image.get_mut("b64_json"))
            .map(Value::take)
        else {
            return Err("文生图服务未返回图片。".into());
        };
        let data = data
            .strip_prefix("data:image/png;base64,")
            .map(str::to_owned)
            .unwrap_or(data);
        let bytes = STANDARD
            .decode(&data)
            .map_err(|_| "文生图服务返回的图片编码无效。")?;
        if !matches!(image::guess_format(&bytes), Ok(image::ImageFormat::Png)) {
            return Err("文生图服务未返回 PNG 图片。".into());
        }
        Ok((data, prompt.chars().take(160).collect()))
    }

    pub fn result(&self, protocol: Protocol, outcome: Result<&str, &str>) -> Value {
        let is_error = outcome.is_err();
        let content = outcome.unwrap_or_else(|error| error);
        match protocol {
            Protocol::Openai => {
                let content = if is_error {
                    format!("操作失败。{content}")
                } else {
                    content.to_owned()
                };
                json!({"role": "tool", "tool_call_id": self.id, "content": content})
            }
            Protocol::Anthropic => {
                json!({"type": "tool_result", "tool_use_id": self.id, "content": content, "is_error": is_error})
            }
        }
    }
}

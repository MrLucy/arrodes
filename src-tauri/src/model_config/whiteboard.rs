use std::time::Duration;

use serde_json::json;
use tauri::{Manager, WebviewWindow};

use super::{ModelClient, ModelKind, UsageScene, app_data_dir, with_store};

const SYSTEM_PROMPT: &str = "把用户的描述转成一份可编辑的 Mermaid 图表。\
只输出一份 Mermaid 源码。支持 flowchart、sequenceDiagram、classDiagram 三种类型。\
流程图和架构图使用 flowchart，表达交互过程用 sequenceDiagram，\
类和关系用 classDiagram。保留用户的语言、分支条件和关系，标签简短，ID 使用简单英文。\
流程图的节点文字用双引号包围，连线方向应符合描述。\
不要使用前置配置、初始化指令、点击回调、HTML、外部链接或图片。";

#[tauri::command]
pub async fn generate_whiteboard_diagram(
    window: WebviewWindow,
    prompt: String,
) -> Result<String, String> {
    if window.label() != "main" {
        return Err("请在主窗口使用白板 AI 绘图。".into());
    }
    let prompt = prompt.trim();
    if prompt.is_empty() || prompt.chars().count() > 2_000 {
        return Err("请输入 1 至 2000 字的图表描述。".into());
    }

    let app = window.app_handle();
    let config = with_store(app, |store, _| {
        store
            .models
            .iter()
            .find(|entry| entry.config.kind == ModelKind::Chat)
            .map(|entry| entry.config.clone())
            .ok_or_else(|| "请先在「模型配置」中添加对话模型。".into())
    })?;
    let endpoint = config.endpoint()?;
    let model = ModelClient::new(
        config,
        endpoint,
        Duration::from_secs(120),
        app_data_dir(app)?,
        UsageScene::Whiteboard,
    )?;
    let reply = model
        .complete_with_system(json!(prompt), 4_096, Some(SYSTEM_PROMPT))
        .await?;
    let text = model.text_reply(&reply, "图表内容")?;
    mermaid_definition(&text).map(str::to_owned)
}

fn mermaid_definition(text: &str) -> Result<&str, String> {
    let text = text.trim();
    let definition = text
        .strip_prefix("```")
        .and_then(|block| block.split_once('\n'))
        .and_then(|(_, block)| block.trim_end().strip_suffix("```"))
        .map(str::trim)
        .unwrap_or(text);
    let kind = definition.split_whitespace().next().unwrap_or_default();
    if !matches!(
        kind,
        "flowchart" | "graph" | "sequenceDiagram" | "classDiagram"
    ) || definition.contains("```")
        || definition.contains("%%{")
    {
        return Err("模型未返回可编辑的流程图、时序图或类图，请调整描述后重试。".into());
    }
    Ok(definition)
}

#[cfg(test)]
mod tests {
    use super::mermaid_definition;

    #[test]
    fn accepts_raw_and_fenced_diagrams() {
        let sequence = "sequenceDiagram\n  A->>B: 请求";
        assert_eq!(mermaid_definition(sequence).unwrap(), sequence);
        let flowchart = "flowchart LR\n  A[订单] --> B[退款]";
        let fenced = format!("```mermaid\r\n{flowchart}\r\n```\n");
        assert_eq!(mermaid_definition(&fenced).unwrap(), flowchart);
    }

    #[test]
    fn rejects_unsupported_types_and_embedded_configuration() {
        for output in [
            "pie\n  \"A\": 15",
            "---\nconfig:\n  theme: dark\n---\nflowchart TD\n A --> B",
            "flowchart TD\n  %%{init: {}}%%\n  A --> B",
            "```mermaid\nclassDiagram\n  A -- B",
        ] {
            assert!(mermaid_definition(output).is_err());
        }
    }
}

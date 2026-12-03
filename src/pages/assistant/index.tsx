import { invoke, isTauri } from "@tauri-apps/api/core";
import { Files, Images, Mic, NotebookPen } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";

import { AIChat } from "@/components/ai-chat";
import { type PromptSuggestion } from "@/components/tuffui/prompt-suggestions";
import { Button, buttonVariants } from "@/components/ui/button";
import type { ModelSummary } from "@/pages/settings/models/model-config";

import { agentStatusLabel } from "./agent-status-label";
import { AssistantReply } from "./assistant-reply";
import { useWorkspaceChat } from "./use-workspace-chat";

const starters: PromptSuggestion[] = [
  {
    id: "notes",
    title: "回顾笔记",
    hint: "提炼重点和待办",
    icon: NotebookPen,
    prompt: "查看最近更新的几篇笔记，整理主要内容和明确记录的待办。",
  },
  {
    id: "recordings",
    title: "总结录音",
    hint: "提取转写要点",
    icon: Mic,
    prompt: "找出最近一条已完成转写的录音，概括主要内容和提到的后续事项。",
  },
  {
    id: "gallery",
    title: "查找照片",
    hint: "按日期或标签",
    icon: Images,
    prompt: "查看画廊最近的照片，按已有日期和标签简单整理。",
  },
];

function titleOf(question?: string) {
  return (
    question?.trim().split(/\r?\n/, 1)[0].replace(/\s+/g, " ").slice(0, 80) ||
    "AI 助手"
  );
}

export function AssistantPage({ visible }: { visible: boolean }) {
  const desktop = isTauri();
  const chat = useWorkspaceChat(desktop);
  const [model, setModel] = useState<ModelSummary | null>();
  const [modelError, setModelError] = useState("");

  useEffect(() => {
    if (!desktop || !visible) return;
    let ignored = false;
    void invoke<ModelSummary[]>("list_model_configs").then(
      (models) => {
        if (ignored) return;
        setModel(models.find(({ kind }) => kind === "chat") ?? null);
        setModelError("");
      },
      (error: unknown) => {
        if (ignored) return;
        setModel(null);
        setModelError(typeof error === "string" ? error : "无法读取模型配置。");
      },
    );
    return () => {
      ignored = true;
    };
  }, [desktop, visible]);

  const messages = chat.conversation.turns.flatMap((turn) => [
    {
      id: turn.id + "-user",
      role: "user" as const,
      content: turn.question,
      at: turn.at,
    },
    {
      id: turn.id,
      role: "assistant" as const,
      author: turn.model,
      at: turn.at,
      streaming: turn.status === "working",
      content: <AssistantReply turn={turn} />,
    },
  ]);

  const latest = chat.conversation.turns.at(-1);

  return (
    <AIChat
      data={{
        activeId: chat.activeId,
        title: titleOf(chat.conversation.turns[0]?.question),
        messages,
        starters,
      }}
      history={{
        conversations: chat.summaries.map(
          ({ id, firstQuestion, updatedAt }) => ({
            id,
            title: titleOf(firstQuestion),
            updatedAt,
          }),
        ),
        loading: chat.historyLoading,
        error: chat.openError || chat.historyError,
        openingId: chat.openingId,
      }}
      headerAction={
        <Link
          to="/uploads"
          className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
          aria-label="文件暂存"
          title="文件暂存"
        >
          <Files aria-hidden="true" />
        </Link>
      }
      context={
        chat.saveError ? (
          <div className="flex items-center gap-2">
            <span role="alert" className="text-destructive">
              对话保存失败
            </span>
            <Button variant="ghost" size="xs" onClick={chat.retrySave}>
              重试保存
            </Button>
          </div>
        ) : !desktop ? (
          "请在 Arrodes 桌面应用中使用 AI 助手"
        ) : modelError ? (
          <span role="alert">{modelError}</span>
        ) : model === undefined ? (
          "正在读取模型配置"
        ) : model === null ? (
          <Link
            to="/settings/models"
            className="text-foreground underline underline-offset-2"
          >
            配置对话模型后开始对话
          </Link>
        ) : (
          <>
            <span className="block truncate" title={model.modelName}>
              {model.modelName}
            </span>
            <span role="status" className="sr-only">
              {latest?.status === "working" ? agentStatusLabel(latest) : ""}
            </span>
          </>
        )
      }
      working={chat.working}
      canSend={desktop && Boolean(model)}
      onSend={(text) => (model ? chat.send(text, model) : false)}
      onStop={chat.stop}
      onNewChat={chat.newChat}
      onOpenHistory={chat.loadHistory}
      onSelectConversation={chat.select}
    />
  );
}

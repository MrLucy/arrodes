import { invoke, isTauri } from "@tauri-apps/api/core";
import { type Editor, useEditorState } from "@tiptap/react";
import { RotateCcw, Sparkles } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Link } from "react-router";

import { cn } from "@/lib/utils";
import type { ModelSummary } from "@/pages/settings/models/model-config";

import { NoteAiComposer } from "./ai-composer";
import { NoteAiImageCard } from "./ai-image-card";
import { NoteAiReasoning } from "./ai-reasoning";
import type { NoteDraft } from "./note";
import {
  captureNoteContext,
  type NoteAiMode,
  selectedNoteText,
} from "./note-ai-edit";
import { useNoteChat } from "./use-note-chat";

const modes: Record<NoteAiMode, string> = {
  chat: "对话",
  polish: "润色整篇",
  append: "续写笔记",
  selection: "改写选区",
};
const suggestions = [
  { mode: "chat", text: "总结这篇笔记" },
  { mode: "polish", text: "润色整篇，表达更清晰" },
  { mode: "append", text: "按这篇笔记的风格续写" },
  { mode: "selection", text: "改写选区，表达更流畅" },
] as const;

export function NoteAiPanel({
  editor,
  note,
  loadingNote,
  onSaveEdit,
}: {
  editor: Editor | null;
  note: NoteDraft | null;
  loadingNote: boolean;
  onSaveEdit: (id: number, content: string, title?: string) => Promise<void>;
}) {
  const desktop = isTauri();
  const [mode, setMode] = useState<NoteAiMode>("chat");
  const selection = useEditorState({
    editor,
    selector: ({ editor: instance }) =>
      instance ? selectedNoteText(instance) : "",
  });
  const [draft, setDraft] = useState("");
  const [models, setModels] = useState<ModelSummary[] | null>(null);
  const modelId = models?.[0]?.id ?? null;
  const [modelError, setModelError] = useState("");
  const { turns, sending, send, stop } = useNoteChat(
    modelId,
    editor,
    note?.id,
    onSaveEdit,
  );
  const empty = turns.length === 0;
  const input = useRef<HTMLTextAreaElement>(null);
  const history = useRef<HTMLDivElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const follow = useRef(true);

  useEffect(() => {
    if (!desktop) return;
    let disposed = false;
    void invoke<ModelSummary[]>("list_model_configs").then(
      (items) => {
        if (disposed) return;
        setModels(items.filter((model) => model.kind !== "imageGeneration"));
      },
      (reason: unknown) => {
        if (disposed) return;
        setModelError(
          typeof reason === "string" ? reason : "无法读取模型配置。",
        );
      },
    );
    return () => {
      disposed = true;
    };
  }, [desktop]);

  const scrollToLatest = useCallback(() => {
    if ((sending || follow.current) && history.current) {
      history.current.scrollTop = history.current.scrollHeight;
    }
  }, [sending]);

  useLayoutEffect(() => {
    if (!empty) scrollToLatest();
  }, [empty, scrollToLatest, turns]);

  useEffect(() => {
    const viewport = history.current;
    const messages = thread.current;
    if (!viewport || !messages) return;
    const observer = new ResizeObserver(scrollToLatest);
    observer.observe(viewport);
    observer.observe(messages);
    return () => observer.disconnect();
  }, [scrollToLatest]);

  const modelHint = !desktop
    ? "请在桌面应用中使用已配置的模型。"
    : modelError
      ? modelError
      : models === null
        ? "正在读取已配置的模型…"
        : models.length === 0
          ? "添加模型后即可开始对话。"
          : "";

  return (
    <div className="notes-ai">
      <div
        className="notes-panel-body notes-ai-history"
        data-empty={empty}
        onScroll={(event) => {
          if (sending) {
            scrollToLatest();
            return;
          }
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          follow.current = scrollHeight - scrollTop - clientHeight < 32;
        }}
        ref={history}
      >
        {modelHint && (
          <div className="notes-ai-intro">
            <p role={modelError ? "alert" : undefined}>{modelHint}</p>
            {models?.length === 0 && (
              <Link to="/settings/models">打开模型配置</Link>
            )}
          </div>
        )}

        {empty && (
          <div className="notes-ai-intro">
            <p>
              {note
                ? "基于当前笔记提问，或让 AI 帮你总结、续写与整理结构。"
                : "输入问题，开始对话。"}
            </p>
          </div>
        )}

        {empty && note && (
          <ul
            aria-label="快捷提问"
            className="notes-ai-suggestions"
            role="list"
          >
            {suggestions.map((item) => (
              <li key={item.mode}>
                <button
                  className="notes-ai-chip"
                  disabled={item.mode === "selection" && !selection}
                  onClick={() => {
                    setMode(item.mode);
                    setDraft(item.text);
                    input.current?.focus();
                  }}
                  title={
                    item.mode === "selection" && !selection
                      ? "请先在正文中选中文字"
                      : undefined
                  }
                  type="button"
                >
                  <Sparkles
                    aria-hidden="true"
                    className="size-3 stroke-[1.5]"
                  />
                  {item.mode === "chat" ? item.text : modes[item.mode]}
                </button>
              </li>
            ))}
          </ul>
        )}

        <div
          aria-label="对话消息"
          className="notes-ai-thread"
          ref={thread}
          role="log"
          aria-live="off"
        >
          {turns.map((turn, index) => {
            const text = turn.answer;
            const lastImage = turn.images.at(-1);
            const imageShowsTurnStatus =
              lastImage?.status === "stopped" ||
              (lastImage?.status === "failed" &&
                lastImage.error === turn.error);
            return (
              <div className="notes-ai-turn" key={turn.id}>
                <div className="notes-ai-bubble" data-role="user">
                  <p className="notes-ai-message-text">{turn.user}</p>
                </div>

                <div aria-label="AI 回复" className="notes-ai-reply">
                  {!turn.editingDocument &&
                    turn.reasoning &&
                    turn.startedAt !== null && (
                      <NoteAiReasoning
                        endedAt={turn.reasoningEndedAt}
                        startedAt={turn.startedAt}
                        text={turn.reasoning}
                      />
                    )}
                  {text && (
                    <p
                      className="notes-ai-message-text"
                      data-streaming={turn.status === "working"}
                    >
                      {text}
                    </p>
                  )}
                  {turn.images.map((image, imageIndex) => (
                    <NoteAiImageCard image={image} key={imageIndex} />
                  ))}
                  {turn.edits.map(({ callId, error, imagePath }) => (
                    <p
                      className={cn(
                        "notes-ai-message-status",
                        error && "text-destructive",
                      )}
                      key={callId}
                      role={error ? "alert" : "status"}
                    >
                      {error ??
                        (imagePath
                          ? "图片已插入，笔记已保存。"
                          : "笔记已修改并保存。")}
                    </p>
                  ))}
                  {turn.status === "working" &&
                    (turn.editingDocument || !turn.reasoning) &&
                    !text &&
                    !turn.images.length &&
                    !turn.edits.length && (
                      <p className="notes-ai-message-status" role="status">
                        {turn.editingDocument
                          ? "正在修改笔记…"
                          : "正在等待模型响应…"}
                      </p>
                    )}
                  {(turn.status === "stopped" || turn.status === "failed") && (
                    <div className="notes-ai-turn-status">
                      {!imageShowsTurnStatus &&
                        !turn.edits.some(
                          (edit) => edit.error === turn.error,
                        ) && (
                          <p
                            className="notes-ai-message-status"
                            role={turn.error ? "alert" : "status"}
                          >
                            {turn.error ?? "已停止生成"}
                          </p>
                        )}
                      {index === turns.length - 1 &&
                        !turn.edits.some((edit) => edit.error === null) && (
                          <button
                            className="notes-ai-chip"
                            disabled={
                              modelId === null || sending || loadingNote
                            }
                            onClick={() => {
                              follow.current = true;
                              send(turn.user, turn.context, turn.id);
                            }}
                            type="button"
                          >
                            <RotateCcw aria-hidden="true" size={12} /> 重试
                          </button>
                        )}
                    </div>
                  )}
                  {turn.status === "complete" && (
                    <span className="sr-only" role="status">
                      回复已生成
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <NoteAiComposer
        draft={draft}
        inputRef={input}
        onDraftChange={setDraft}
        onStop={stop}
        onSubmit={(message) => {
          const context = captureNoteContext(note, editor, mode);
          if (!context) return false;
          follow.current = true;
          if (!send(message, context)) return false;
          setMode("chat");
          return true;
        }}
        sending={sending}
        sendDisabled={
          modelId === null ||
          loadingNote ||
          (mode !== "chat" && !editor) ||
          (mode === "selection" && !selection)
        }
      />
    </div>
  );
}

import { Channel, invoke } from "@tauri-apps/api/core";
import type { Editor } from "@tiptap/react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";

import {
  activeNoteToolTarget,
  applyNoteToolEdit,
  applyNoteToolImage,
  checkNoteImageTarget,
  type NoteChatContext,
  type NoteToolEdit,
  type NoteToolImage,
} from "./note-ai-edit";

type GeneratedImage = { imageId: string; description: string; data: string };

type ChatEvent =
  | { type: "started" }
  | { type: "reasoning" | "answer"; text: string }
  | { type: "generatingImage" }
  | ({ type: "image" } & GeneratedImage)
  | { type: "imageFailed"; error: string }
  | { type: "editingNote" }
  | { type: "editNote"; callId: string; edit: NoteToolEdit }
  | { type: "insertNoteImage"; callId: string; image: NoteToolImage }
  | { type: "finished"; error: string | null };

export type NoteChatImage =
  | { status: "generating" }
  | ({ status: "ready" } & GeneratedImage)
  | { status: "failed"; error: string }
  | { status: "stopped" };

export type ChatTurn = {
  id: string;
  user: string;
  context: NoteChatContext;
  reasoning: string;
  answer: string;
  editingDocument: boolean;
  images: NoteChatImage[];
  edits: { callId: string; error: string | null; imagePath?: string }[];
  status: "working" | "complete" | "stopped" | "failed";
  startedAt: number | null;
  reasoningEndedAt: number | null;
  error?: string;
};

function settleImage(
  images: NoteChatImage[],
  result: Exclude<NoteChatImage, { status: "generating" }>,
) {
  return images.at(-1)?.status === "generating"
    ? [...images.slice(0, -1), result]
    : [...images, result];
}

function stopRequest(id: string) {
  void invoke("stop_note_chat", { id }).catch(() => {});
}

export function useNoteChat(
  modelId: number | null,
  editor: Editor | null,
  noteId: number | undefined,
  saveEdit: (id: number, content: string, title?: string) => Promise<void>,
) {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const active = useRef<string | null>(null);
  const savedImages = useRef(new Map<string, Promise<string>>());

  const cancel = useCallback(() => {
    const id = active.current;
    active.current = null;
    if (id) stopRequest(id);
    return id;
  }, []);

  useLayoutEffect(
    () => () => {
      cancel();
    },
    [cancel],
  );

  function update(id: string, change: (turn: ChatTurn) => ChatTurn) {
    setTurns((current) =>
      current.map((turn) => (turn.id === id ? change(turn) : turn)),
    );
  }

  function stop() {
    const id = cancel();
    if (id) {
      const now = performance.now();
      update(id, (turn) => ({
        ...turn,
        status: "stopped",
        images:
          turn.images.at(-1)?.status === "generating"
            ? settleImage(turn.images, { status: "stopped" })
            : turn.images,
        reasoningEndedAt: turn.reasoningEndedAt ?? now,
      }));
    }
  }

  function send(user: string, context: NoteChatContext, retryId?: string) {
    if (active.current || modelId === null) return false;
    const id = crypto.randomUUID();
    const turn: ChatTurn = {
      id,
      user,
      context,
      reasoning: "",
      answer: "",
      editingDocument: context.edit !== undefined,
      images: [],
      edits: [],
      status: "working",
      startedAt: null,
      reasoningEndedAt: null,
    };
    active.current = id;
    setTurns((current) => [
      ...current.filter((item) => item.id !== retryId),
      turn,
    ]);
    void run();
    return true;

    function finish(error?: string) {
      active.current = null;
      const now = performance.now();
      update(id, (current) => ({
        ...current,
        status: error ? "failed" : "complete",
        images:
          current.images.at(-1)?.status === "generating"
            ? settleImage(current.images, {
                status: "failed",
                error: error ?? "模型结束了回复，未返回图片。",
              })
            : current.images,
        reasoningEndedAt: current.reasoningEndedAt ?? now,
        error,
      }));
    }

    async function run() {
      try {
        let editTarget = context.toolTarget;
        let documentToolUsed = false;
        const images = new Map<string, GeneratedImage>();
        for (const item of turns) {
          for (const image of item.images) {
            if (image.status === "ready") images.set(image.imageId, image);
          }
        }
        const previous = turns.filter((item) => item.status === "complete");
        const messages = previous.flatMap((item) => [
          { role: "user", text: item.user, attachments: [] },
          {
            role: "assistant",
            text:
              item.answer ||
              (item.edits.some((edit) => edit.error === null)
                ? "已修改当前笔记。"
                : item.images.some((image) => image.status === "ready")
                  ? "图片已生成。"
                  : ""),
            reasoning: item.reasoning,
          },
        ]);
        messages.push({ role: "user", text: user, attachments: [] });
        const progress = new Channel<ChatEvent>((event) => {
          if (active.current !== id) {
            if (event.type === "started") stopRequest(id);
            return;
          }
          if (event.type === "finished") {
            finish(event.error ?? undefined);
            return;
          }
          const now = performance.now();
          if (
            event.type === "editingNote" ||
            event.type === "editNote" ||
            event.type === "insertNoteImage"
          ) {
            documentToolUsed = true;
            update(id, (current) => ({
              ...current,
              answer: "",
              editingDocument: true,
            }));
            if (event.type !== "editingNote") void runEditorTool(event, now);
            return;
          }
          if (event.type === "answer" && (documentToolUsed || context.edit))
            return;
          if (event.type === "image") images.set(event.imageId, event);
          update(id, (current) => {
            switch (event.type) {
              case "started":
                return { ...current, startedAt: now };
              case "reasoning":
                return {
                  ...current,
                  reasoning: current.reasoning + event.text,
                };
              case "answer":
                return {
                  ...current,
                  answer: current.answer + event.text,
                  reasoningEndedAt: current.reasoningEndedAt ?? now,
                };
              case "generatingImage":
                return {
                  ...current,
                  images: [...current.images, { status: "generating" }],
                  reasoningEndedAt: current.reasoningEndedAt ?? now,
                };
              case "image":
                return {
                  ...current,
                  images: settleImage(current.images, {
                    status: "ready",
                    imageId: event.imageId,
                    description: event.description,
                    data: event.data,
                  }),
                };
              case "imageFailed":
                return {
                  ...current,
                  images: settleImage(current.images, {
                    status: "failed",
                    error: event.error,
                  }),
                };
            }
          });
        });
        await invoke("stream_note_chat", {
          request: {
            id,
            modelId,
            note: context.note,
            edit: context.edit,
            canEditNote: context.toolTarget !== undefined,
            imageReferences: Array.from(
              images.values(),
              ({ imageId, description }) => ({ imageId, description }),
            ),
            messages,
          },
          progress,
        });

        async function runEditorTool(
          event: Extract<ChatEvent, { type: "editNote" | "insertNoteImage" }>,
          now: number,
        ) {
          let error: string | null = null;
          let imagePath: string | undefined;
          let title: string | undefined;
          let applyingSave = false;
          try {
            if (noteId === undefined || !editor)
              throw new Error("当前笔记未打开或无法编辑。");
            if (event.type === "editNote") {
              if (event.edit.operation === "rename") {
                activeNoteToolTarget(editor, editTarget);
                title = event.edit.title.trim();
              } else {
                editTarget = applyNoteToolEdit(
                  editor,
                  editTarget,
                  event.edit,
                  context.edit === "polish",
                );
              }
            } else {
              const image = images.get(event.image.image_id);
              if (!image || !context.note)
                throw new Error("当前对话中找不到要插入的图片。");
              checkNoteImageTarget(editor, editTarget, event.image);
              let saving = savedImages.current.get(image.imageId);
              if (!saving) {
                saving = invoke<string>("save_note_image", {
                  noteId,
                  title: context.note.title,
                  data: image.data,
                });
                savedImages.current.set(image.imageId, saving);
              }
              const path = await saving.catch((cause: unknown) => {
                savedImages.current.delete(image.imageId);
                throw cause;
              });
              if (active.current !== id) return;
              editTarget = applyNoteToolImage(
                editor,
                editTarget,
                path,
                event.image,
              );
              imagePath = path;
            }
            applyingSave = true;
            await saveEdit(noteId, editor.getMarkdown(), title);
          } catch (cause) {
            error =
              typeof cause === "string"
                ? cause
                : cause instanceof Error
                  ? cause.message
                  : "无法修改当前笔记。";
            if (applyingSave) error = `笔记修改后保存失败。${error}`;
          }
          if (active.current !== id) return;
          update(id, (current) => ({
            ...current,
            edits: [
              ...current.edits,
              { callId: event.callId, error, imagePath },
            ],
            reasoningEndedAt: current.reasoningEndedAt ?? now,
          }));
          try {
            await invoke("complete_note_chat_edit", {
              id,
              callId: event.callId,
              error,
              imagePath,
            });
          } catch {
            if (active.current !== id) return;
            stopRequest(id);
            finish("无法向模型回传笔记编辑结果。");
          }
        }
      } catch (reason) {
        if (active.current !== id) return;
        finish(
          typeof reason === "string"
            ? reason
            : reason instanceof Error
              ? reason.message
              : "无法生成回复，请重试。",
        );
      }
    }
  }

  return { turns, sending: turns.at(-1)?.status === "working", send, stop };
}

import { Channel, invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";

import { useWorkspaceHistory } from "./use-workspace-history";

type ToolTrace = {
  type: "tool";
  id: string;
  name: string;
  pending: boolean;
  sources: { title: string }[];
  error?: string | null;
};

type Activity = ToolTrace | { type: "reasoning"; text: string };

type ChatEvent =
  | { type: "started" }
  | { type: "answer" | "reasoning"; text: string }
  | { type: "workspaceToolStarted"; callId: string; name: string }
  | {
      type: "workspaceToolFinished";
      callId: string;
      sources: ToolTrace["sources"];
      error: string | null;
    }
  | { type: "finished"; error: string | null };

export type WorkspaceTurn = {
  id: string;
  question: string;
  answer: string;
  activities: Activity[];
  status: "working" | "complete" | "stopped" | "error";
  phase: "waiting" | "thinking" | "answering";
  thinkingEndedAt?: number;
  model: string;
  at: string;
  error?: string;
};

type Conversation = { id: string; turns: WorkspaceTurn[] };

type ActiveTurn = {
  turn: WorkspaceTurn;
  revision: number;
  saveTimer?: number;
  checkpoint: () => Promise<boolean>;
};

const SAVE_INTERVAL = 750;

function stopRequest(id: string) {
  void invoke("stop_note_chat", { id }).catch((error: unknown) => {
    console.error("无法停止模型请求。", error);
  });
}

function requestHistory(turns: WorkspaceTurn[], question: string) {
  type RequestMessage =
    | { role: "user"; text: string; attachments: [] }
    | { role: "assistant"; text: string; reasoning?: string };

  const messages: RequestMessage[] = [
    { role: "user", text: question, attachments: [] },
  ];
  let remaining = 48_000 - question.length;
  for (const turn of turns.slice(-12).reverse()) {
    const reply = turn.status === "complete" && turn.answer.trim();
    const reasoning = reply
      ? turn.activities
          .map((activity) =>
            activity.type === "reasoning" ? activity.text : "",
          )
          .join("")
      : "";
    const length =
      turn.question.length +
      (reply ? turn.answer.length + reasoning.length : 0);
    if (length > remaining) break;
    remaining -= length;
    if (reply) {
      messages.unshift({
        role: "assistant",
        text: turn.answer,
        reasoning: reasoning || undefined,
      });
    }
    messages.unshift({ role: "user", text: turn.question, attachments: [] });
  }
  return messages;
}

export function useWorkspaceChat(desktop: boolean) {
  const [initialId] = useState(() =>
    desktop ? crypto.randomUUID() : "preview",
  );
  const [conversations, setConversations] = useState<Conversation[]>([
    { id: initialId, turns: [] },
  ]);
  const [activeId, setActiveId] = useState<string>(initialId);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [openError, setOpenError] = useState("");
  const selection = useRef<string | null>(null);
  const active = useRef(new Map<string, ActiveTurn>());
  const history = useWorkspaceHistory(desktop);
  const conversation = conversations.find(({ id }) => id === activeId)!;
  const turn = conversation.turns.at(-1);
  const working = turn?.status === "working";

  useEffect(() => {
    const requests = active.current;
    return () => {
      for (const run of requests.values()) {
        if (run.saveTimer !== undefined) void run.checkpoint();
        stopRequest(run.turn.id);
      }
      requests.clear();
    };
  }, []);

  function update(chatId: string, updated: WorkspaceTurn) {
    setConversations((current) =>
      current.map((item) =>
        item.id === chatId
          ? {
              ...item,
              turns: item.turns.map((turn) =>
                turn.id === updated.id ? updated : turn,
              ),
            }
          : item,
      ),
    );
  }

  async function select(id: string) {
    if (selection.current) return false;
    setOpenError("");
    if (conversations.some((item) => item.id === id)) {
      setActiveId(id);
      return true;
    }
    selection.current = id;
    setOpeningId(id);
    try {
      const turns = await history.read(id);
      if (selection.current !== id) return false;
      if (turns.length === 0) throw new Error("找不到这条对话。");
      setConversations((current) => [...current, { id, turns }]);
      setActiveId(id);
      return true;
    } catch (error) {
      if (selection.current === id) {
        setOpenError(
          typeof error === "string"
            ? error
            : error instanceof Error
              ? error.message
              : "无法打开对话。",
        );
      }
      return false;
    } finally {
      if (selection.current === id) {
        selection.current = null;
        setOpeningId(null);
      }
    }
  }

  function loadHistory() {
    setOpenError("");
    void history.list();
  }

  function newChat() {
    selection.current = null;
    setOpeningId(null);
    setOpenError("");
    if (conversation.turns.length === 0) return;
    const empty = conversations.find(({ turns }) => turns.length === 0);
    if (empty) {
      setActiveId(empty.id);
      return;
    }
    const id = crypto.randomUUID();
    setConversations((current) => [{ id, turns: [] }, ...current]);
    setActiveId(id);
  }

  function stop() {
    const run = active.current.get(activeId);
    if (!run) return;
    active.current.delete(activeId);
    run.turn = {
      ...run.turn,
      status: "stopped",
      thinkingEndedAt: run.turn.thinkingEndedAt ?? Date.now(),
    };
    update(activeId, run.turn);
    void run.checkpoint();
    stopRequest(run.turn.id);
  }

  function send(question: string, model: { id: number; modelName: string }) {
    if (!desktop || !question.trim() || active.current.has(activeId))
      return false;
    const chatId = activeId;
    const id = crypto.randomUUID();
    const at = new Date().toISOString();
    const next: WorkspaceTurn = {
      id,
      question,
      answer: "",
      activities: [],
      status: "working",
      phase: "waiting",
      model: model.modelName,
      at,
    };
    const run: ActiveTurn = {
      turn: next,
      revision: 0,
      checkpoint() {
        window.clearTimeout(run.saveTimer);
        run.saveTimer = undefined;
        return history.save({
          conversationId: chatId,
          turn: run.turn,
          revision: ++run.revision,
          savedAt: Date.now(),
        });
      },
    };
    active.current.set(chatId, run);
    setConversations((current) =>
      current.map((item) =>
        item.id === chatId ? { ...item, turns: [...item.turns, next] } : item,
      ),
    );

    function finish(error?: string | null) {
      if (active.current.get(chatId) !== run) return;
      active.current.delete(chatId);
      run.turn = {
        ...run.turn,
        status: error ? "error" : "complete",
        thinkingEndedAt: run.turn.thinkingEndedAt ?? Date.now(),
        error: error || undefined,
      };
      update(chatId, run.turn);
      void run.checkpoint();
    }

    function onProgress(event: ChatEvent) {
      if (active.current.get(chatId) !== run) {
        if (event.type === "started") stopRequest(id);
        return;
      }
      if (event.type === "finished") {
        finish(event.error);
        return;
      }
      if (event.type === "started") return;
      const receivedAt = Date.now();
      const applyEvent = (turn: WorkspaceTurn): WorkspaceTurn => {
        switch (event.type) {
          case "answer":
            return {
              ...turn,
              phase: "answering",
              thinkingEndedAt: turn.thinkingEndedAt ?? receivedAt,
              answer: turn.answer + event.text,
            };
          case "reasoning": {
            const previous = turn.activities.at(-1);
            const append =
              turn.phase === "thinking" && previous?.type === "reasoning";
            const text = append ? previous.text + event.text : event.text;
            const activities = append
              ? turn.activities.slice(0, -1)
              : turn.activities;
            return {
              ...turn,
              phase: "thinking",
              thinkingEndedAt: undefined,
              activities: [...activities, { type: "reasoning", text }],
            };
          }
          case "workspaceToolStarted":
            return {
              ...turn,
              phase: "waiting",
              thinkingEndedAt: undefined,
              activities: [
                ...turn.activities,
                {
                  type: "tool",
                  id: event.callId,
                  name: event.name,
                  pending: true,
                  sources: [],
                },
              ],
            };
          case "workspaceToolFinished":
            return {
              ...turn,
              activities: turn.activities.map((activity) =>
                activity.type === "tool" && activity.id === event.callId
                  ? {
                      ...activity,
                      pending: false,
                      sources: event.sources,
                      error: event.error,
                    }
                  : activity,
              ),
            };
        }
      };
      run.turn = applyEvent(run.turn);
      update(chatId, run.turn);
      if (run.saveTimer === undefined) {
        run.saveTimer = window.setTimeout(
          () => void run.checkpoint(),
          SAVE_INTERVAL,
        );
      }
    }

    void run
      .checkpoint()
      .then(async (saved) => {
        if (active.current.get(chatId) !== run) return;
        if (!saved) {
          finish("无法保存对话，消息未发送。");
          return;
        }
        await invoke("stream_workspace_chat", {
          request: {
            id,
            modelId: model.id,
            messages: requestHistory(conversation.turns, question),
          },
          progress: new Channel<ChatEvent>(onProgress),
        });
      })
      .catch((error: unknown) =>
        finish(typeof error === "string" ? error : "模型请求失败，请重试。"),
      );

    return true;
  }

  const summaries = new Map(history.summaries.map((item) => [item.id, item]));
  for (const item of conversations) {
    if (!item.turns.length) continue;
    summaries.set(item.id, {
      id: item.id,
      firstQuestion: item.turns[0].question,
      updatedAt: item.turns[item.turns.length - 1].at,
    });
  }

  return {
    activeId,
    summaries: [...summaries.values()].sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    ),
    historyLoading: history.loading,
    historyError: history.error,
    openingId,
    openError,
    loadHistory,
    saveError: history.saveError,
    retrySave: history.retrySave,
    conversation,
    working,
    newChat,
    select,
    send,
    stop,
  };
}

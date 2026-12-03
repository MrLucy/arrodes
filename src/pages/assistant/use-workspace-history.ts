import { invoke } from "@tauri-apps/api/core";
import { useRef, useState } from "react";

import type { WorkspaceTurn } from "./use-workspace-chat";

export type ConversationSummary = {
  id: string;
  firstQuestion: string;
  updatedAt: string;
};

type TurnSnapshot = {
  conversationId: string;
  turn: WorkspaceTurn;
  revision: number;
  savedAt: number;
};

type HistoryState = {
  summaries: ConversationSummary[];
  loading: boolean;
  error: string;
};

function errorMessage(error: unknown, fallback: string) {
  return typeof error === "string" ? error : fallback;
}

export function useWorkspaceHistory(desktop: boolean) {
  const [history, setHistory] = useState<HistoryState>({
    summaries: [],
    loading: false,
    error: "",
  });
  const [saveError, setSaveError] = useState(false);
  const listing = useRef(false);
  const unsaved = useRef(new Map<string, TurnSnapshot>());
  const failed = useRef(new Set<string>());

  async function list() {
    if (!desktop || listing.current) return;
    listing.current = true;
    setHistory((current) => ({ ...current, loading: true, error: "" }));
    try {
      const summaries = await invoke<ConversationSummary[]>(
        "list_workspace_conversations",
      );
      setHistory({ summaries, loading: false, error: "" });
    } catch (error) {
      setHistory((current) => ({
        ...current,
        loading: false,
        error: errorMessage(error, "无法读取历史对话。"),
      }));
    } finally {
      listing.current = false;
    }
  }

  async function read(conversationId: string) {
    const stored = await invoke<{ turn: WorkspaceTurn; savedAt: number }[]>(
      "get_workspace_conversation",
      { conversationId },
    );
    return stored.map(({ turn, savedAt }): WorkspaceTurn => {
      if (turn.status !== "working") return turn;
      return {
        ...turn,
        status: "stopped",
        thinkingEndedAt: turn.thinkingEndedAt ?? savedAt,
      };
    });
  }

  async function save(snapshot: TurnSnapshot) {
    const id = snapshot.turn.id;
    unsaved.current.set(id, snapshot);
    try {
      await invoke("save_workspace_turn", { snapshot });
      if (unsaved.current.get(id) === snapshot) {
        unsaved.current.delete(id);
        failed.current.delete(id);
        setSaveError(failed.current.size > 0);
      }
      return true;
    } catch (error) {
      if (unsaved.current.get(id) === snapshot) {
        failed.current.add(id);
        setSaveError(true);
      }
      console.error("无法保存对话。", error);
      return false;
    }
  }

  function retrySave() {
    for (const id of failed.current) {
      const snapshot = unsaved.current.get(id);
      if (snapshot) void save(snapshot);
    }
  }

  return { ...history, list, read, save, saveError, retrySave };
}

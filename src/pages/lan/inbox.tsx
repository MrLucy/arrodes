import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { formatFileSize } from "@/lib/file-size";

import { TransferMeter } from "./transfer-meter";

type Incoming = {
  id: string;
  sender: string;
  fileName: string;
  total: number;
  transferred: number;
  phase: "pending" | "receiving" | "failed";
  error?: string;
};

const titles = {
  pending: "局域网接收请求",
  receiving: "正在接收文件…",
  failed: "接收失败",
};

export function LanInbox({ compact = false }: { compact?: boolean }) {
  const [incoming, setIncoming] = useState<Incoming | null>();
  const [action, setAction] = useState<string>();
  const [feedback, setFeedback] = useState<{ id: string; error: string }>();

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    let timer: number | undefined;

    async function refresh() {
      let delay = 1000;
      try {
        const updated = await invoke<Incoming | null>("get_lan_incoming");
        if (active) setIncoming(updated);
        if (updated?.phase === "pending" || updated?.phase === "receiving")
          delay = 300;
      } catch {
        // Retry without interrupting the current workspace.
      }
      if (active) timer = window.setTimeout(() => void refresh(), delay);
    }

    void refresh();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  if (!incoming && !compact) return null;

  async function run(command: string, accept?: boolean) {
    if (!incoming || action) return;
    const { id } = incoming;
    setAction(id);
    setFeedback(undefined);
    try {
      await invoke(command, { id, accept });
    } catch (error) {
      setFeedback({
        id,
        error: typeof error === "string" ? error : "接收操作失败，请重试。",
      });
    } finally {
      setAction(undefined);
    }
  }

  const error =
    feedback && feedback.id === incoming?.id ? feedback.error : incoming?.error;

  return (
    <aside
      aria-labelledby="lan-inbox-title"
      className={
        compact
          ? "h-dvh space-y-1.5 overflow-y-auto px-2 py-1 text-foreground"
          : "fixed right-4 bottom-4 z-50 w-96 max-w-[calc(100%-2rem)] space-y-3 rounded-lg border border-border-strong bg-popover p-4 text-popover-foreground shadow-lg"
      }
    >
      <div className={compact ? "flex items-center gap-2" : "space-y-1"}>
        <h2
          className="shrink-0 text-sm font-semibold"
          id="lan-inbox-title"
          role="status"
        >
          {incoming ? titles[incoming.phase] : "局域网接收"}
        </h2>
        {incoming && (
          <p
            className={
              compact
                ? "min-w-0 flex-1 truncate text-xs text-muted-foreground"
                : "truncate text-sm text-muted-foreground"
            }
            title={incoming.sender}
          >
            {incoming.sender}
          </p>
        )}
      </div>
      {incoming ? (
        <p
          className={compact ? "truncate text-xs" : "truncate text-sm"}
          title={incoming.fileName}
        >
          {incoming.fileName}
          {incoming.phase !== "receiving" &&
            ` · ${formatFileSize(incoming.total)}`}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          {incoming === undefined ? "正在读取接收消息…" : "暂无接收消息"}
        </p>
      )}
      {incoming?.phase === "receiving" && (
        <TransferMeter
          label="接收进度"
          moved={incoming.transferred}
          total={incoming.total}
        />
      )}
      {error && (
        <p
          className={
            compact
              ? "truncate text-xs text-destructive"
              : "text-sm wrap-anywhere text-destructive"
          }
          role="alert"
          title={error}
        >
          {error}
        </p>
      )}
      {incoming && incoming.phase !== "receiving" && (
        <div className="flex flex-wrap justify-end gap-2">
          {incoming.phase === "pending" ? (
            <>
              <Button
                disabled={Boolean(action)}
                size="sm"
                variant="ghost"
                onClick={() => void run("respond_lan_incoming", false)}
              >
                拒绝
              </Button>
              <Button
                disabled={Boolean(action)}
                size="sm"
                onClick={() => void run("respond_lan_incoming", true)}
              >
                接收
              </Button>
            </>
          ) : (
            <Button
              disabled={Boolean(action)}
              size="sm"
              variant="ghost"
              onClick={() => void run("dismiss_lan_incoming")}
            >
              知道了
            </Button>
          )}
        </div>
      )}
    </aside>
  );
}

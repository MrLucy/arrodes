import { Channel, invoke } from "@tauri-apps/api/core";
import { FileUp, X } from "lucide-react";
import { type DragEvent, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { supportsNotchPanel } from "@/lib/notch-panel";

import { readDroppedItems, stageDroppedItems } from "./drop";
import {
  addItems,
  droppedKey,
  emptySendQueue,
  pathKey,
  removeItem,
  type SendItem,
  type SendQueue,
} from "./send-queue";
import { TransferMeter } from "./transfer-meter";
import type { LanDevice } from "./use-lan-discovery";

type ProgressEvent = {
  phase: "preparing" | "connecting" | "waiting" | "sending" | "confirming";
  transferred: number;
  total: number;
};

const phaseLabels = {
  preparing: "正在读取拖入的文件…",
  connecting: "正在连接设备…",
  waiting: "等待对方确认接收…",
  sending: "正在发送文件…",
  confirming: "等待对方保存文件…",
};

function pathName(path: string) {
  return (
    path
      .split(/[/\\]+/)
      .filter(Boolean)
      .at(-1) ?? path
  );
}

export function LanSendPanel({
  recipient,
  onClose,
  onSendingChange,
}: {
  recipient: LanDevice;
  onClose: () => void;
  onSendingChange: (sending: boolean) => void;
}) {
  const [queue, setQueue] = useState<SendQueue>(emptySendQueue);
  const items = queue.items;
  const [dragging, setDragging] = useState(false);
  const [reading, setReading] = useState(false);
  const [picking, setPicking] = useState(false);
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState<ProgressEvent>();
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const closeButton = useRef<HTMLButtonElement>(null);
  const dropSequence = useRef(0);
  const dragDepth = useRef(0);
  const busy = sending || picking || reading;

  useEffect(() => {
    closeButton.current?.focus();
  }, []);

  useEffect(() => {
    if (!queue.duplicates) return;
    const timer = window.setTimeout(
      () =>
        setQueue((current) =>
          current.duplicates ? { ...current, duplicates: 0 } : current,
        ),
      2600,
    );
    return () => window.clearTimeout(timer);
  }, [queue.duplicates, queue.revision]);

  function add(added: SendItem[]) {
    if (!added.length) return;
    setQueue((current) => addItems(current, added));
    setSent(false);
    setError("");
  }

  async function choose(folders: boolean) {
    setPicking(true);
    setError("");
    try {
      const paths = await invoke<string[]>("pick_lan_send_paths", { folders });
      add(
        paths.map((path) => ({
          id: path,
          dedupeKey: pathKey(path),
          path,
          name: pathName(path),
        })),
      );
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "无法选择文件，请重试。");
    } finally {
      setPicking(false);
    }
  }

  function dragEnter(event: DragEvent) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    if (!busy) {
      dragDepth.current += 1;
      setDragging(true);
    }
  }

  function dragOver(event: DragEvent) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = busy ? "none" : "copy";
  }

  function dragLeave() {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  }

  async function drop(event: DragEvent) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (busy) return;
    setReading(true);
    setError("");
    try {
      const dropped = await readDroppedItems(event.dataTransfer);
      add(
        dropped.map((item) => ({
          id: `drop-${++dropSequence.current}`,
          dedupeKey: droppedKey(item),
          name: item.name,
          dropped: item,
        })),
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "无法读取拖入的文件或文件夹。",
      );
    } finally {
      setReading(false);
    }
  }

  async function send() {
    setSending(true);
    onSendingChange(true);
    setProgress(undefined);
    setError("");
    let staged: string | undefined;
    try {
      const paths = items.flatMap((item) => item.path ?? []);
      const dropped = items.flatMap((item) => item.dropped ?? []);
      staged = await stageDroppedItems(dropped, (transferred, total) =>
        setProgress({ phase: "preparing", transferred, total }),
      );
      setProgress(undefined);
      await invoke("send_lan_files", {
        id: recipient.id,
        paths,
        staged,
        progress: new Channel<ProgressEvent>(setProgress),
      });
      setSent(true);
      setQueue(emptySendQueue);
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "发送失败，请重试。");
    } finally {
      if (staged)
        await invoke("discard_lan_drop", { id: staged }).catch(console.error);
      setSending(false);
      onSendingChange(false);
    }
  }

  const status =
    progress?.phase === "waiting" && recipient.simulated
      ? supportsNotchPanel
        ? "请在刘海接收面板确认…"
        : "请确认本机的接收请求…"
      : progress
        ? phaseLabels[progress.phase]
        : "正在整理文件…";

  return (
    <aside
      aria-labelledby="lan-send-title"
      className="absolute inset-y-0 right-0 z-10 flex w-[min(22rem,100%)] shrink-0 flex-col border-l border-border bg-background sm:static"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) onClose();
      }}
    >
      <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold" id="lan-send-title">
            发送文件
          </h2>
          <p
            className="mt-0.5 truncate text-xs text-muted-foreground"
            title={recipient.name}
          >
            发送至 {recipient.name}
          </p>
        </div>
        <Button
          ref={closeButton}
          aria-label="关闭发送面板"
          disabled={busy}
          size="icon-sm"
          variant="ghost"
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </Button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
        <div
          data-dragging={dragging || undefined}
          className="grid min-h-29 shrink-0 place-items-center gap-2.5 rounded-lg border border-dashed border-border-strong bg-card p-3 text-center data-[dragging]:border-primary data-[dragging]:bg-primary/10"
          onDragEnter={dragEnter}
          onDragOver={dragOver}
          onDragLeave={dragLeave}
          onDrop={(event) => void drop(event)}
        >
          <FileUp
            aria-hidden="true"
            className="size-5 stroke-[1.5] text-muted-foreground"
          />
          <p className="text-sm font-medium">
            {reading ? "正在读取拖入的项目…" : "将文件或文件夹拖到这里"}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button
              disabled={busy}
              size="sm"
              variant="outline"
              onClick={() => void choose(false)}
            >
              选择文件
            </Button>
            <Button
              disabled={busy}
              size="sm"
              variant="outline"
              onClick={() => void choose(true)}
            >
              选择文件夹
            </Button>
          </div>
        </div>

        {queue.duplicates > 0 && (
          <p className="text-xs text-muted-foreground" role="status">
            已忽略 {queue.duplicates} 个重复项目
          </p>
        )}

        {items.length > 0 && (
          <ul
            aria-label="待发送项目"
            className="divide-y divide-border rounded-md border border-border"
            role="list"
          >
            {items.map((item) => (
              <li
                className="flex items-center gap-2 px-2.5 py-1.5"
                key={item.id}
              >
                <span
                  className="min-w-0 flex-1 truncate"
                  title={item.path ?? item.name}
                >
                  {item.name}
                </span>
                <Button
                  aria-label={`移除 ${item.name}`}
                  disabled={busy}
                  size="icon-xs"
                  variant="ghost"
                  onClick={() =>
                    setQueue((current) => removeItem(current, item.id))
                  }
                >
                  <X aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <footer className="shrink-0 space-y-2 border-t border-border px-4 py-3">
        {error && (
          <p className="text-sm wrap-anywhere text-destructive" role="alert">
            {error}
          </p>
        )}
        {sent && (
          <p className="text-sm" role="status">
            对方已接收文件。
          </p>
        )}
        {sending && (
          <div className="space-y-2">
            <p className="text-sm" role="status">
              {status}
            </p>
            {progress && (
              <TransferMeter
                label="发送进度"
                moved={progress.transferred}
                total={progress.total}
              />
            )}
          </div>
        )}
        <div className="flex justify-end">
          <Button
            disabled={busy || items.length === 0}
            onClick={() => void send()}
          >
            {sending
              ? "发送中…"
              : items.length > 0
                ? `发送 ${items.length} 项`
                : "发送"}
          </Button>
        </div>
      </footer>
    </aside>
  );
}

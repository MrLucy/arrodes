import { MainMenu } from "@excalidraw/excalidraw";
import { Check, Pencil, Plus, Presentation } from "lucide-react";
import { useCallback, useState } from "react";

import { Button } from "@/components/ui/button";

import type { WhiteboardSummary } from "./whiteboard-api";

export function WhiteboardControls({
  activeId,
  busy,
  error,
  onCreate,
  onRename,
  onRetrySave,
  saveError,
  saving,
  title,
}: {
  activeId?: string;
  busy: boolean;
  error: string;
  onCreate: () => void;
  onRename: (value: string) => void;
  onRetrySave: () => void;
  saveError: string;
  saving: boolean;
  title: string;
}) {
  const [editing, setEditing] = useState(false);
  const focusTitle = useCallback((input: HTMLInputElement | null) => {
    input?.focus();
    input?.select();
  }, []);

  return (
    <div
      aria-label="白板管理"
      className="flex h-8 max-w-full min-w-0 items-center gap-0.5 rounded-lg border bg-card px-0.5 text-card-foreground shadow-sm"
      role="group"
    >
      {editing ? (
        <input
          aria-label="白板名称"
          className="h-6 w-32 min-w-0 rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:border-ring"
          defaultValue={title}
          maxLength={120}
          onBlur={(event) => {
            onRename(event.currentTarget.value);
            setEditing(false);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") {
              event.currentTarget.value = title;
              event.currentTarget.blur();
            }
          }}
          ref={focusTitle}
        />
      ) : activeId ? (
        <span
          className="flex min-w-0 items-center gap-1 px-2 text-xs font-medium"
          title={title}
        >
          <Presentation aria-hidden="true" className="size-3 shrink-0" />
          <span className="max-w-32 truncate">{title}</span>
        </span>
      ) : null}
      {activeId && !editing && (
        <Button
          aria-label={`重命名白板，${title}`}
          disabled={busy}
          onClick={() => setEditing(true)}
          size="icon-xs"
          title="重命名白板"
          variant="ghost"
        >
          <Pencil aria-hidden="true" />
        </Button>
      )}
      <Button
        aria-label="新建白板"
        disabled={busy}
        onClick={onCreate}
        size="icon-xs"
        title="新建白板"
        variant="ghost"
      >
        <Plus aria-hidden="true" />
      </Button>
      {activeId && (
        <span
          aria-live="polite"
          className="shrink-0 border-l px-2 text-xs text-muted-foreground"
        >
          {saving ? (
            "保存中…"
          ) : saveError ? (
            <button
              className="rounded-sm text-destructive underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
              onClick={onRetrySave}
              title={saveError}
              type="button"
            >
              保存失败 · 重试
            </button>
          ) : error ? (
            <span className="text-destructive" role="alert" title={error}>
              操作失败<span className="sr-only">，{error}</span>
            </span>
          ) : (
            "已保存"
          )}
        </span>
      )}
    </div>
  );
}

export function WhiteboardMenuList({
  activeId,
  boards,
  busy,
  onSelect,
}: {
  activeId?: string;
  boards: WhiteboardSummary[];
  busy: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <MainMenu.Group title="白板列表">
      <div className="max-h-48 overflow-y-auto overscroll-contain">
        {boards.map((board) => {
          const active = activeId === board.id;
          return (
            <MainMenu.Item
              aria-current={active || undefined}
              disabled={busy}
              icon={
                active ? (
                  <Check aria-hidden="true" />
                ) : (
                  <Presentation aria-hidden="true" />
                )
              }
              key={board.id}
              onSelect={() => onSelect(board.id)}
              selected={active}
              title={board.title}
            >
              <span className="max-w-48 truncate">{board.title}</span>
            </MainMenu.Item>
          );
        })}
      </div>
    </MainMenu.Group>
  );
}

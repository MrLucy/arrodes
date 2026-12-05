import { AudioLines, ChevronRight, Trash2 } from "lucide-react";
import {
  type KeyboardEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";

import {
  formatDuration,
  type Recording,
  type RecordingLibrary,
  recordingName,
} from "./recording";

const shortDate = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function RecordingsLibrary({
  collapsedGroups,
  library,
  onDeleteRecording,
  onGroupOpenChange,
  onRenameGroup,
  onRenameRecording,
  onSelectRecording,
  selectedId,
  status,
}: {
  collapsedGroups: ReadonlySet<number | null>;
  library?: RecordingLibrary;
  onDeleteRecording: (recording: Recording) => void;
  onGroupOpenChange: (groupId: number | null, open: boolean) => void;
  onRenameGroup: (groupId: number | null, name: string) => Promise<void>;
  onRenameRecording: (id: number) => void;
  onSelectRecording: (id: number) => void;
  selectedId?: number;
  status: string;
}) {
  const groups = library
    ? [{ id: null, name: library.ungroupedName }, ...library.groups]
    : [];
  const recordingsByGroup = new Map<number | null, Recording[]>();
  for (const recording of library?.recordings ?? []) {
    const entries = recordingsByGroup.get(recording.groupId);
    if (entries) entries.push(recording);
    else recordingsByGroup.set(recording.groupId, [recording]);
  }

  return (
    <section className="recordings-library" aria-label="录音列表">
      {library ? (
        <div className="recordings-groups">
          {groups.map(({ id, name }) => {
            const entries = recordingsByGroup.get(id) ?? [];
            return (
              <Collapsible
                key={id ?? "ungrouped"}
                onOpenChange={(open) => onGroupOpenChange(id, open)}
                open={!collapsedGroups.has(id)}
              >
                <RecordingGroupHeading
                  name={name}
                  onRename={(nextName) => onRenameGroup(id, nextName)}
                />
                <CollapsibleContent>
                  {entries.length ? (
                    <ul className="recordings-list">
                      {entries.map((recording) => {
                        const name = recordingName(recording);
                        const date = shortDate.format(
                          new Date(recording.createdAt),
                        );
                        return (
                          <li key={recording.id}>
                            <ContextMenu>
                              <ContextMenuTrigger
                                aria-current={
                                  selectedId === recording.id
                                    ? "true"
                                    : undefined
                                }
                                className="recordings-entry"
                                onClick={() => onSelectRecording(recording.id)}
                                onDoubleClick={() =>
                                  onRenameRecording(recording.id)
                                }
                                render={<button type="button" />}
                                title={`${name} · ${date}`}
                              >
                                <AudioLines
                                  aria-hidden="true"
                                  className="recordings-entry-icon"
                                  size={14}
                                  strokeWidth={1.5}
                                />
                                <span className="recordings-entry-name">
                                  {name}
                                </span>
                                <span className="recordings-time">
                                  {formatDuration(recording.durationMs)}
                                </span>
                              </ContextMenuTrigger>
                              <ContextMenuContent aria-label={`${name}操作`}>
                                <ContextMenuItem
                                  onClick={() => onDeleteRecording(recording)}
                                  variant="destructive"
                                >
                                  <Trash2
                                    aria-hidden="true"
                                    strokeWidth={1.5}
                                  />
                                  删除录音
                                </ContextMenuItem>
                              </ContextMenuContent>
                            </ContextMenu>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="recordings-group-empty">暂无录音</p>
                  )}
                </CollapsibleContent>
              </Collapsible>
            );
          })}
        </div>
      ) : (
        <p className="recordings-library-empty" role="status">
          {status}
        </p>
      )}
    </section>
  );
}

function RecordingGroupHeading({
  name,
  onRename,
}: {
  name: string;
  onRename: (name: string) => Promise<void>;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const errorId = useId();

  useLayoutEffect(() => {
    if (!editing && restoreFocus.current) {
      restoreFocus.current = false;
      trigger.current?.focus();
    }
  }, [editing]);

  function stopEditing(returnFocus: boolean) {
    restoreFocus.current = returnFocus;
    setEditing(false);
    setError("");
  }

  async function handleEditorKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || saving)
      return;
    if (event.key === "Escape") {
      event.preventDefault();
      stopEditing(true);
      return;
    }
    if (event.key !== "Enter") return;
    event.preventDefault();

    const input = event.currentTarget;
    const nextName = input.value.trim();
    if (!nextName) {
      setError("请输入分组名称。");
      return;
    }
    if (nextName === name) {
      stopEditing(true);
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onRename(nextName);
      stopEditing(document.activeElement === input);
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "无法修改分组名称。");
    } finally {
      setSaving(false);
    }
  }

  if (editing) {
    return (
      <>
        <input
          aria-describedby={error ? errorId : undefined}
          aria-invalid={Boolean(error)}
          aria-label="分组名称"
          autoComplete="off"
          autoFocus
          className="recordings-group-name-input"
          defaultValue={name}
          onBlur={() => {
            if (!saving) stopEditing(false);
          }}
          onChange={() => setError("")}
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={(event) => void handleEditorKey(event)}
          readOnly={saving}
        />
        {error && (
          <p className="recordings-group-name-error" id={errorId} role="alert">
            {error}
          </p>
        )}
      </>
    );
  }

  return (
    <h2>
      <CollapsibleTrigger
        ref={trigger}
        aria-keyshortcuts="F2"
        className="recordings-group-trigger"
        onDoubleClick={() => setEditing(true)}
        onKeyDown={(event) => {
          if (event.key !== "F2") return;
          event.preventDefault();
          setEditing(true);
        }}
        title={`${name} · 双击重命名`}
      >
        <ChevronRight aria-hidden="true" className="recordings-group-chevron" />
        <span>{name}</span>
      </CollapsibleTrigger>
    </h2>
  );
}

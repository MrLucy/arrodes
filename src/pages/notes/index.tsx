import "./notes.css";

import type { Editor } from "@tiptap/react";
import { Plus, Podcast, Search, Sparkles, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { NoteAiPanel } from "./ai-panel";
import { MarkdownEditor } from "./markdown-editor";
import {
  countWords,
  formatNoteTime,
  type Note,
  type NoteDraft,
  type NoteSummary,
  summarize,
  toSummary,
} from "./note";
import { createNote, getNote, listNotes, saveNote } from "./notes-api";
import { NotePodcastPanel } from "./podcast-panel";

const SAVE_DELAY = 700;

type PanelView = "ai" | "podcast";
type SaveStatus = "idle" | "saving" | "saved" | "error";

const panelTitles: Record<PanelView, string> = {
  ai: "AI 助手",
  podcast: "播客",
};

const statusLabels: Record<SaveStatus, string> = {
  idle: "",
  saving: "保存中…",
  saved: "已保存",
  error: "保存失败",
};

export function NotesPage() {
  const [panelView, setPanelView] = useState<PanelView | null>(null);
  const podcastButtonRef = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [draft, setDraft] = useState<NoteDraft | null>(null);
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [error, setError] = useState("");
  const [loadingList, setLoadingList] = useState(true);
  const [creating, setCreating] = useState(false);
  const panelId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const panelOpen = panelView !== null;

  const dirty =
    draft !== null &&
    note !== null &&
    (draft.content !== note.content || draft.title.trim() !== note.title);

  const latestDraft = useRef(draft);
  const latestDirty = useRef(false);
  const saveTimer = useRef<number | undefined>(undefined);
  const pendingSave = useRef<{ job: NoteDraft; result: Promise<void> } | null>(
    null,
  );
  useEffect(() => {
    latestDraft.current = draft;
    latestDirty.current = dirty;
  }, [dirty, draft]);

  const persist = useCallback((job: NoteDraft) => {
    const pending = pendingSave.current;
    if (
      pending &&
      pending.job.id === job.id &&
      pending.job.title === job.title &&
      pending.job.content === job.content
    )
      return pending.result;
    setStatus("saving");
    const result = (pending?.result ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        try {
          const saved = await saveNote(job.id, job.title, job.content);
          setNotes((rows) =>
            rows.map((row) => (row.id === saved.id ? toSummary(saved) : row)),
          );
          setNote((current) => (current?.id === saved.id ? saved : current));
          if (pendingSave.current?.result === result) setStatus("saved");
        } catch (cause) {
          if (pendingSave.current?.result === result) {
            setError(String(cause));
            setStatus("error");
          }
          throw cause;
        } finally {
          if (pendingSave.current?.result === result)
            pendingSave.current = null;
        }
      });
    pendingSave.current = { job, result };
    return result;
  }, []);

  async function saveAiEdit(id: number, content: string, title?: string) {
    const current = latestDraft.current;
    if (id !== selectedId || current?.id !== id)
      throw new Error("当前打开的笔记已切换。");
    window.clearTimeout(saveTimer.current);
    const next = { ...current, content, title: title ?? current.title };
    latestDraft.current = next;
    latestDirty.current = true;
    setDraft(next);
    await persist(next);
  }

  useEffect(() => {
    let cancelled = false;
    listNotes()
      .then((rows) => {
        if (cancelled) return;
        setNotes(rows);
        setSelectedId(rows[0]?.id ?? null);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(String(cause));
      })
      .finally(() => {
        if (!cancelled) setLoadingList(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (selectedId === null) return;
    let cancelled = false;
    getNote(selectedId)
      .then((loaded) => {
        if (cancelled) return;
        setNote(loaded);
        setDraft({
          id: loaded.id,
          title: loaded.title,
          content: loaded.content,
        });
        setStatus("idle");
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(String(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  // 输入停顿后自动保存；切走或关闭页面时把未落盘的改动补交。
  useEffect(() => {
    if (!draft || !dirty) return;
    const timer = window.setTimeout(() => {
      void persist(draft).catch(() => {});
    }, SAVE_DELAY);
    saveTimer.current = timer;
    return () => window.clearTimeout(timer);
  }, [dirty, draft, persist]);

  useEffect(
    () => () => {
      const pending = latestDraft.current;
      if (!pending || !latestDirty.current) return;
      void persist(pending).catch(() => {});
    },
    [persist],
  );

  const visibleNotes = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return notes;
    return notes.filter(
      (item) =>
        item.title.toLowerCase().includes(keyword) ||
        item.summary.toLowerCase().includes(keyword),
    );
  }, [notes, query]);

  async function selectNote(id: number) {
    if (id === selectedId) return;
    if (draft && dirty) await persist(draft).catch(() => {});
    setSelectedId(id);
  }

  async function addNote() {
    if (creating) return;
    setCreating(true);
    try {
      if (draft && dirty) await persist(draft).catch(() => {});
      const created = await createNote();
      setNotes((rows) => [toSummary(created), ...rows]);
      setSelectedId(created.id);
      setError("");
    } catch (cause) {
      setError(String(cause));
    } finally {
      setCreating(false);
    }
  }

  const statusLabel = statusLabels[status];

  return (
    <main
      aria-labelledby="notes-title"
      className="flex h-full min-w-0 flex-col bg-background"
    >
      <header className="media-page-header shrink-0" data-tauri-drag-region>
        <h1 className="shrink-0 whitespace-nowrap" id="notes-title">
          笔记
        </h1>

        <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
          <div className="notes-search flex h-7 w-40 min-w-0 items-center gap-1 rounded-lg border border-border bg-muted/25 pr-1 pl-2 text-muted-foreground focus-within:border-ring">
            <Search
              aria-hidden="true"
              className="size-3.5 shrink-0 stroke-[1.5]"
            />
            <input
              aria-label="搜索笔记"
              className="notes-search-input min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索笔记"
              ref={searchInput}
              type="search"
              value={query}
            />
            {query && (
              <Button
                aria-label="清除搜索"
                className="rounded-md text-muted-foreground [&_svg]:stroke-[1.5]"
                onClick={() => {
                  setQuery("");
                  searchInput.current?.focus();
                }}
                size="icon-xs"
                title="清除搜索"
                variant="ghost"
              >
                <X aria-hidden="true" />
              </Button>
            )}
          </div>

          <Button
            disabled={creating}
            onClick={() => void addNote()}
            size="sm"
            title="新建笔记"
            type="button"
            variant="default"
          >
            <Plus aria-hidden="true" data-icon="inline-start" />
            新建笔记
          </Button>

          <Button
            aria-controls={panelId}
            aria-expanded={panelView === "ai"}
            aria-label="AI 助手"
            className="[&_svg]:stroke-[1.5]"
            onClick={() =>
              setPanelView((view) => (view === "ai" ? null : "ai"))
            }
            size="icon-sm"
            title="AI 助手"
            variant="outline"
          >
            <Sparkles aria-hidden="true" className="size-4" />
          </Button>

          <Button
            aria-controls={panelId}
            aria-expanded={panelView === "podcast"}
            aria-label={panelView === "podcast" ? "收起播客" : "打开播客"}
            className="[&_svg]:stroke-[1.5]"
            onClick={() =>
              setPanelView((view) => (view === "podcast" ? null : "podcast"))
            }
            ref={podcastButtonRef}
            size="icon-sm"
            title={panelView === "podcast" ? "收起播客" : "打开播客"}
            variant="outline"
          >
            <Podcast aria-hidden="true" className="size-4" />
          </Button>
        </div>
      </header>

      {error && (
        <p className="notes-error" role="alert">
          {error}
        </p>
      )}

      <div className="notes-workspace">
        <aside aria-label="笔记列表" className="notes-list">
          <ul aria-label="笔记条目" className="notes-list-items" role="list">
            {visibleNotes.map((item) => (
              <li key={item.id}>
                <button
                  className="notes-list-item"
                  data-active={item.id === selectedId ? "true" : undefined}
                  onClick={() => void selectNote(item.id)}
                  type="button"
                >
                  <span className="notes-list-item-head">
                    <span className="notes-list-item-title">{item.title}</span>
                    <span className="notes-list-item-time">
                      {formatNoteTime(item.updatedAt)}
                    </span>
                  </span>
                  <span className="notes-list-item-snippet">
                    {summarize(item)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {!loadingList && visibleNotes.length === 0 && (
            <p className="notes-list-empty">
              {query ? "没有匹配的笔记" : "还没有笔记"}
            </p>
          )}
        </aside>

        <section aria-label="笔记内容" className="notes-content">
          {draft && note && note.id === selectedId ? (
            <div className="notes-document">
              <input
                aria-label="笔记标题"
                className="notes-title-input"
                maxLength={80}
                onChange={(event) =>
                  setDraft({ ...draft, title: event.target.value })
                }
                placeholder="未命名"
                value={draft.title}
              />
              <div className="notes-document-meta">
                <span>更新于 {formatNoteTime(note.updatedAt)}</span>
                <span aria-hidden="true">·</span>
                <span>{countWords(draft.content)} 字</span>
                <span
                  aria-live="polite"
                  className={cn(
                    "notes-save-status",
                    status === "error" && "text-destructive",
                  )}
                >
                  {statusLabel}
                </span>
              </div>
              <MarkdownEditor
                imageDirectory={note.imageDirectory}
                initialContent={draft.content}
                key={note.id}
                onChange={(content) =>
                  setDraft((current) =>
                    current?.id === note.id && current.content !== content
                      ? { ...current, content }
                      : current,
                  )
                }
                onEditorChange={setEditor}
                title={draft.title}
              />
            </div>
          ) : (
            <div className="notes-empty">
              {loadingList
                ? "正在加载笔记…"
                : notes.length === 0
                  ? "还没有笔记，点击「新建笔记」开始。"
                  : selectedId !== null && draft?.id !== selectedId
                    ? "正在打开笔记…"
                    : "选择左侧的笔记查看内容。"}
            </div>
          )}
        </section>

        <aside
          aria-hidden={!panelOpen}
          aria-label={panelView ? panelTitles[panelView] : "右侧面板"}
          className="notes-panel shrink-0 overflow-hidden"
          data-open={panelOpen}
          id={panelId}
          inert={!panelOpen}
        >
          <div
            className={cn(
              "notes-panel-inner flex flex-col",
              panelOpen ? "translate-x-0" : "translate-x-full",
            )}
          >
            {panelView === "ai" && (
              <>
                <div className="notes-panel-header">
                  <h2>{panelTitles.ai}</h2>
                </div>
                <NoteAiPanel
                  editor={draft?.id === selectedId ? editor : null}
                  key={selectedId}
                  loadingNote={selectedId !== null && draft?.id !== selectedId}
                  note={draft?.id === selectedId ? draft : null}
                  onSaveEdit={saveAiEdit}
                />
              </>
            )}
            {panelView === "podcast" && (
              <NotePodcastPanel
                hasContent={
                  draft?.id === selectedId && Boolean(draft.content.trim())
                }
                key={selectedId ?? "none"}
                note={note?.id === selectedId ? note : null}
                onClose={() => {
                  setPanelView(null);
                  podcastButtonRef.current?.focus();
                }}
                prepareSource={async () => {
                  if (!draft || draft.id !== selectedId)
                    throw new Error("当前打开的笔记已切换。");
                  window.clearTimeout(saveTimer.current);
                  if (dirty || pendingSave.current) await persist(draft);
                }}
              />
            )}
          </div>
        </aside>
      </div>
    </main>
  );
}

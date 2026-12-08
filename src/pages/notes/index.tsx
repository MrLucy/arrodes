import "./notes.css";

import type { Editor } from "@tiptap/react";
import { Plus, Podcast, Sparkles } from "lucide-react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";
import { useLocation, useNavigationType, useSearchParams } from "react-router";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  forgetWorkspaceJump,
  useRememberWorkspaceJump,
  workspaceRoute,
} from "@/lib/workspace-navigation";

import { NoteAiPanel } from "./ai-panel";
import { MarkdownEditor } from "./markdown-editor";
import {
  countWords,
  formatNoteTime,
  type Note,
  type NoteDraft,
  type NoteFolder,
  type NoteSummary,
  toSummary,
} from "./note";
import {
  createNote,
  createNoteFolder,
  deleteNote,
  deleteNoteFolder,
  getNote,
  listNoteFolders,
  listNotes,
  moveNoteToFolder,
  renameNoteFolder,
  saveNote,
} from "./notes-api";
import { NotesSidebar } from "./notes-sidebar";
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
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigationType = useNavigationType();
  const linkedNoteId = Number(searchParams.get("id")) || null;
  const linkedTerm = searchParams.get("match");
  const [podcastRequest, setPodcastRequest] = useState<string>();
  const [panelView, setPanelView] = useState<PanelView | null>(null);
  const podcastButtonRef = useRef<HTMLButtonElement>(null);
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [folders, setFolders] = useState<NoteFolder[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(linkedNoteId);
  const [note, setNote] = useState<Note | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [draft, setDraft] = useState<NoteDraft | null>(null);
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [error, setError] = useState("");
  const [loadingList, setLoadingList] = useState(true);
  const [creating, setCreating] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const panelId = useId();
  const panelOpen = panelView !== null;
  const openedNote = note?.id === selectedId ? note : null;
  useRememberWorkspaceJump(
    "note",
    openedNote ? workspaceRoute("/notes", { id: openedNote.id }) : undefined,
    openedNote?.title,
  );

  const dirty =
    draft !== null &&
    note !== null &&
    (draft.content !== note.content || draft.title.trim() !== note.title);

  const latestDraft = useRef(draft);
  const latestDirty = useRef(false);
  const saveTimer = useRef<number | undefined>(undefined);
  const deletingNoteId = useRef<number | null>(null);
  const pendingSave = useRef<{ job: NoteDraft; result: Promise<void> } | null>(
    null,
  );
  useEffect(() => {
    latestDraft.current = draft;
    latestDirty.current = dirty;
  }, [dirty, draft]);

  const persist = useCallback((job: NoteDraft) => {
    if (deletingNoteId.current === job.id)
      return Promise.reject(new Error("正在删除这条笔记。"));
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
          const summary = toSummary(saved);
          setNotes((rows) =>
            rows.map((row) =>
              row.id === saved.id
                ? { ...summary, folderId: row.folderId }
                : row,
            ),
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
    if (deletingNoteId.current === id) throw new Error("正在删除这条笔记。");
    window.clearTimeout(saveTimer.current);
    const next = { ...current, content, title: title ?? current.title };
    latestDraft.current = next;
    latestDirty.current = true;
    setDraft(next);
    await persist(next);
  }

  useEffect(() => {
    let cancelled = false;
    Promise.all([listNotes(), listNoteFolders()])
      .then(([rows, directories]) => {
        if (cancelled) return;
        setNotes(rows);
        setFolders(directories);
        setSelectedId((current) => current ?? rows[0]?.id ?? null);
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

  const followLink = useEffectEvent(async (active: () => boolean) => {
    const startPodcast =
      navigationType !== "POP" && location.state?.paletteAction === "podcast";
    // A command on the current page uses its open note, even after sidebar navigation.
    const target =
      startPodcast && selectedId !== null ? selectedId : linkedNoteId;
    if (target !== null && target !== selectedId) {
      if (draft && dirty) await persist(draft).catch(() => {});
      if (!active()) return;
      setError("");
      setSelectedId(target);
    }
    if (startPodcast && active()) {
      setPanelView("podcast");
      setPodcastRequest(location.key);
    }
  });

  useEffect(() => {
    let active = true;
    const task = window.setTimeout(() => void followLink(() => active), 0);
    return () => {
      active = false;
      window.clearTimeout(task);
    };
  }, [location.key]);

  useEffect(() => {
    if (selectedId === null) return;
    let cancelled = false;
    getNote(selectedId)
      .then((loaded) => {
        if (cancelled) return;
        setNote(loaded);
        setNotes((rows) =>
          rows.some((row) => row.id === loaded.id)
            ? rows
            : [toSummary(loaded), ...rows],
        );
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
    if (!draft || !dirty || draft.id === deletingId) return;
    const timer = window.setTimeout(() => {
      void persist(draft).catch(() => {});
    }, SAVE_DELAY);
    saveTimer.current = timer;
    return () => window.clearTimeout(timer);
  }, [deletingId, dirty, draft, persist]);

  useEffect(
    () => () => {
      const pending = latestDraft.current;
      if (!pending || !latestDirty.current) return;
      void persist(pending).catch(() => {});
    },
    [persist],
  );

  async function selectNote(id: number) {
    if (id === selectedId) return;
    if (draft && dirty) await persist(draft).catch(() => {});
    setPodcastRequest(undefined);
    setSelectedId(id);
  }

  async function addNote(folderId: number | null = null) {
    if (creating || loadingList) return false;
    setCreating(true);
    try {
      if (draft && dirty) await persist(draft).catch(() => {});
      const created = await createNote(folderId);
      setNotes((rows) => [toSummary(created), ...rows]);
      setSelectedId(created.id);
      setError("");
      return true;
    } catch (cause) {
      setError(String(cause));
      return false;
    } finally {
      setCreating(false);
    }
  }

  async function addFolder(name: string, parentId: number | null) {
    const folder = await createNoteFolder(name, parentId);
    setFolders((rows) => [...rows, folder]);
  }

  async function renameFolder(id: number, name: string) {
    const folder = await renameNoteFolder(id, name);
    setFolders((rows) =>
      rows.map((row) => (row.id === id ? { ...row, name: folder.name } : row)),
    );
  }

  async function removeFolder(id: number) {
    await deleteNoteFolder(id);
    setFolders((rows) => rows.filter((folder) => folder.id !== id));
  }

  async function moveNote(id: number, folderId: number | null) {
    await moveNoteToFolder(id, folderId);
    setNotes((rows) =>
      rows.map((row) => (row.id === id ? { ...row, folderId } : row)),
    );
  }

  async function removeNote(id: number) {
    deletingNoteId.current = id;
    setDeletingId(id);
    try {
      const current = latestDraft.current;
      if (current?.id === id) {
        window.clearTimeout(saveTimer.current);
      } else if (current && latestDirty.current) {
        await persist(current);
      }
      await pendingSave.current?.result.catch(() => {});
      const warning = await deleteNote(id);
      forgetWorkspaceJump(workspaceRoute("/notes", { id }));
      if (latestDraft.current?.id === id) {
        latestDraft.current = null;
        latestDirty.current = false;
        setDraft(null);
        setNote(null);
        setStatus("idle");
      }
      setNotes((rows) => rows.filter((row) => row.id !== id));
      setSelectedId((current) =>
        current === id
          ? (notes.find((row) => row.id !== id)?.id ?? null)
          : current,
      );
      setError(warning ?? "");
    } finally {
      deletingNoteId.current = null;
      setDeletingId(null);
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
          <Button
            disabled={creating || loadingList}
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
        <NotesSidebar
          creatingNote={creating}
          folders={folders}
          loading={loadingList}
          notes={notes}
          onCreateFolder={addFolder}
          onCreateNote={addNote}
          onDeleteFolder={removeFolder}
          onDeleteNote={removeNote}
          onMoveNote={moveNote}
          onRenameFolder={renameFolder}
          onSelectNote={(id) => void selectNote(id)}
          selectedId={selectedId}
        />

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
                noteId={note.id}
                searchTerm={
                  linkedNoteId === note.id && !location.state?.paletteAction
                    ? linkedTerm
                    : null
                }
                searchRequest={location.key}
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
                startRequest={podcastRequest}
                onStartRequestHandled={() => setPodcastRequest(undefined)}
                hasContent={
                  draft?.id === selectedId && Boolean(draft.content.trim())
                }
                key={selectedId ?? "none"}
                note={note?.id === selectedId ? note : null}
                onClose={() => {
                  setPodcastRequest(undefined);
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

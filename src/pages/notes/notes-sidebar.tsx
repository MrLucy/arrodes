import { AlertDialog } from "@base-ui/react/alert-dialog";
import { ContextMenu } from "@base-ui/react/context-menu";
import { Search, Trash2, X } from "lucide-react";
import {
  type DragEvent,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { Button } from "@/components/ui/button";

import type { NoteFolder, NoteSummary } from "./note";
import {
  NewNoteFolderDialog,
  NoteDirectoryMenu,
  NoteFolderRow,
} from "./notes-folder-row";

type NotesSidebarProps = {
  creatingNote: boolean;
  folders: NoteFolder[];
  loading: boolean;
  notes: NoteSummary[];
  selectedId: number | null;
  onCreateFolder: (name: string, parentId: number | null) => Promise<void>;
  onCreateNote: (folderId: number | null) => Promise<boolean>;
  onDeleteFolder: (id: number) => Promise<void>;
  onDeleteNote: (id: number) => Promise<void>;
  onMoveNote: (id: number, folderId: number | null) => Promise<void>;
  onRenameFolder: (id: number, name: string) => Promise<void>;
  onSelectNote: (id: number) => void;
};

export function NotesSidebar({
  creatingNote,
  folders,
  loading,
  notes,
  selectedId,
  onCreateFolder,
  onCreateNote,
  onDeleteFolder,
  onDeleteNote,
  onMoveNote,
  onRenameFolder,
  onSelectNote,
}: NotesSidebarProps) {
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set());
  const [searchCollapsed, setSearchCollapsed] = useState<ReadonlySet<number>>(
    new Set(),
  );
  const [dragged, setDragged] = useState<NoteSummary | null>(null);
  const [dropTarget, setDropTarget] = useState<number | null | undefined>(
    undefined,
  );
  const [moving, setMoving] = useState(false);
  const [deletingFolder, setDeletingFolder] = useState(false);
  const [listError, setListError] = useState("");
  const [noteToDelete, setNoteToDelete] = useState<NoteSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const noteMenuTrigger = useRef<HTMLButtonElement>(null);
  const deleteTrigger = useRef<HTMLButtonElement>(null);
  const folderDialogTrigger = useRef<HTMLElement>(null);
  const [newFolderParent, setNewFolderParent] = useState<
    number | null | undefined
  >(undefined);
  useLayoutEffect(() => {
    if (noteToDelete || !deleteTrigger.current) return;
    const trigger = deleteTrigger.current;
    const target = trigger.isConnected ? trigger : searchInput.current;
    target?.focus({ preventScroll: true });
    deleteTrigger.current = null;
  }, [noteToDelete]);
  const keyword = query.trim().toLowerCase();
  const visibleNotes = keyword
    ? notes.filter(
        (item) =>
          item.title.toLowerCase().includes(keyword) ||
          item.summary.toLowerCase().includes(keyword),
      )
    : notes;
  const notesByFolder = new Map<number | null, NoteSummary[]>();
  const occupiedFolderIds = new Set(notes.map((note) => note.folderId));
  for (const note of visibleNotes) {
    const items = notesByFolder.get(note.folderId);
    if (items) items.push(note);
    else notesByFolder.set(note.folderId, [note]);
  }

  const foldersById = new Map<number, NoteFolder>();
  const foldersByParent = new Map<number | null, NoteFolder[]>();
  for (const folder of folders) {
    foldersById.set(folder.id, folder);
    const siblings = foldersByParent.get(folder.parentId);
    if (siblings) siblings.push(folder);
    else foldersByParent.set(folder.parentId, [folder]);
  }

  function folderAncestors(id: number | null) {
    const ancestors: NoteFolder[] = [];
    while (id !== null) {
      const folder = foldersById.get(id);
      if (!folder) break;
      ancestors.push(folder);
      id = folder.parentId;
    }
    return ancestors;
  }

  function revealFolder(id: number | null) {
    if (id === null) return;
    const ancestors = folderAncestors(id);
    for (const set of [setCollapsed, setSearchCollapsed]) {
      set((current) => {
        const next = new Set(current);
        for (const folder of ancestors) next.delete(folder.id);
        return next;
      });
    }
  }

  async function addNote(folderId: number | null) {
    if (await onCreateNote(folderId)) {
      updateQuery("");
      revealFolder(folderId);
    }
  }

  function openFolderDialog(
    parentId: number | null,
    trigger: HTMLElement | null,
  ) {
    folderDialogTrigger.current = trigger;
    setNewFolderParent(parentId);
  }

  async function addFolder(name: string) {
    if (newFolderParent === undefined) return;
    await onCreateFolder(name, newFolderParent);
    revealFolder(newFolderParent);
  }

  async function removeFolder(id: number) {
    if (deletingFolder || moving || creatingNote) return;
    setDeletingFolder(true);
    setListError("");
    finishDrag();
    try {
      await onDeleteFolder(id);
      for (const set of [setCollapsed, setSearchCollapsed]) {
        set((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
      }
    } catch (reason) {
      setListError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setDeletingFolder(false);
    }
  }

  async function renameFolder(id: number, name: string) {
    setListError("");
    try {
      await onRenameFolder(id, name);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      setListError(message);
      throw new Error(message, { cause: reason });
    }
  }

  function updateQuery(value: string) {
    setQuery(value);
    setSearchCollapsed(new Set());
  }

  function toggleFolder(id: number) {
    const set = keyword ? setSearchCollapsed : setCollapsed;
    set((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function finishDrag() {
    setDragged(null);
    setDropTarget(undefined);
  }

  async function dropNote(event: DragEvent, folderId: number | null) {
    if (!dragged || dragged.folderId === folderId || moving || deletingFolder)
      return;
    event.preventDefault();
    setMoving(true);
    setListError("");
    finishDrag();
    try {
      await onMoveNote(dragged.id, folderId);
      revealFolder(folderId);
    } catch (reason) {
      setListError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setMoving(false);
    }
  }

  function dropProps(folderId: number | null) {
    return {
      "data-drop-active": dropTarget === folderId ? "" : undefined,
      onDragOver(event: DragEvent) {
        if (
          !dragged ||
          dragged.folderId === folderId ||
          moving ||
          deletingFolder
        )
          return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDropTarget(folderId);
      },
      onDragLeave(event: DragEvent) {
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        )
          return;
        setDropTarget((current) =>
          current === folderId ? undefined : current,
        );
      },
      onDrop: (event: DragEvent) => void dropNote(event, folderId),
    };
  }

  function renderNote(note: NoteSummary) {
    return (
      <li key={note.id}>
        <ContextMenu.Root>
          <ContextMenu.Trigger>
            <button
              aria-current={selectedId === note.id ? true : undefined}
              aria-keyshortcuts="Shift+F10"
              className="notes-list-row notes-list-note"
              data-dragging={dragged?.id === note.id ? "" : undefined}
              draggable={!moving && !deletingFolder}
              onClick={() => onSelectNote(note.id)}
              onContextMenu={(event) => {
                noteMenuTrigger.current = event.currentTarget;
              }}
              onDragEnd={finishDrag}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData(
                  "application/x-arrodes-note",
                  String(note.id),
                );
                setDragged(note);
              }}
              onKeyDown={(event) => {
                if (
                  event.key !== "ContextMenu" &&
                  !(event.shiftKey && event.key === "F10")
                )
                  return;
                event.preventDefault();
                const bounds = event.currentTarget.getBoundingClientRect();
                event.currentTarget.dispatchEvent(
                  new MouseEvent("contextmenu", {
                    bubbles: true,
                    cancelable: true,
                    button: 2,
                    clientX: bounds.left + bounds.width / 2,
                    clientY: bounds.top + bounds.height / 2,
                  }),
                );
              }}
              title={note.title}
              type="button"
            >
              <span className="notes-list-label">{note.title}</span>
            </button>
          </ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Positioner className="z-30">
              <ContextMenu.Popup
                aria-label="笔记操作"
                className="min-w-36 rounded-md border border-border-strong bg-popover p-1 text-xs text-popover-foreground outline-none"
                finalFocus={() =>
                  deleteTrigger.current ? false : noteMenuTrigger.current
                }
              >
                <ContextMenu.Item
                  className="flex cursor-default items-center gap-2 rounded px-2 py-1.5 text-destructive outline-none data-highlighted:bg-destructive/15 data-highlighted:text-destructive data-disabled:opacity-50"
                  disabled={moving}
                  onClick={() => {
                    deleteTrigger.current = noteMenuTrigger.current;
                    setDeleteError("");
                    setNoteToDelete(note);
                  }}
                >
                  <Trash2 aria-hidden="true" className="size-3.5 shrink-0" />
                  删除笔记
                </ContextMenu.Item>
              </ContextMenu.Popup>
            </ContextMenu.Positioner>
          </ContextMenu.Portal>
        </ContextMenu.Root>
      </li>
    );
  }

  async function confirmDelete() {
    if (!noteToDelete || deleting) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await onDeleteNote(noteToDelete.id);
      setNoteToDelete(null);
    } catch (cause) {
      setDeleteError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setDeleting(false);
    }
  }

  function renderItems(parentId: number | null): ReactNode {
    return (
      <>
        {foldersByParent.get(parentId)?.map((folder) => {
          const open = !(keyword ? searchCollapsed : collapsed).has(folder.id);
          const hasChildren =
            foldersByParent.has(folder.id) || notesByFolder.has(folder.id);
          return (
            <li key={`folder-${folder.id}`}>
              <NoteFolderRow
                creatingNote={creatingNote}
                deleteAction={{
                  disabled:
                    creatingNote ||
                    moving ||
                    foldersByParent.has(folder.id) ||
                    occupiedFolderIds.has(folder.id),
                  onDelete: () => void removeFolder(folder.id),
                  focusAfterDelete: () => searchInput.current,
                }}
                disabled={loading || deletingFolder}
                dropTarget={dropProps(folder.id)}
                name={folder.name}
                onCreateFolder={(trigger) =>
                  openFolderDialog(folder.id, trigger)
                }
                onCreateNote={() => void addNote(folder.id)}
                onRename={(name) => renameFolder(folder.id, name)}
                onToggle={() => toggleFolder(folder.id)}
                open={open}
              />
              {open && hasChildren && (
                <ul
                  aria-label={folder.name}
                  className="notes-list-children"
                  role="list"
                >
                  {renderItems(folder.id)}
                </ul>
              )}
            </li>
          );
        })}
        {notesByFolder.get(parentId)?.map(renderNote)}
      </>
    );
  }

  const folderLocation =
    newFolderParent === undefined
      ? null
      : folderAncestors(newFolderParent)
          .reverse()
          .map((folder) => folder.name)
          .join(" / ") || "笔记列表";

  return (
    <aside aria-label="笔记列表" className="notes-list">
      <div className="notes-list-actions">
        <div className="notes-search flex h-7 min-w-0 flex-1 items-center gap-1 rounded-md border border-border px-1.5 text-muted-foreground focus-within:border-ring">
          <Search
            aria-hidden="true"
            className="size-3.5 shrink-0"
            strokeWidth={1.5}
          />
          <input
            aria-label="搜索笔记"
            className="notes-search-input w-full min-w-0 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
            onChange={(event) => updateQuery(event.target.value)}
            placeholder="搜索笔记"
            ref={searchInput}
            type="search"
            value={query}
          />
          {query && (
            <Button
              aria-label="清除搜索"
              className="size-4"
              onClick={() => {
                updateQuery("");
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
      </div>

      {listError && (
        <p className="notes-list-empty notes-list-error" role="alert">
          {listError}
        </p>
      )}
      <div className="notes-list-scroll">
        <ul aria-label="笔记条目" role="list">
          {renderItems(null)}
        </ul>
        <NoteDirectoryMenu
          creatingNote={creatingNote}
          disabled={loading || deletingFolder}
          name="笔记列表"
          onCreateFolder={(trigger) => openFolderDialog(null, trigger)}
          onCreateNote={() => void addNote(null)}
          triggerProps={{
            "aria-keyshortcuts": "Shift+F10",
            "aria-label": "顶层笔记操作",
            className: "notes-list-blank",
            role: "group",
            tabIndex: 0,
            ...dropProps(null),
          }}
        >
          {!loading && visibleNotes.length === 0 && (
            <p className="notes-list-empty">
              {keyword ? "没有匹配的笔记" : "还没有笔记"}
            </p>
          )}
        </NoteDirectoryMenu>
      </div>
      <NewNoteFolderDialog
        location={folderLocation}
        onClose={() => setNewFolderParent(undefined)}
        onCreate={addFolder}
        returnFocus={() => folderDialogTrigger.current}
      />
      {noteToDelete && (
        <AlertDialog.Root
          open
          onOpenChange={(open) => {
            if (!open && !deleting) setNoteToDelete(null);
          }}
        >
          <AlertDialog.Portal>
            <AlertDialog.Backdrop className="fixed inset-0 z-40 bg-overlay/60" />
            <AlertDialog.Popup
              className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm -translate-1/2 overflow-y-auto rounded-lg border border-border-strong bg-popover p-5 text-popover-foreground outline-none"
              finalFocus={false}
            >
              <AlertDialog.Title className="text-base font-semibold">
                删除笔记？
              </AlertDialog.Title>
              <AlertDialog.Description className="mt-1 text-sm text-muted-foreground">
                「{noteToDelete.title}」及其专属素材（如图片和播客）将永久删除。
              </AlertDialog.Description>
              {deleteError && (
                <p className="mt-3 text-sm text-destructive" role="alert">
                  {deleteError}
                </p>
              )}
              <div className="mt-5 flex justify-end gap-2">
                <AlertDialog.Close
                  render={<Button disabled={deleting} variant="outline" />}
                >
                  取消
                </AlertDialog.Close>
                <Button
                  disabled={deleting}
                  onClick={() => void confirmDelete()}
                  variant="destructive"
                >
                  {deleting ? "正在删除…" : "删除"}
                </Button>
              </div>
            </AlertDialog.Popup>
          </AlertDialog.Portal>
        </AlertDialog.Root>
      )}
    </aside>
  );
}

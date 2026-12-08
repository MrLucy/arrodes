import { ContextMenu } from "@base-ui/react/context-menu";
import { Dialog } from "@base-ui/react/dialog";
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPen,
  FolderPlus,
  Plus,
  Trash2,
} from "lucide-react";
import {
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type SubmitEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { Button } from "@/components/ui/button";

const menuItem =
  "flex cursor-default items-center gap-2 rounded px-2 py-1.5 outline-none data-highlighted:bg-foreground/10 data-highlighted:text-foreground data-disabled:opacity-50 [&_svg]:size-3.5 [&_svg]:shrink-0";

type DirectoryActions = {
  name: string;
  disabled: boolean;
  creatingNote: boolean;
  onCreateNote: () => void;
  onCreateFolder: (trigger: HTMLElement | null) => void;
};

type DirectoryMenuProps = DirectoryActions & {
  deleteAction?: {
    disabled: boolean;
    onDelete: () => void;
    focusAfterDelete: () => HTMLElement | null;
  };
  renameAction?: {
    disabled: boolean;
    onRename: () => void;
  };
  triggerProps: ComponentProps<typeof ContextMenu.Trigger> & {
    "data-drop-active"?: string;
  };
  focusTarget?: () => HTMLElement | null;
  children: ReactNode;
};

export function NoteDirectoryMenu({
  name,
  disabled,
  creatingNote,
  onCreateNote,
  onCreateFolder,
  deleteAction,
  renameAction,
  triggerProps,
  focusTarget,
  children,
}: DirectoryMenuProps) {
  const trigger = useRef<HTMLDivElement>(null);
  const menuAction = useRef<
    "create-folder" | "delete-folder" | "rename-folder" | null
  >(null);
  const returnFocus = () => focusTarget?.() ?? trigger.current;

  return (
    <ContextMenu.Root
      onOpenChange={(isOpen) => {
        if (isOpen) menuAction.current = null;
      }}
    >
      <ContextMenu.Trigger
        {...triggerProps}
        ref={trigger}
        onKeyDown={(event) => {
          if (
            event.key !== "ContextMenu" &&
            !(event.shiftKey && event.key === "F10")
          )
            return;
          event.preventDefault();
          const bounds =
            event.target instanceof HTMLElement
              ? event.target.getBoundingClientRect()
              : event.currentTarget.getBoundingClientRect();
          event.currentTarget.dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              button: 2,
              clientX: bounds.left + bounds.width / 2,
              clientY: bounds.top + Math.min(bounds.height / 2, 13),
            }),
          );
        }}
      >
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="z-30">
          <ContextMenu.Popup
            aria-label={`${name}操作`}
            className="min-w-36 rounded-md border border-border-strong bg-popover p-1 text-xs text-popover-foreground outline-none"
            finalFocus={() => {
              if (menuAction.current === "create-folder") return false;
              if (menuAction.current === "rename-folder") return false;
              if (menuAction.current === "delete-folder")
                return deleteAction?.focusAfterDelete() ?? returnFocus();
              return returnFocus();
            }}
          >
            <ContextMenu.Item
              className={menuItem}
              disabled={disabled || creatingNote}
              onClick={onCreateNote}
            >
              <Plus aria-hidden="true" />
              新建笔记
            </ContextMenu.Item>
            <ContextMenu.Item
              className={menuItem}
              disabled={disabled}
              onClick={() => {
                menuAction.current = "create-folder";
                onCreateFolder(returnFocus());
              }}
            >
              <FolderPlus aria-hidden="true" />
              新建文件夹
            </ContextMenu.Item>
            {renameAction && (
              <ContextMenu.Item
                className={menuItem}
                disabled={disabled || renameAction.disabled}
                onClick={() => {
                  menuAction.current = "rename-folder";
                  renameAction.onRename();
                }}
              >
                <FolderPen aria-hidden="true" />
                重命名
              </ContextMenu.Item>
            )}
            {deleteAction && (
              <ContextMenu.Item
                className={`${menuItem} text-destructive`}
                disabled={disabled || deleteAction.disabled}
                onClick={() => {
                  menuAction.current = "delete-folder";
                  deleteAction.onDelete();
                }}
              >
                <Trash2 aria-hidden="true" />
                删除文件夹
              </ContextMenu.Item>
            )}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

type NoteFolderRowProps = DirectoryActions & {
  deleteAction: NonNullable<DirectoryMenuProps["deleteAction"]>;
  open: boolean;
  dropTarget: Pick<
    DirectoryMenuProps["triggerProps"],
    "onDragOver" | "onDragLeave" | "onDrop" | "data-drop-active"
  >;
  onToggle: () => void;
  onRename: (name: string) => Promise<void>;
};

export function NoteFolderRow({
  name,
  open,
  disabled,
  creatingNote,
  deleteAction,
  dropTarget,
  onToggle,
  onRename,
  onCreateNote,
  onCreateFolder,
}: NoteFolderRowProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;
  const FolderIcon = open ? FolderOpen : Folder;

  useLayoutEffect(() => {
    if (editing || !restoreFocus.current) return;
    restoreFocus.current = false;
    trigger.current?.focus({ preventScroll: true });
  }, [editing]);

  function startRename() {
    if (disabled || creatingNote) return;
    setEditing(true);
  }

  function stopEditing(returnFocus: boolean) {
    restoreFocus.current = returnFocus;
    setEditing(false);
  }

  async function commitName(input: HTMLInputElement, viaBlur: boolean) {
    if (saving) return;
    const nextName = input.value.trim();
    if (!nextName || nextName === name) {
      stopEditing(!viaBlur);
      return;
    }
    setSaving(true);
    try {
      await onRename(nextName);
      // 失焦说明用户已经去操作别处，不要抢回焦点。
      stopEditing(!viaBlur);
    } catch {
      // 失败原因由笔记列表统一提示；回车时保留输入框继续改，失焦时收起。
      if (viaBlur) stopEditing(false);
    } finally {
      setSaving(false);
    }
  }

  function handleEditorKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || saving)
      return;
    if (event.key === "Escape") {
      event.preventDefault();
      stopEditing(true);
      return;
    }
    if (event.key !== "Enter") return;
    event.preventDefault();
    void commitName(event.currentTarget, false);
  }

  return (
    <NoteDirectoryMenu
      creatingNote={creatingNote}
      deleteAction={deleteAction}
      disabled={disabled}
      focusTarget={() => trigger.current}
      name={name}
      onCreateFolder={onCreateFolder}
      onCreateNote={onCreateNote}
      renameAction={{
        disabled: disabled || creatingNote,
        onRename: startRename,
      }}
      triggerProps={{
        className: "notes-list-row notes-list-directory",
        ...dropTarget,
      }}
    >
      {editing ? (
        <div className="notes-list-folder-title">
          <Chevron aria-hidden="true" className="size-3" />
          <FolderIcon aria-hidden="true" className="size-3.5" />
          <input
            aria-label={`重命名「${name}」`}
            autoComplete="off"
            autoFocus
            className="notes-list-folder-rename"
            defaultValue={name}
            maxLength={80}
            onBlur={(event) => void commitName(event.currentTarget, true)}
            onFocus={(event) => event.currentTarget.select()}
            onKeyDown={handleEditorKey}
            readOnly={saving}
          />
        </div>
      ) : (
        <button
          aria-expanded={open}
          aria-keyshortcuts="Shift+F10 F2"
          className="notes-list-folder-title"
          onClick={onToggle}
          onDoubleClick={startRename}
          onKeyDown={(event) => {
            if (event.key !== "F2") return;
            event.preventDefault();
            startRename();
          }}
          ref={trigger}
          title={`${name} · 双击重命名`}
          type="button"
        >
          <Chevron aria-hidden="true" className="size-3" />
          <FolderIcon aria-hidden="true" className="size-3.5" />
          <span className="notes-list-label">{name}</span>
        </button>
      )}
      <div className="notes-list-directory-actions">
        <Button
          aria-label={`在「${name}」下新建笔记`}
          className="size-5 rounded-sm text-muted-foreground"
          disabled={disabled || creatingNote}
          onClick={onCreateNote}
          size="icon-xs"
          title="新建笔记"
          variant="ghost"
        >
          <Plus aria-hidden="true" />
        </Button>
        <Button
          aria-label={`在「${name}」下新建文件夹`}
          className="size-5 rounded-sm text-muted-foreground"
          disabled={disabled}
          onClick={() => onCreateFolder(trigger.current)}
          size="icon-xs"
          title="新建文件夹"
          variant="ghost"
        >
          <FolderPlus aria-hidden="true" />
        </Button>
      </div>
    </NoteDirectoryMenu>
  );
}

type NewNoteFolderDialogProps = {
  location: string | null;
  onClose: () => void;
  onCreate: (name: string) => Promise<void>;
  returnFocus: () => HTMLElement | null;
};

export function NewNoteFolderDialog({
  location,
  onClose,
  onCreate,
  returnFocus,
}: NewNoteFolderDialogProps) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const errorId = useId();

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const name = String(
      new FormData(event.currentTarget).get("name") ?? "",
    ).trim();
    if (!name) {
      setError("请输入文件夹名称。");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onCreate(name);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      input.current?.focus();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog.Root
      open={location !== null}
      onOpenChange={(isOpen) => {
        if (!isOpen && !saving) {
          setError("");
          onClose();
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-overlay/60" />
        <Dialog.Popup
          className="fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-xs -translate-1/2 rounded-lg border border-border-strong bg-popover p-4 text-popover-foreground outline-none"
          finalFocus={returnFocus}
          initialFocus={input}
        >
          <Dialog.Title className="text-sm font-semibold">
            新建文件夹
          </Dialog.Title>
          <Dialog.Description className="mt-1 max-h-16 overflow-auto text-xs break-all text-muted-foreground">
            保存到 {location}
          </Dialog.Description>
          <form className="mt-4" onSubmit={(event) => void submit(event)}>
            <label className="mb-1.5 block text-sm" htmlFor={inputId}>
              文件夹名称
            </label>
            <input
              aria-describedby={error ? errorId : undefined}
              aria-invalid={Boolean(error)}
              autoComplete="off"
              className="form-control min-h-10 w-full text-base pointer-coarse:min-h-11"
              id={inputId}
              name="name"
              onChange={() => setError("")}
              readOnly={saving}
              ref={input}
              required
            />
            {error && (
              <p
                className="mt-2 text-xs text-destructive"
                id={errorId}
                role="alert"
              >
                {error}
              </p>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <Dialog.Close
                disabled={saving}
                render={<Button size="sm" variant="outline" />}
              >
                取消
              </Dialog.Close>
              <Button disabled={saving} size="sm" type="submit">
                {saving ? "创建中…" : "创建"}
              </Button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

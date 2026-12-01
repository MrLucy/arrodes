import { Dialog } from "@base-ui/react/dialog";
import { FolderPlus } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";

import { Button } from "@/components/ui/button";

import { FolderIcon } from "./folder-icon";
import { GalleryColorPicker } from "./gallery-color-picker";
import { createGalleryFolder, defaultGalleryColor } from "./library";

type NewFolderDialogProps = {
  className: string;
  disabled: boolean;
  onCreated: (folder: string) => void;
};

export function NewFolderDialog({
  className,
  disabled,
  onCreated,
}: NewFolderDialogProps) {
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [color, setColor] = useState(defaultGalleryColor);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  function changeOpen(nextOpen: boolean) {
    if (pending) return;
    if (nextOpen) {
      setName("");
      setColor(defaultGalleryColor);
      setError("");
    }
    setOpen(nextOpen);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !name.trim()) return;

    setError("");
    setPending(true);
    try {
      const created = await createGalleryFolder(name, color);
      setOpen(false);
      onCreated(created);
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "无法新建文件夹。");
      input.current?.focus();
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog.Root onOpenChange={changeOpen} open={open}>
      <span title={disabled ? "请在桌面应用中创建文件夹" : "新建文件夹"}>
        <Dialog.Trigger
          aria-label="新建文件夹"
          disabled={disabled}
          render={<Button className={className} size="sm" variant="outline" />}
        >
          <FolderPlus aria-hidden="true" />
          <span className="hidden @min-[45rem]/gallery:inline">新建文件夹</span>
        </Dialog.Trigger>
      </span>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/55" />
        <Dialog.Popup
          className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm -translate-1/2 overflow-y-auto rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-xl outline-none"
          initialFocus={input}
        >
          <Dialog.Title className="text-base font-semibold">
            新建文件夹
          </Dialog.Title>
          <form className="mt-4" onSubmit={(event) => void submit(event)}>
            <label
              className="mb-1.5 block text-sm"
              htmlFor="gallery-folder-name"
            >
              文件夹名称
            </label>
            <input
              ref={input}
              aria-describedby={error ? "gallery-folder-error" : undefined}
              aria-invalid={error ? true : undefined}
              className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/35"
              id="gallery-folder-name"
              onChange={(event) => {
                setName(event.target.value);
                setError("");
              }}
              readOnly={pending}
              required
              type="text"
              value={name}
            />
            <GalleryColorPicker
              color={color}
              disabled={pending}
              label="文件夹颜色"
              onColorChange={setColor}
              preview={
                <span className="grid size-10 place-items-center rounded-lg border border-border bg-muted/35 [&>.gallery-folder-icon]:size-6">
                  <FolderIcon color={color} />
                </span>
              }
            />
            {error && (
              <p
                className="mt-2 text-sm wrap-anywhere text-destructive"
                id="gallery-folder-error"
                role="alert"
              >
                {error}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <Dialog.Close
                disabled={pending}
                render={<Button variant="outline" />}
              >
                取消
              </Dialog.Close>
              <Button disabled={pending || !name.trim()} type="submit">
                {pending ? "正在创建…" : "新建"}
              </Button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

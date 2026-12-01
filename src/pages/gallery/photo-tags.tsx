import { Dialog } from "@base-ui/react/dialog";
import { Plus, Tag } from "lucide-react";
import { type FormEvent, useId, useRef, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { GalleryColorPicker } from "./gallery-color-picker";
import { defaultGalleryColor, savePhotoTags } from "./library";
import { type GalleryPhoto, type PhotoTag } from "./photos";

export function PhotoTags({
  onTagsChange,
  photo,
  readOnly,
}: {
  onTagsChange: (photo: GalleryPhoto, tags: PhotoTag[]) => void;
  photo: GalleryPhoto;
  readOnly: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const tags = photo.tags ?? [];
  const [open, setOpen] = useState(false);
  const [triggerId, setTriggerId] = useState<string | null>(null);
  const [editing, setEditing] = useState<PhotoTag | undefined>();
  const [name, setName] = useState("");
  const [color, setColor] = useState(defaultGalleryColor);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  function changeOpen(
    nextOpen: boolean,
    details: Dialog.Root.ChangeEventDetails,
  ) {
    if (pending) {
      details.cancel();
      return;
    }
    setError("");
    if (nextOpen) {
      const tag = tags.find(
        ({ name }) => name === details.trigger?.getAttribute("data-tag-name"),
      );
      setTriggerId(details.trigger?.id ?? null);
      setEditing(tag);
      setName(tag?.name ?? "");
      setColor(tag?.color ?? defaultGalleryColor);
    }
    setOpen(nextOpen);
  }

  async function save(nextTags: PhotoTag[]) {
    if (pending || readOnly) return;
    setPending(true);
    setError("");
    try {
      const saved = await savePhotoTags(photo, nextTags, tags);
      setOpen(false);
      onTagsChange(photo, saved);
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "无法保存图片标签。");
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const tagName = name.trim();
    if (pending || !tagName) return;
    if (
      tags.some((tag) => tag.name === tagName && tag.name !== editing?.name)
    ) {
      setError("这张图片已有同名标签。");
      input.current?.focus();
      return;
    }

    const tag = { name: tagName, color };
    void save(
      editing
        ? tags.map((existing) =>
            existing.name === editing.name ? tag : existing,
          )
        : [...tags, tag],
    );
  }

  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="border-t border-border pt-2"
    >
      <Dialog.Root onOpenChange={changeOpen} open={open} triggerId={triggerId}>
        <div className="mb-1 flex items-center justify-between">
          <h3 className="text-xs font-medium" id={`${id}-heading`}>
            标签
          </h3>
          <Dialog.Trigger
            aria-label="添加标签"
            disabled={readOnly}
            id={`${id}-add`}
            render={
              <Button
                ref={addButton}
                className="text-muted-foreground"
                size="icon-xs"
                title="添加标签"
                variant="ghost"
              />
            }
          >
            <Plus aria-hidden="true" />
          </Dialog.Trigger>
        </div>
        {tags.length ? (
          <ul className="flex flex-wrap gap-1.5">
            {tags.map((tag) => (
              <Badge
                className="min-w-0 max-w-full overflow-visible rounded-lg p-0"
                key={tag.name}
                render={<li />}
                style={{
                  backgroundColor: `color-mix(in srgb, ${tag.color} 20%, var(--background))`,
                  color: `color-mix(in srgb, ${tag.color} 30%, var(--foreground))`,
                }}
              >
                <Dialog.Trigger
                  aria-label={`编辑标签「${tag.name}」`}
                  className="h-full min-w-0 cursor-pointer truncate rounded-lg px-2 text-left focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default"
                  data-tag-name={tag.name}
                  disabled={readOnly || pending}
                  id={`${id}-tag-${encodeURIComponent(tag.name)}`}
                  title={tag.name}
                >
                  {tag.name}
                </Dialog.Trigger>
              </Badge>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground" role="status">
            暂无标签
          </p>
        )}
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/55" />
          <Dialog.Popup
            className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm -translate-1/2 overflow-y-auto rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-xl outline-none"
            finalFocus={() =>
              triggerId
                ? (document.getElementById(triggerId) ?? addButton.current)
                : addButton.current
            }
            initialFocus={input}
          >
            <Dialog.Title className="text-base font-semibold">
              {editing ? "编辑标签" : "添加标签"}
            </Dialog.Title>
            <form className="mt-4" onSubmit={submit}>
              <label className="mb-1.5 block text-sm" htmlFor={`${id}-name`}>
                标签名称
              </label>
              <input
                ref={input}
                aria-describedby={error ? `${id}-error` : undefined}
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/35"
                id={`${id}-name`}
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
                label="标签颜色"
                onColorChange={setColor}
                preview={
                  <Tag
                    aria-hidden="true"
                    className="size-8"
                    style={{ color }}
                  />
                }
              />
              {error && (
                <p
                  className="mt-2 text-sm wrap-anywhere text-destructive"
                  id={`${id}-error`}
                  role="alert"
                >
                  {error}
                </p>
              )}
              <div className="mt-5 flex justify-end gap-2">
                {editing && (
                  <Button
                    className="mr-auto"
                    disabled={pending}
                    onClick={() =>
                      void save(tags.filter((tag) => tag.name !== editing.name))
                    }
                    type="button"
                    variant="destructive"
                  >
                    移除
                  </Button>
                )}
                <Dialog.Close
                  disabled={pending}
                  render={<Button variant="outline" />}
                >
                  取消
                </Dialog.Close>
                <Button disabled={pending || !name.trim()} type="submit">
                  {pending ? "正在保存…" : "保存"}
                </Button>
              </div>
            </form>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  );
}

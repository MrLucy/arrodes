import { Dialog } from "@base-ui/react/dialog";
import { type RefObject, useMemo, useRef, useState } from "react";

import { LoadingImage } from "@/components/loading-image";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import {
  applyGalleryAnalysis,
  type GalleryAnalysisChange,
  type GalleryAnalysisDestination,
  type GalleryAnalysisPreview,
  type GalleryLibrary,
} from "./library";
import { type GalleryPhoto, type PhotoTag } from "./photos";

export type GalleryAnalysisReview = {
  preview: GalleryAnalysisPreview;
  library: GalleryLibrary;
};

type ReviewRow = {
  photo: GalleryPhoto;
  path: string;
  revision: GalleryAnalysisChange["revision"];
  existingTags: PhotoTag[];
  text: string;
  target: string;
  checked: boolean;
  error?: string;
};

const keep = "keep";
const root = "root";
const folderPrefix = "folder:";
const fieldClass =
  "w-full min-w-0 rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus-visible:border-ring disabled:opacity-60";

function tagLines(text: string) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function destinationFor(value: string): GalleryAnalysisDestination {
  if (value === keep) return { kind: "keep" };
  if (value === root) return { kind: "root" };
  return { kind: "folder", name: value.slice(folderPrefix.length) };
}

export function GalleryAnalysisReviewDialog({
  finalFocus,
  review,
  onClose,
  onApplied,
}: {
  finalFocus?: RefObject<HTMLElement | null>;
  review: GalleryAnalysisReview;
  onClose: () => void;
  onApplied: (succeeded: number, moved: number) => void;
}) {
  const { preview, library } = review;
  const photoByPath = useMemo(
    () => new Map(library.photos.map((photo) => [photo.path, photo])),
    [library.photos],
  );
  const [rows, setRows] = useState<ReviewRow[]>(() =>
    preview.suggestions.flatMap(
      ({ path, revision, tags, existingTags, folder }) => {
        const photo = photoByPath.get(path);
        if (!photo) return [];
        const targetDirectory =
          folder === null
            ? library.rootDirectory
            : library.folders.find(({ name }) => name === folder)?.directory;
        const target =
          photo.directory === targetDirectory
            ? keep
            : folder === null
              ? root
              : `${folderPrefix}${folder}`;
        return [
          {
            photo,
            path,
            revision,
            existingTags,
            target,
            text: tags.join("\n"),
            checked: target !== keep || tags.length > 0,
          },
        ];
      },
    ),
  );
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState("");
  const inFlight = useRef(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const actionable = rows.filter(
    (row) => row.text.trim() || row.target !== keep,
  );
  const chosen = actionable.filter((row) => row.checked);
  const allChecked = chosen.length === actionable.length;
  const failedCount = rows.filter((row) => row.error).length;
  const invalid = chosen.some(({ text }) =>
    tagLines(text).some(
      (tag) => Array.from(tag).length > 32 || /\p{Cc}/u.test(tag),
    ),
  );

  function updateRow(
    path: string,
    update: Partial<Pick<ReviewRow, "checked" | "text" | "target">>,
  ) {
    setRows((current) =>
      current.map((row) =>
        row.path === path ? { ...row, ...update, error: undefined } : row,
      ),
    );
  }

  async function apply() {
    if (inFlight.current || invalid || !chosen.length) return;
    inFlight.current = true;
    setApplying(true);
    setApplyError("");
    try {
      const { succeeded, moved, failures } = await applyGalleryAnalysis(
        preview.rootDirectory,
        chosen.map(({ path, revision, text, target }) => ({
          path,
          revision,
          tags: tagLines(text),
          destination: destinationFor(target),
        })),
      );
      if (succeeded) onApplied(succeeded, moved);
      if (!failures.length) {
        onClose();
        return;
      }
      const attempted = new Set(chosen.map(({ path }) => path));
      const errors = new Map(
        failures.map(({ path, message }) => [path, message]),
      );
      setRows((current) =>
        current.flatMap((row) => {
          const error = errors.get(row.path);
          return !attempted.has(row.path) || error ? [{ ...row, error }] : [];
        }),
      );
    } catch (reason) {
      setApplyError(
        typeof reason === "string" ? reason : "无法应用整理建议，请重试。",
      );
    } finally {
      inFlight.current = false;
      setApplying(false);
    }
  }

  return (
    <Dialog.Root
      onOpenChange={(open, details) => {
        if (open) return;
        if (inFlight.current) details.cancel();
        else onClose();
      }}
      open
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/55" />
        <Dialog.Popup
          className="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-3xl -translate-1/2 flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xl outline-none"
          finalFocus={finalFocus}
          initialFocus={closeButton}
        >
          <header className="shrink-0 border-b border-border px-4 py-3 sm:px-5">
            <Dialog.Title className="text-base font-semibold">
              AI 整理预览
            </Dialog.Title>
            <Dialog.Description className="mt-1 text-xs text-muted-foreground">
              勾选要应用的图片，可修改新增标签和目标文件夹。
            </Dialog.Description>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 sm:px-5">
            {preview.failures.length > 0 && (
              <details className="py-3 text-xs text-muted-foreground">
                <summary className="cursor-pointer text-destructive">
                  {preview.failures.length} 张图片分析失败
                </summary>
                <ul className="mt-2 flex flex-col gap-1.5">
                  {preview.failures.map(({ path, message }) => (
                    <li className="wrap-anywhere" key={path}>
                      {photoByPath.get(path)?.title ?? path} · {message}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {rows.length ? (
              <ul className="divide-y divide-border">
                {rows.map(
                  ({
                    path,
                    photo,
                    existingTags,
                    text,
                    target,
                    checked,
                    error,
                  }) => {
                    const current =
                      photo.directory?.slice(
                        library.rootDirectory.length + 1,
                      ) || "根目录";
                    return (
                      <li className="flex gap-3 py-3.5" key={path}>
                        <input
                          aria-label={`应用「${photo.title}」的整理建议`}
                          checked={checked}
                          className="mt-1 size-4 shrink-0 accent-foreground"
                          disabled={applying}
                          onChange={(event) =>
                            updateRow(path, { checked: event.target.checked })
                          }
                          type="checkbox"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="relative size-11 shrink-0 overflow-hidden rounded-md bg-muted">
                              <LoadingImage
                                alt=""
                                src={photo.src}
                                previewSrc={photo.previewSrc}
                                objectPosition={photo.position}
                              />
                            </div>
                            <div className="min-w-0">
                              <p
                                className="truncate text-sm font-medium"
                                title={photo.title}
                              >
                                {photo.title}
                              </p>
                              <p
                                className="truncate text-xs text-muted-foreground"
                                title={current}
                              >
                                当前位于 {current}
                              </p>
                            </div>
                          </div>
                          {existingTags.length > 0 && (
                            <div className="mt-2 flex flex-wrap items-center gap-1">
                              <span className="mr-1 text-xs text-muted-foreground">
                                已有标签
                              </span>
                              {existingTags.map(({ name }) => (
                                <Badge key={name} variant="secondary">
                                  {name}
                                </Badge>
                              ))}
                            </div>
                          )}
                          <div className="mt-2 grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                            <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">
                              新增标签（每行一个）
                              <textarea
                                className={`${fieldClass} min-h-14 resize-y`}
                                disabled={applying}
                                onChange={(event) =>
                                  updateRow(path, { text: event.target.value })
                                }
                                placeholder="暂无新增标签"
                                rows={Math.min(
                                  4,
                                  Math.max(2, text.split("\n").length),
                                )}
                                value={text}
                              />
                            </label>
                            <label className="grid min-w-0 content-start gap-1 text-xs text-muted-foreground">
                              目标文件夹
                              <select
                                className={fieldClass}
                                disabled={applying}
                                onChange={(event) =>
                                  updateRow(path, {
                                    target: event.target.value,
                                  })
                                }
                                value={target}
                              >
                                <option value={keep}>保留当前位置</option>
                                <option value={root}>根目录</option>
                                {library.folders.map(({ name }) => (
                                  <option
                                    key={name}
                                    value={`${folderPrefix}${name}`}
                                  >
                                    {name}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                          {error && (
                            <p className="mt-2 text-xs wrap-anywhere text-destructive">
                              {error}
                            </p>
                          )}
                        </div>
                      </li>
                    );
                  },
                )}
              </ul>
            ) : (
              <p className="py-5 text-sm text-muted-foreground">
                暂无可应用的整理建议。
              </p>
            )}
          </div>
          <footer className="flex shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-2 border-t border-border px-4 py-3 sm:px-5">
            {(applyError || failedCount > 0 || invalid) && (
              <p
                className="basis-full text-xs wrap-anywhere text-destructive"
                role="alert"
              >
                {invalid
                  ? "新增标签须为 1 至 32 个字符，且不得包含控制字符。"
                  : applyError ||
                    `${failedCount} 张图片未能应用，原因已标在对应图片下方。`}
              </p>
            )}
            <div className="mr-auto flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
              <span aria-live="polite">已选 {chosen.length} 张</span>
              {actionable.length > 1 && (
                <Button
                  disabled={applying}
                  onClick={() => {
                    const paths = new Set(actionable.map(({ path }) => path));
                    setRows((current) =>
                      current.map((row) =>
                        paths.has(row.path)
                          ? { ...row, checked: !allChecked }
                          : row,
                      ),
                    );
                  }}
                  size="xs"
                  variant="ghost"
                >
                  {allChecked ? "取消全选" : "全选"}
                </Button>
              )}
            </div>
            <Dialog.Close
              render={
                <Button
                  disabled={applying}
                  ref={closeButton}
                  variant="outline"
                />
              }
            >
              {rows.length ? "取消" : "关闭"}
            </Dialog.Close>
            <Button
              disabled={applying || invalid || !chosen.length}
              onClick={() => void apply()}
            >
              {applying ? "正在应用…" : "应用所选"}
            </Button>
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

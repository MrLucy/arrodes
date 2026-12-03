import { Dialog } from "@base-ui/react/dialog";
import { ChevronLeft, ChevronRight, Image, ScanSearch, X } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";

import {
  type GalleryAnalysisFailure,
  type GalleryImportMode,
  type GalleryLibrary,
  type GalleryScanPage,
  type GalleryScanPhoto,
  getGalleryScan,
  getGalleryScanThumbnail,
  importGalleryScan,
  startGalleryScan,
  stopGalleryScan,
} from "./library";

type GalleryScanDialogProps = {
  finalFocus: RefObject<HTMLButtonElement | null>;
  library: GalleryLibrary;
  onClose: () => void;
  onImported: () => void;
};

function ScanThumbnail({
  scanId,
  photo,
}: {
  scanId: number;
  photo: GalleryScanPhoto;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [thumbnail, setThumbnail] = useState<string | null>(null);

  useEffect(() => {
    const element = frame.current;
    if (!element || photo.imported) return;
    let active = true;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        void getGalleryScanThumbnail(scanId, photo.id).then(
          (result) => {
            if (active) setThumbnail(result);
          },
          () => {
            if (active) setThumbnail(null);
          },
        );
      },
      { rootMargin: "120px" },
    );
    observer.observe(element);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [scanId, photo.id, photo.imported]);

  return (
    <div
      className="relative grid aspect-square place-items-center overflow-hidden bg-muted/50 text-muted-foreground"
      ref={frame}
    >
      {thumbnail ? (
        <img
          alt=""
          className="absolute inset-0 size-full object-contain"
          decoding="async"
          draggable={false}
          src={`data:image/png;base64,${thumbnail}`}
        />
      ) : (
        <Image aria-hidden="true" className="size-6 stroke-[1.25]" />
      )}
    </div>
  );
}

function togglePhotos(
  current: ReadonlySet<number>,
  ids: number[],
  checked: boolean,
) {
  const next = new Set(current);
  for (const id of ids) {
    if (checked) next.add(id);
    else next.delete(id);
  }
  return next;
}

export function GalleryScanDialog({
  finalFocus,
  library,
  onClose,
  onImported,
}: GalleryScanDialogProps) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const importInFlight = useRef(false);
  const [scanId, setScanId] = useState<number>();
  const [run, setRun] = useState(0);
  const [scanError, setScanError] = useState("");
  const [stopping, setStopping] = useState(false);
  const [page, setPage] = useState(0);
  const [view, setView] = useState<{ page: number; result: GalleryScanPage }>();
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [mode, setMode] = useState<GalleryImportMode>("copy");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");
  const [importedCount, setImportedCount] = useState(0);
  const [failures, setFailures] = useState<GalleryAnalysisFailure[]>([]);
  const [refresh, setRefresh] = useState(0);
  const result = view?.result;
  const photos = view?.page === page ? (result?.photos ?? []) : [];
  const availableIds = photos
    .filter((photo) => !photo.imported)
    .map(({ id }) => id);
  const pageSelected =
    availableIds.length > 0 && availableIds.every((id) => selected.has(id));
  const pageCount = Math.max(
    1,
    Math.ceil((result?.total ?? 0) / (result?.pageSize ?? 1)),
  );
  const destination = library.folder ?? "画廊根目录";

  useEffect(() => {
    let active = true;
    let currentScan: number | undefined;
    function discard(id: number) {
      void stopGalleryScan(id, true).catch(console.error);
    }
    const timer = window.setTimeout(() => {
      void startGalleryScan().then(
        (id) => {
          currentScan = id;
          if (active) setScanId(id);
          else discard(id);
        },
        (reason: unknown) => {
          if (active)
            setScanError(
              typeof reason === "string" ? reason : "无法启动磁盘扫描。",
            );
        },
      );
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
      if (currentScan !== undefined) discard(currentScan);
    };
  }, [run]);

  useEffect(() => {
    if (scanId === undefined) return;
    let active = true;
    let timer: number;
    function load(id: number) {
      void getGalleryScan(id, page).then(
        (next) => {
          if (!active) return;
          setView({ page, result: next });
          if (!next.done) timer = window.setTimeout(() => load(id), 650);
        },
        (reason: unknown) => {
          if (active)
            setScanError(
              typeof reason === "string" ? reason : "无法读取扫描结果。",
            );
        },
      );
    }
    load(scanId);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [scanId, page, refresh]);

  function retryScan() {
    setScanId(undefined);
    setScanError("");
    setStopping(false);
    setView(undefined);
    setSelected(new Set());
    setPage(0);
    setRun((current) => current + 1);
  }

  function changePage(next: number) {
    scrollArea.current?.scrollTo({ top: 0 });
    setPage(next);
  }

  async function stopScan() {
    if (scanId === undefined) return;
    setStopping(true);
    try {
      await stopGalleryScan(scanId, false);
    } catch (reason) {
      setScanError(typeof reason === "string" ? reason : "无法停止扫描。");
      setStopping(false);
    }
  }

  async function importSelected() {
    if (scanId === undefined || importInFlight.current || !selected.size)
      return;
    importInFlight.current = true;
    setImporting(true);
    setImportError("");
    setFailures([]);
    try {
      const report = await importGalleryScan(
        scanId,
        [...selected],
        mode,
        library,
      );
      setFailures(report.failures);
      if (report.imported.length) {
        setImportedCount((current) => current + report.imported.length);
        setSelected((current) => togglePhotos(current, report.imported, false));
        setRefresh((current) => current + 1);
        onImported();
      }
    } catch (reason) {
      setImportError(
        typeof reason === "string" ? reason : "无法导入所选图片。",
      );
    } finally {
      importInFlight.current = false;
      setImporting(false);
    }
  }

  return (
    <Dialog.Root
      onOpenChange={(open, details) => {
        if (open) return;
        if (importInFlight.current) details.cancel();
        else onClose();
      }}
      open
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/55" />
        <Dialog.Popup
          className="fixed top-1/2 left-1/2 z-50 flex h-[calc(100dvh-3rem)] max-h-176 w-[calc(100%-2rem)] max-w-4xl -translate-1/2 flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xl outline-none"
          finalFocus={finalFocus}
          initialFocus={closeButton}
        >
          <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4">
            <div className="min-w-0">
              <Dialog.Title className="text-base font-semibold">
                扫描磁盘图片
              </Dialog.Title>
              <Dialog.Description
                className="mt-1 truncate text-xs text-muted-foreground"
                title={library.directory}
              >
                导入到「{destination}」
              </Dialog.Description>
            </div>
            <Dialog.Close
              aria-label="关闭磁盘扫描"
              disabled={importing}
              ref={closeButton}
              render={<Button size="icon-sm" variant="ghost" />}
              title="关闭"
            >
              <X aria-hidden="true" />
            </Dialog.Close>
          </header>

          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span role="status">
                {scanError
                  ? "扫描出错"
                  : result?.done
                    ? stopping
                      ? "扫描已停止"
                      : "扫描完成"
                    : stopping
                      ? "正在停止扫描…"
                      : "正在扫描磁盘…"}
              </span>
              {result && (
                <span className="tabular-nums">
                  找到 {result.total} 张
                  {result.skipped > 0 &&
                    ` · 跳过 ${result.skipped} 个无法读取的项目`}
                </span>
              )}
            </div>
            {scanError ? (
              <Button
                disabled={importing}
                onClick={retryScan}
                size="xs"
                variant="outline"
              >
                重新扫描
              </Button>
            ) : (
              scanId !== undefined &&
              !result?.done && (
                <Button
                  disabled={stopping}
                  onClick={() => void stopScan()}
                  size="xs"
                  variant="outline"
                >
                  停止扫描
                </Button>
              )
            )}
          </div>

          <div
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-3"
            ref={scrollArea}
          >
            {scanError && (
              <p
                className="mb-3 text-sm wrap-anywhere text-destructive"
                role="alert"
              >
                {scanError}
              </p>
            )}
            {photos.length > 0 ? (
              <ul className="grid grid-cols-3 gap-2 @container sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
                {photos.map((photo) => (
                  <li key={photo.id}>
                    <label
                      aria-disabled={photo.imported || importing}
                      className="relative block cursor-pointer overflow-hidden rounded-lg border border-border bg-background has-checked:border-ring has-checked:ring-1 has-checked:ring-ring has-focus-visible:ring-2 has-focus-visible:ring-ring aria-disabled:cursor-default"
                    >
                      {scanId !== undefined && (
                        <ScanThumbnail photo={photo} scanId={scanId} />
                      )}
                      <input
                        aria-label={`选择「${photo.filename}」`}
                        checked={selected.has(photo.id) && !photo.imported}
                        className="absolute top-2 left-2 size-4 cursor-pointer accent-primary disabled:cursor-default"
                        disabled={importing || photo.imported}
                        onChange={(event) =>
                          setSelected((current) =>
                            togglePhotos(
                              current,
                              [photo.id],
                              event.target.checked,
                            ),
                          )
                        }
                        type="checkbox"
                      />
                      {photo.imported && (
                        <span className="absolute top-2 right-2 rounded bg-background/90 px-1.5 py-0.5 text-[0.65rem]">
                          已导入
                        </span>
                      )}
                      <span
                        className="block truncate px-2 pt-1.5 text-xs font-medium"
                        title={photo.filename}
                      >
                        {photo.filename}
                      </span>
                      <span
                        className="block truncate px-2 pb-2 text-[0.65rem] text-muted-foreground"
                        dir="rtl"
                        title={photo.path}
                      >
                        <bdi>{photo.path}</bdi>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : (
              !scanError && (
                <div className="grid h-full min-h-30 content-center justify-items-center gap-2 text-sm text-muted-foreground">
                  <ScanSearch
                    aria-hidden="true"
                    className="size-7 stroke-[1.25]"
                  />
                  {result?.done && !result.total
                    ? "未找到可导入的图片"
                    : "正在加载扫描结果…"}
                </div>
              )
            )}
          </div>

          <footer className="shrink-0 border-t border-border px-5 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <div className="flex items-center gap-2">
                <Button
                  disabled={importing || !availableIds.length}
                  onClick={() =>
                    setSelected((current) =>
                      togglePhotos(current, availableIds, !pageSelected),
                    )
                  }
                  size="xs"
                  variant="ghost"
                >
                  {pageSelected ? "取消选中本页" : "选中本页"}
                </Button>
                {selected.size > 0 && (
                  <Button
                    disabled={importing}
                    onClick={() => setSelected(new Set())}
                    size="xs"
                    variant="ghost"
                  >
                    清空选择
                  </Button>
                )}
                <span className="tabular-nums">已选 {selected.size} 张</span>
              </div>
              <div
                aria-label="扫描结果分页"
                className="flex items-center gap-1.5"
                role="group"
              >
                <Button
                  aria-label="上一页"
                  disabled={page === 0}
                  onClick={() => changePage(page - 1)}
                  size="icon-xs"
                  variant="ghost"
                >
                  <ChevronLeft aria-hidden="true" />
                </Button>
                <span className="tabular-nums">
                  {page + 1} / {pageCount}
                </span>
                <Button
                  aria-label="下一页"
                  disabled={page + 1 >= pageCount}
                  onClick={() => changePage(page + 1)}
                  size="icon-xs"
                  variant="ghost"
                >
                  <ChevronRight aria-hidden="true" />
                </Button>
              </div>
            </div>
            {(importError || importedCount > 0 || failures.length > 0) && (
              <div className="mt-2 space-y-1 text-xs">
                {importError && (
                  <p className="wrap-anywhere text-destructive" role="alert">
                    {importError}
                  </p>
                )}
                {importedCount > 0 && (
                  <p className="text-muted-foreground" role="status">
                    已导入 {importedCount} 张图片
                  </p>
                )}
                {failures.length > 0 && (
                  <details>
                    <summary className="cursor-pointer text-destructive">
                      {failures.length} 张导入失败
                    </summary>
                    <ul className="mt-1.5 max-h-24 space-y-1 overflow-y-auto text-muted-foreground">
                      {failures.map(({ path, message }) => (
                        <li className="wrap-anywhere" key={path}>
                          {path} · {message}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            )}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <fieldset
                className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs"
                disabled={importing}
              >
                <legend className="sr-only">导入方式</legend>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    checked={mode === "copy"}
                    className="size-3.5 accent-primary"
                    name="gallery-import-mode"
                    onChange={() => setMode("copy")}
                    type="radio"
                  />
                  复制
                  <span className="text-muted-foreground">· 保留原文件</span>
                </label>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    checked={mode === "move"}
                    className="size-3.5 accent-primary"
                    name="gallery-import-mode"
                    onChange={() => setMode("move")}
                    type="radio"
                  />
                  移动
                  <span className="text-muted-foreground">
                    · 成功后移除原文件
                  </span>
                </label>
              </fieldset>
              <Button
                className="ml-auto"
                disabled={importing || scanId === undefined || !selected.size}
                onClick={() => void importSelected()}
                variant={mode === "move" ? "destructive" : "default"}
              >
                {importing
                  ? "正在导入…"
                  : `${mode === "copy" ? "复制" : "移动"}所选图片`}
              </Button>
            </div>
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

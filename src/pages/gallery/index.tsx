import "./gallery.css";

import { listen } from "@tauri-apps/api/event";
import {
  Grid2X2,
  Images,
  LayoutPanelTop,
  Minus,
  Plus,
  RefreshCw,
  Search,
  SquareCheckBig,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";

import { Button } from "@/components/ui/button";
import { ImageGallery } from "@/components/ui/image-gallery";

import { GalleryAIButton } from "./gallery-ai-button";
import {
  type GalleryAnalysisReview,
  GalleryAnalysisReviewDialog,
} from "./gallery-analysis-review";
import {
  GalleryFilterButton,
  GallerySortButton,
} from "./gallery-filter-controls";
import { GalleryFolders } from "./gallery-folders";
import {
  defaultGalleryFilters,
  galleryFilterCount,
  type GallerySort,
  galleryTagOptions,
  queryGalleryPhotos,
} from "./gallery-query";
import {
  analyzeGalleryFolder,
  type GalleryAnalysisProgress,
  type GalleryFolder,
  type GalleryLibrary,
  isBrowserGallery,
  loadGalleryLibrary,
  moveGalleryImage,
  readGalleryRemovals,
  readRemovedPhotos,
} from "./library";
import { NewFolderDialog } from "./new-folder-dialog";
import { DeletePhotoDialog } from "./photo-dialogs";
import { type GalleryPhoto, type PhotoTag } from "./photos";
import { GalleryPreview } from "./preview";
import { usePhotoDrag } from "./use-photo-drag";

const thumbnailSizes = [132, 176, 224];
const emptyFolders: readonly GalleryFolder[] = [];
const toolGroup =
  "flex h-8 shrink-0 items-center rounded-lg border border-border bg-muted/25 px-px @lg/gallery:h-9";
const toolButton =
  "size-7 rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground @lg/gallery:size-8 [&_svg]:stroke-[1.5]";

function photoKey(photo: GalleryPhoto) {
  return photo.uploaded ? photo.path : photo.filename;
}

export function GalleryPage() {
  const [thumbnailIndex, setThumbnailIndex] = useState(1);
  const [layout, setLayout] = useState<"justified" | "grid">("justified");
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState(defaultGalleryFilters);
  const [sort, setSort] = useState<GallerySort>("default");
  const [preview, setPreview] = useState<{
    src: string;
    order: string[];
  } | null>(null);
  const [library, setLibrary] = useState<GalleryLibrary | null>(null);
  const [loading, setLoading] = useState(!isBrowserGallery);
  const [loadError, setLoadError] = useState("");
  const [request, setRequest] = useState<{ folder: string | null }>({
    folder: null,
  });
  const [removedPhotos, setRemovedPhotos] = useState(
    new Map<string, string[]>(),
  );
  const [photoToDelete, setPhotoToDelete] = useState<GalleryPhoto | null>(null);
  const [moving, setMoving] = useState(false);
  const [moveFeedback, setMoveFeedback] = useState<{
    text: string;
    error?: boolean;
  }>();
  const [analysis, setAnalysis] = useState<GalleryAnalysisProgress | null>(
    null,
  );
  const [analysisError, setAnalysisError] = useState("");
  const [analysisSummary, setAnalysisSummary] = useState<{
    succeeded: number;
    moved: number;
  } | null>(null);
  const [analysisReview, setAnalysisReview] =
    useState<GalleryAnalysisReview | null>(null);
  const [analysisSelection, setAnalysisSelection] =
    useState<ReadonlySet<string> | null>(null);
  const analyzing = useRef(false);
  const pendingMove = useRef(false);
  const deleteTrigger = useRef<HTMLButtonElement>(null);
  const previewTrigger = useRef<HTMLButtonElement>(null);
  const galleryTitle = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const hasCriteria = Boolean(query.trim() || galleryFilterCount(filters));
  const folders = library?.folders ?? emptyFolders;
  const selectedFolder =
    loading || loadError || !library
      ? request.folder
      : (library.folder ?? null);
  const availablePhotos = useMemo(
    () =>
      (loading ? [] : (library?.photos ?? [])).filter(
        (photo) =>
          !removedPhotos.get(photo.removedKey)?.includes(photoKey(photo)),
      ),
    [library, loading, removedPhotos],
  );
  const analysisPhotos = availablePhotos.filter((photo) =>
    analysisSelection
      ? analysisSelection.has(photo.src)
      : photo.directory === library?.directory,
  );
  const photos = useMemo(
    () => queryGalleryPhotos(availablePhotos, query, filters, sort),
    [availablePhotos, query, filters, sort],
  );
  const tagOptions = useMemo(
    () => galleryTagOptions(availablePhotos),
    [availablePhotos],
  );
  const canMove =
    !isBrowserGallery &&
    !loading &&
    !loadError &&
    !moving &&
    !analysis &&
    !analysisSelection;
  const moveTargets =
    canMove && library
      ? [
          { folder: null, label: "根目录", directory: library.rootDirectory },
          ...folders.map(({ name, directory }) => ({
            folder: name,
            label: name,
            directory,
          })),
        ]
      : [];
  const targetsForPhoto = (photo: GalleryPhoto) =>
    moveTargets.filter(({ directory }) => directory !== photo.directory);
  const drag = usePhotoDrag(
    (photo, folder, trigger) => void movePhoto(photo, folder, trigger),
  );

  const previewOrder = preview?.order;
  const previewPhotos = useMemo(() => {
    if (!previewOrder) return [];
    const bySource = new Map(
      availablePhotos.map((photo) => [photo.src, photo]),
    );
    return previewOrder.flatMap((src) => {
      const photo = bySource.get(src);
      return photo ? [photo] : [];
    });
  }, [availablePhotos, previewOrder]);
  const previewIndex = previewPhotos.findIndex(
    (photo) => photo.src === preview?.src,
  );
  const previewOpen = previewIndex >= 0;

  useEffect(() => {
    if (isBrowserGallery) return;
    let active = true;
    void loadGalleryLibrary(request.folder)
      .then((result) => {
        if (!active) return;
        setLoadError("");
        setRemovedPhotos(readGalleryRemovals(result.photos));
        setLibrary(result);
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setLoadError(
          typeof reason === "string" ? reason : "无法读取画廊目录。",
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [request]);

  useEffect(() => {
    if (isBrowserGallery) return;
    const subscriptions = [
      listen(
        "gallery:images-changed",
        () => setRequest((current) => ({ folder: current.folder })),
        { target: "main" },
      ),
      listen<string>(
        "gallery:upload-analysis-failed",
        ({ payload }) => setAnalysisError(payload),
        { target: "main" },
      ),
    ];
    for (const subscription of subscriptions) {
      void subscription.catch(console.error);
    }
    return () => {
      for (const subscription of subscriptions) {
        void subscription.then((unlisten) => unlisten()).catch(console.error);
      }
    };
  }, []);

  function requestGallery(folder: string | null) {
    drag.cancel();
    setMoveFeedback(undefined);
    setAnalysisError("");
    setAnalysisSummary(null);
    setAnalysisSelection(null);
    setLoading(true);
    setLoadError("");
    setRequest({ folder });
  }

  async function movePhoto(
    photo: GalleryPhoto,
    folder: string | null,
    trigger: HTMLButtonElement,
  ) {
    if (
      !targetsForPhoto(photo).some((target) => target.folder === folder) ||
      pendingMove.current ||
      analyzing.current
    )
      return;
    pendingMove.current = true;
    setMoving(true);
    setMoveFeedback(undefined);
    try {
      await moveGalleryImage(photo.path, folder);
      if (document.activeElement === trigger) {
        galleryTitle.current?.focus({ preventScroll: true });
      }
      setLibrary(
        (current) =>
          current && {
            ...current,
            photos: current.photos.filter((item) => item.path !== photo.path),
          },
      );
      setRequest((current) => ({ folder: current.folder }));
      setMoveFeedback({ text: `图片已移动到「${folder ?? "根目录"}」。` });
    } catch (reason) {
      setMoveFeedback({
        text: typeof reason === "string" ? reason : "无法移动图片，请重试。",
        error: true,
      });
    } finally {
      pendingMove.current = false;
      setMoving(false);
    }
  }

  async function analyzeFolder(modelId: number) {
    if (
      !library ||
      !analysisPhotos.length ||
      pendingMove.current ||
      analyzing.current
    )
      return;
    analyzing.current = true;
    drag.cancel();
    setMoveFeedback(undefined);
    setAnalysisError("");
    setAnalysisSummary(null);
    setAnalysis({ done: 0, total: analysisPhotos.length });
    try {
      const result = await analyzeGalleryFolder(
        library,
        analysisPhotos,
        modelId,
        Boolean(analysisSelection),
        (progress) => {
          if (analyzing.current) setAnalysis(progress);
        },
      );
      setAnalysisSelection(null);
      setAnalysisReview({ preview: result, library });
    } catch (reason) {
      setAnalysisError(
        typeof reason === "string" ? reason : "无法分析图片，请重试。",
      );
    } finally {
      analyzing.current = false;
      setAnalysis(null);
    }
  }

  function toggleAnalysisPhoto(photo: GalleryPhoto) {
    setAnalysisSelection((current) => {
      if (!current) return null;
      const next = new Set(current);
      if (!next.delete(photo.src)) next.add(photo.src);
      return next;
    });
  }

  useLayoutEffect(() => {
    const trigger = previewTrigger.current;
    if (!previewOpen && trigger) {
      const target = trigger.isConnected ? trigger : galleryTitle.current;
      target?.focus({ preventScroll: true });
      previewTrigger.current = null;
    }
  }, [previewOpen]);

  useLayoutEffect(() => {
    const trigger = deleteTrigger.current;
    if (!photoToDelete && trigger) {
      const target = trigger.isConnected ? trigger : galleryTitle.current;
      target?.focus({ preventScroll: true });
      deleteTrigger.current = null;
    }
  }, [photoToDelete]);

  function removePhoto(photo: GalleryPhoto) {
    const { removedKey } = photo;
    const next = [
      ...new Set([
        ...(removedPhotos.get(removedKey) ?? []),
        ...readRemovedPhotos(removedKey),
        photoKey(photo),
      ]),
    ];
    setRemovedPhotos((current) => new Map(current).set(removedKey, next));
    setPhotoToDelete(null);

    try {
      localStorage.setItem(removedKey, JSON.stringify(next));
    } catch {
      // The gallery can still remove the photo for this session.
    }
  }

  function updatePhotoTags(photo: GalleryPhoto, tags: PhotoTag[]) {
    setLibrary(
      (current) =>
        current && {
          ...current,
          photos: current.photos.map((item) =>
            item.src === photo.src ? { ...item, tags } : item,
          ),
        },
    );
    setRequest((current) => ({ folder: current.folder }));
  }

  return (
    <main
      aria-labelledby="gallery-title"
      className="@container/gallery relative flex h-dvh min-w-0 flex-col bg-background"
      onClickCapture={drag.suppressPreview}
    >
      <div className="flex min-h-0 flex-1 flex-col" inert={previewOpen}>
        <header className="gallery-inset flex shrink-0 flex-col gap-2 pt-4 pb-2 @min-[40rem]/gallery:flex-row @min-[40rem]/gallery:items-center @min-[40rem]/gallery:gap-4 @min-[40rem]/gallery:pt-6">
          <div className="flex min-w-0 flex-1 items-center gap-2 @lg/gallery:gap-3 @min-[40rem]/gallery:gap-4">
            <h1
              ref={galleryTitle}
              className="shrink-0 text-2xl/8 font-medium whitespace-nowrap @lg/gallery:text-[28px]/9"
              id="gallery-title"
              tabIndex={-1}
            >
              画廊
            </h1>

            <div className="flex h-8 min-w-0 flex-1 items-center gap-1 rounded-lg border border-border bg-muted/25 px-2 text-muted-foreground focus-within:border-ring @lg/gallery:h-9 @lg/gallery:gap-2 @lg/gallery:pr-1 @lg/gallery:pl-3 @min-[40rem]/gallery:max-w-80">
              <Search
                aria-hidden="true"
                className="size-4 shrink-0 stroke-[1.5]"
              />
              <input
                ref={searchInput}
                aria-label="搜索标题、文件名或标签"
                className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索"
                type="search"
                value={query}
              />
              {query && (
                <Button
                  aria-label="清除搜索"
                  className="size-6 rounded-md text-muted-foreground transition-colors @lg/gallery:size-7 [&_svg]:stroke-[1.5]"
                  onClick={() => {
                    setQuery("");
                    searchInput.current?.focus();
                  }}
                  size="icon-sm"
                  title="清除搜索"
                  variant="ghost"
                >
                  <X aria-hidden="true" />
                </Button>
              )}
            </div>

            <div aria-label="筛选和排序" className={toolGroup} role="group">
              <GalleryFilterButton
                className={toolButton}
                filters={filters}
                onChange={setFilters}
                tags={tagOptions}
              />
              <GallerySortButton
                className={toolButton}
                onChange={setSort}
                value={sort}
              />
            </div>
          </div>

          <div className="flex shrink-0 items-center justify-between gap-2 @min-[40rem]/gallery:gap-3">
            <div className="flex shrink-0 items-center gap-1 @lg/gallery:gap-2">
              <div aria-label="缩略图大小" className={toolGroup} role="group">
                <Button
                  aria-label="缩小缩略图"
                  className={toolButton}
                  disabled={thumbnailIndex === 0}
                  onClick={() => setThumbnailIndex(thumbnailIndex - 1)}
                  size="icon-sm"
                  title="缩小缩略图"
                  variant="ghost"
                >
                  <Minus aria-hidden="true" />
                </Button>
                <Button
                  aria-label="放大缩略图"
                  className={toolButton}
                  disabled={thumbnailIndex === thumbnailSizes.length - 1}
                  onClick={() => setThumbnailIndex(thumbnailIndex + 1)}
                  size="icon-sm"
                  title="放大缩略图"
                  variant="ghost"
                >
                  <Plus aria-hidden="true" />
                </Button>
              </div>

              <div aria-label="图片布局" className={toolGroup} role="group">
                <Button
                  aria-label="拼贴视图"
                  aria-pressed={layout === "justified"}
                  className={toolButton}
                  onClick={() => setLayout("justified")}
                  size="icon-sm"
                  title="拼贴视图"
                  variant="ghost"
                >
                  <LayoutPanelTop aria-hidden="true" />
                </Button>
                <Button
                  aria-label="网格视图"
                  aria-pressed={layout === "grid"}
                  className={toolButton}
                  onClick={() => setLayout("grid")}
                  size="icon-sm"
                  title="网格视图"
                  variant="ghost"
                >
                  <Grid2X2 aria-hidden="true" />
                </Button>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {!isBrowserGallery && (
                <Button
                  aria-label="刷新画廊"
                  className={toolButton}
                  disabled={loading}
                  onClick={() => requestGallery(selectedFolder)}
                  size="icon-sm"
                  title="刷新画廊"
                  variant="ghost"
                >
                  <RefreshCw aria-hidden="true" />
                </Button>
              )}
              {!isBrowserGallery && (
                <Button
                  aria-label="选择要分析的图片"
                  aria-pressed={Boolean(analysisSelection)}
                  className={toolButton}
                  disabled={Boolean(
                    loading ||
                    loadError ||
                    moving ||
                    analysis ||
                    !availablePhotos.length,
                  )}
                  onClick={() => {
                    drag.cancel();
                    setAnalysisSelection((current) =>
                      current ? null : new Set(),
                    );
                  }}
                  size="icon-sm"
                  title="选择要分析的图片"
                  variant="ghost"
                >
                  <SquareCheckBig aria-hidden="true" />
                </Button>
              )}
              {!analysisSelection && (
                <GalleryAIButton
                  analyzing={Boolean(analysis)}
                  className={toolButton}
                  desktop={!isBrowserGallery}
                  disabled={Boolean(
                    loading || loadError || moving || !analysisPhotos.length,
                  )}
                  onAnalyze={(modelId) => void analyzeFolder(modelId)}
                  onError={setAnalysisError}
                />
              )}
              <NewFolderDialog
                className="h-8 min-w-8 gap-2 rounded-lg border-border bg-accent px-1 text-foreground transition-colors hover:bg-muted @lg/gallery:h-9 @lg/gallery:min-w-9 @min-[45rem]/gallery:px-3 [&_svg]:stroke-[1.5]"
                disabled={isBrowserGallery}
                onCreated={requestGallery}
              />
            </div>
          </div>
        </header>

        <GalleryFolders
          dropEnabled={Boolean(canMove)}
          dropFolder={drag.dropFolder}
          dropSourceDirectory={drag.photo?.directory}
          folders={folders}
          onSelect={(folder) => {
            if (folder !== selectedFolder) requestGallery(folder);
          }}
          rootDirectory={library?.rootDirectory}
          selectedFolder={selectedFolder}
          summary={
            loading
              ? "正在读取目录…"
              : loadError
                ? "目录读取失败"
                : hasCriteria
                  ? `${photos.length} / ${availablePhotos.length} 张图片`
                  : `${photos.length} 张图片`
          }
        />

        {analysisSelection && (
          <div className="gallery-inset flex shrink-0 flex-wrap items-center justify-between gap-2 pt-2">
            <p aria-live="polite" className="text-xs text-muted-foreground">
              {analysisPhotos.length
                ? `已选 ${analysisPhotos.length} 张图片`
                : "选择要分析的图片"}
            </p>
            <GalleryAIButton
              analyzing={Boolean(analysis)}
              className=""
              desktop
              disabled={Boolean(
                loading || loadError || moving || !analysisPhotos.length,
              )}
              onAnalyze={(modelId) => void analyzeFolder(modelId)}
              onError={setAnalysisError}
              selected
            />
          </div>
        )}

        {analysis && (
          <div className="gallery-inset flex shrink-0 items-center gap-3 pt-2">
            <span className="text-xs text-muted-foreground tabular-nums">
              正在分析 {analysis.done} / {analysis.total}
            </span>
            <progress
              aria-label="AI 图片分析进度"
              className="gallery-analysis-progress h-1 min-w-0 flex-1"
              max={analysis.total}
              value={analysis.done}
            />
          </div>
        )}

        {(moving || moveFeedback) && (
          <p
            className={`gallery-inset shrink-0 pt-2 text-xs/4 wrap-anywhere ${moveFeedback?.error ? "text-destructive" : "text-muted-foreground"}`}
            role={moveFeedback?.error ? "alert" : "status"}
          >
            {moving ? "正在移动图片…" : moveFeedback?.text}
          </p>
        )}

        {!analysis && analysisError && (
          <p
            className="gallery-inset shrink-0 pt-2 text-xs/4 wrap-anywhere text-destructive"
            role="alert"
          >
            {analysisError}
          </p>
        )}

        {analysisSummary && (
          <p
            className="gallery-inset shrink-0 pt-2 text-xs text-muted-foreground"
            role="status"
          >
            已应用 {analysisSummary.succeeded} 张图片的整理建议
            {analysisSummary.moved ? `，移动 ${analysisSummary.moved} 张` : ""}
            。
          </p>
        )}

        <div
          aria-busy={loading}
          className="gallery-inset min-h-0 flex-1 overflow-y-auto pt-3 pb-4 @lg/gallery:pb-6"
        >
          {loadError ? (
            <div className="grid h-full place-content-center justify-items-center gap-2 text-center text-sm">
              <p className="wrap-anywhere text-muted-foreground" role="alert">
                {loadError}
              </p>
              <Link className="underline underline-offset-4" to="/settings">
                管理存储目录
              </Link>
            </div>
          ) : photos.length ? (
            <ImageGallery
              images={photos}
              layout={layout}
              move={
                isBrowserGallery
                  ? undefined
                  : {
                      targets: targetsForPhoto,
                      onSelect: (photo, folder, trigger) =>
                        void movePhoto(photo, folder, trigger),
                      onPointerDown: (event, photo) =>
                        drag.start(
                          event,
                          photo,
                          targetsForPhoto(photo).length > 0,
                        ),
                    }
              }
              onImageAction={(action, image, trigger) => {
                if (action === "preview") {
                  previewTrigger.current = trigger;
                  setPreview({
                    src: image.src,
                    order: photos.map(({ src }) => src),
                  });
                  return;
                }

                deleteTrigger.current = trigger;
                setPhotoToDelete(image);
              }}
              selection={
                analysisSelection
                  ? {
                      disabled: Boolean(analysis),
                      selected: analysisSelection,
                      onToggle: toggleAnalysisPhoto,
                    }
                  : undefined
              }
              thumbnailSize={thumbnailSizes[thumbnailIndex]}
            />
          ) : (
            <div className="grid min-h-full place-content-center justify-items-center gap-3 py-4 text-center text-sm text-muted-foreground">
              {!loading && (
                <Images aria-hidden="true" className="size-6 stroke-[1.5]" />
              )}
              <p>
                {loading
                  ? "正在读取图片…"
                  : availablePhotos.length
                    ? "没有匹配的图片"
                    : isBrowserGallery
                      ? "请在桌面应用中查看画廊"
                      : selectedFolder
                        ? "此文件夹暂无图片"
                        : "画廊暂无图片"}
              </p>
              {!loading && availablePhotos.length > 0 && hasCriteria && (
                <Button
                  onClick={() => {
                    setQuery("");
                    setFilters(defaultGalleryFilters);
                    searchInput.current?.focus();
                  }}
                  size="sm"
                  variant="outline"
                >
                  清除搜索与筛选
                </Button>
              )}
              {!isBrowserGallery && !loading && !availablePhotos.length && (
                <Link
                  className="text-foreground underline underline-offset-4"
                  to="/settings"
                >
                  查看存储目录
                </Link>
              )}
            </div>
          )}
        </div>
      </div>

      {drag.photo && (
        <img
          alt=""
          className="gallery-drag-thumbnail"
          draggable={false}
          ref={drag.attachThumbnail}
          src={drag.photo.src}
          style={{ objectPosition: drag.photo.position }}
        />
      )}

      {previewOpen && preview && (
        <GalleryPreview
          index={previewIndex}
          onClose={() => setPreview(null)}
          onSelect={(index) =>
            setPreview({ ...preview, src: previewPhotos[index].src })
          }
          onTagsChange={updatePhotoTags}
          photos={previewPhotos}
          tagsReadOnly={Boolean(analysis)}
        />
      )}
      {photoToDelete && (
        <DeletePhotoDialog
          onClose={() => setPhotoToDelete(null)}
          onDelete={() => removePhoto(photoToDelete)}
          photo={photoToDelete}
        />
      )}
      {analysisReview && (
        <GalleryAnalysisReviewDialog
          finalFocus={previewOpen ? undefined : galleryTitle}
          onApplied={(succeeded, moved) => {
            setAnalysisSummary((current) => ({
              succeeded: (current?.succeeded ?? 0) + succeeded,
              moved: (current?.moved ?? 0) + moved,
            }));
            setRequest((current) => ({ folder: current.folder }));
          }}
          onClose={() => setAnalysisReview(null)}
          review={analysisReview}
        />
      )}
    </main>
  );
}

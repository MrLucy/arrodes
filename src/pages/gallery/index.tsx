import "./gallery.css";

import { listen } from "@tauri-apps/api/event";
import {
  Ellipsis,
  Grid2X2,
  HardDriveDownload,
  Images,
  LayoutPanelTop,
  Minus,
  Plus,
  RefreshCw,
  Search,
  SquareCheckBig,
  Trash2,
  X,
} from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Link,
  useLocation,
  useNavigationType,
  useSearchParams,
} from "react-router";

import { Button } from "@/components/ui/button";
import { ImageGallery } from "@/components/ui/image-gallery";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  useRememberWorkspaceJump,
  workspaceRoute,
} from "@/lib/workspace-navigation";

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
import { GalleryScanDialog } from "./gallery-scan-dialog";
import {
  analyzeGalleryFolder,
  deleteGalleryImages,
  type GalleryAnalysisProgress,
  type GalleryFolder,
  type GalleryLibrary,
  isBrowserGallery,
  listGalleryWallpaperDisplays,
  loadGalleryLibrary,
  moveGalleryImage,
  readGalleryRemovals,
  readRemovedPhotos,
  setGalleryWallpaper,
  supportsGalleryWallpaper,
  type WallpaperDisplay,
  wallpaperDisplayLabel,
} from "./library";
import { NewFolderDialog } from "./new-folder-dialog";
import { DeletePhotosDialog } from "./photo-dialogs";
import { type GalleryPhoto, type PhotoTag } from "./photos";
import { GalleryPreview } from "./preview";
import { usePhotoDrag } from "./use-photo-drag";

const thumbnailSizes = [132, 176, 224];
const emptyFolders: readonly GalleryFolder[] = [];
const toolGroup =
  "flex h-7 shrink-0 items-center rounded-lg border border-border bg-muted/25 px-px";
const toolControl =
  "h-6 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground [&_svg]:stroke-[1.5]";
const toolButton = `${toolControl} size-6`;

function photoKey(photo: GalleryPhoto) {
  return photo.uploaded ? photo.path : photo.filename;
}

export function GalleryPage() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const [params] = useSearchParams();
  const linkedFolder = params.get("folder");
  const linkedPhoto = params.get("photo") ?? undefined;
  const lastLocation = useRef(location.key);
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
  const [scanOpen, setScanOpen] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [request, setRequest] = useState<{
    folder: string | null;
    photo?: string;
  }>({
    folder: linkedFolder,
    photo: linkedPhoto,
  });
  const [removedPhotos, setRemovedPhotos] = useState(
    new Map<string, string[]>(),
  );
  const [photosToDelete, setPhotosToDelete] = useState<
    readonly GalleryPhoto[] | null
  >(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [moving, setMoving] = useState(false);
  const [moveFeedback, setMoveFeedback] = useState<{
    text: string;
    error?: boolean;
  }>();
  const [settingWallpaper, setSettingWallpaper] = useState(false);
  const [wallpaperFeedback, setWallpaperFeedback] = useState<{
    text: string;
    error?: boolean;
  }>();
  const [wallpaperDisplays, setWallpaperDisplays] = useState<
    WallpaperDisplay[]
  >([]);
  const [analysis, setAnalysis] = useState<GalleryAnalysisProgress | null>(
    null,
  );
  const [analysisError, setAnalysisError] = useState("");
  const [analysisRequest, setAnalysisRequest] = useState<string>();
  const [analysisSummary, setAnalysisSummary] = useState<{
    succeeded: number;
    moved: number;
  } | null>(null);
  const [analysisReview, setAnalysisReview] =
    useState<GalleryAnalysisReview | null>(null);
  const [selection, setSelection] = useState<ReadonlySet<string> | null>(null);
  const analyzing = useRef(false);
  const pendingMove = useRef(false);
  const deleteTrigger = useRef<HTMLButtonElement>(null);
  const previewTrigger = useRef<HTMLButtonElement>(null);
  const galleryTitle = useRef<HTMLHeadingElement>(null);
  const scanTrigger = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const hasCriteria = Boolean(query.trim() || galleryFilterCount(filters));
  const folders = library?.folders ?? emptyFolders;
  const selectedFolder =
    loading || loadError || !library
      ? request.folder
      : (library.folder ?? null);
  useRememberWorkspaceJump(
    "album",
    !loading && !loadError && library
      ? workspaceRoute("/gallery", { folder: library.folder })
      : undefined,
    library?.folder ?? "画廊",
  );
  const availablePhotos = useMemo(
    () =>
      (loading ? [] : (library?.photos ?? [])).filter(
        (photo) =>
          !removedPhotos.get(photo.removedKey)?.includes(photoKey(photo)),
      ),
    [library, loading, removedPhotos],
  );
  const selectedPhotos = selection
    ? availablePhotos.filter((photo) => selection.has(photo.src))
    : [];
  // The vision model only reads still images.
  const analysisPhotos = (
    selection
      ? selectedPhotos
      : availablePhotos.filter(
          (photo) => photo.directory === library?.directory,
        )
  ).filter((photo) => photo.kind === "image");
  const selectionActionsDisabled = Boolean(
    loading ||
    loadError ||
    moving ||
    analysis ||
    deleting ||
    !selectedPhotos.length,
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
    !selection;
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
  const wallpaperTargets = wallpaperDisplays.map((display) => ({
    label: wallpaperDisplayLabel(wallpaperDisplays, display),
    primary: display.isPrimary,
    value: display.id,
  }));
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
    void loadGalleryLibrary(request.folder, request.photo)
      .then((result) => {
        if (!active) return;
        setLoadError("");
        const savedRemovals = readGalleryRemovals(result.photos);
        if (request.photo) {
          const visible = result.photos.filter(
            (photo) =>
              !savedRemovals.get(photo.removedKey)?.includes(photoKey(photo)),
          );
          const located = visible.find((photo) => photo.path === request.photo);
          if (located) {
            setPreview({
              src: located.src,
              order: visible.map((photo) => photo.src),
            });
          } else {
            setMoveFeedback({ text: "这张图片已不在画廊中。", error: true });
          }
        }
        setRemovedPhotos((current) => {
          const next = new Map(current);
          for (const [key, saved] of savedRemovals) {
            next.set(key, [
              ...new Set([...(current.get(key) ?? []), ...saved]),
            ]);
          }
          return next;
        });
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
    if (!supportsGalleryWallpaper) return;
    let active = true;
    void listGalleryWallpaperDisplays()
      .then((displays) => {
        if (active) setWallpaperDisplays(displays);
      })
      .catch(() => {
        // 读不到显示器时右键菜单不显示「设为壁纸」，预览页仍会提示原因。
      });
    return () => {
      active = false;
    };
  }, []);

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

  function requestGallery(folder: string | null, photo?: string) {
    drag.cancel();
    setMoveFeedback(undefined);
    setDeleteError("");
    setAnalysisError("");
    setAnalysisSummary(null);
    setSelection(null);
    setPreview(null);
    setLoading(true);
    setLoadError("");
    setRequest({ folder, photo });
  }

  const followLink = useEffectEvent(() => {
    if (
      navigationType !== "POP" &&
      location.state?.paletteAction === "organize"
    ) {
      setSelection(null);
      setPreview(null);
      setAnalysisRequest(location.key);
    } else {
      setQuery("");
      setFilters(defaultGalleryFilters);
      requestGallery(linkedFolder, linkedPhoto);
    }
  });

  useEffect(() => {
    if (lastLocation.current === location.key) return;
    const task = window.setTimeout(() => {
      lastLocation.current = location.key;
      followLink();
    }, 0);
    return () => window.clearTimeout(task);
  }, [location.key]);

  async function applyWallpaper(
    photo: GalleryPhoto,
    displayId: number | null,
    trigger: HTMLButtonElement,
  ) {
    if (!supportsGalleryWallpaper || settingWallpaper) return;
    const display = wallpaperDisplays.find((item) => item.id === displayId);
    setSettingWallpaper(true);
    setWallpaperFeedback(undefined);
    try {
      await setGalleryWallpaper(
        photo.path,
        display ? { kind: "display", id: display.id } : { kind: "all" },
      );
      setWallpaperFeedback({
        text: display
          ? `已设置「${wallpaperDisplayLabel(wallpaperDisplays, display)}」的桌面壁纸。`
          : "已设置全部显示器的桌面壁纸。",
      });
    } catch (reason) {
      setWallpaperFeedback({
        text: typeof reason === "string" ? reason : "无法设置壁纸，请重试。",
        error: true,
      });
    } finally {
      setSettingWallpaper(false);
      if (document.activeElement === trigger) {
        galleryTitle.current?.focus({ preventScroll: true });
      }
    }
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
        Boolean(selection),
        (progress) => {
          if (analyzing.current) setAnalysis(progress);
        },
      );
      setSelection(null);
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

  function togglePhotoSelection(photo: GalleryPhoto) {
    setSelection((current) => {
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
    if (!photosToDelete && trigger) {
      const target =
        trigger.isConnected && !trigger.disabled
          ? trigger
          : galleryTitle.current;
      target?.focus({ preventScroll: true });
      deleteTrigger.current = null;
    }
  }, [photosToDelete]);

  function hidePhotos(photos: readonly GalleryPhoto[]) {
    const removals = new Map<string, Set<string>>();
    for (const photo of photos) {
      const key = photo.removedKey;
      let removed = removals.get(key);
      if (!removed) {
        removed = new Set([
          ...(removedPhotos.get(key) ?? []),
          ...readRemovedPhotos(key),
        ]);
        removals.set(key, removed);
      }
      removed.add(photoKey(photo));
    }
    const saved = new Map<string, string[]>();
    for (const [key, removed] of removals) {
      const photoKeys = [...removed];
      saved.set(key, photoKeys);
      try {
        localStorage.setItem(key, JSON.stringify(photoKeys));
      } catch {
        // Keep the removals in memory if local storage is unavailable.
      }
    }
    setRemovedPhotos((current) => new Map([...current, ...saved]));
  }

  function openDeleteDialog(
    photos: readonly GalleryPhoto[],
    trigger: HTMLButtonElement,
  ) {
    deleteTrigger.current = trigger;
    setDeleteError("");
    setPhotosToDelete(photos);
  }

  async function deletePhotos(photos: readonly GalleryPhoto[]) {
    if (!library || deleting) return;
    setDeleting(true);
    try {
      const { deleted, hideOnly, failures } = await deleteGalleryImages(
        library.rootDirectory,
        photos,
      );
      const hiddenPaths = new Set(hideOnly);
      const deletedPaths = new Set(deleted);
      const removedSources = new Set(
        photos
          .filter(({ path }) => deletedPaths.has(path) || hiddenPaths.has(path))
          .map(({ src }) => src),
      );
      setPreview((current) =>
        current && removedSources.has(current.src) ? null : current,
      );
      if (hiddenPaths.size) {
        hidePhotos(photos.filter(({ path }) => hiddenPaths.has(path)));
      }
      if (deletedPaths.size) {
        setLibrary(
          (current) =>
            current && {
              ...current,
              photos: current.photos.filter(
                ({ path }) => !deletedPaths.has(path),
              ),
            },
        );
      }
      if (failures.length) {
        const { path, message } = failures[0];
        const name = photos.find((photo) => photo.path === path)?.title ?? path;
        const others = failures.length - 1;
        setDeleteError(
          `「${name}」${message}${others ? `另有 ${others} 张图片处理失败。` : ""}`,
        );
        setSelection((current) =>
          current
            ? new Set([...current].filter((src) => !removedSources.has(src)))
            : null,
        );
        setRequest((current) => ({ folder: current.folder }));
      } else {
        setSelection(null);
      }
      setPhotosToDelete(null);
    } catch (reason) {
      setDeleteError(
        typeof reason === "string" ? reason : "无法删除图片，请重试。",
      );
      setPhotosToDelete(null);
    } finally {
      setDeleting(false);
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

  const additionalActions = (acceptPaletteRequest: boolean) => (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      <div className="flex shrink-0 items-center gap-1.5">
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
      <div aria-label="刷新和分析" className={toolGroup} role="group">
        {!isBrowserGallery && (
          <>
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
            <Button
              aria-label="选择图片"
              aria-pressed={Boolean(selection)}
              className={toolButton}
              disabled={Boolean(
                loading ||
                loadError ||
                moving ||
                analysis ||
                (!availablePhotos.length && !selection),
              )}
              onClick={() => {
                drag.cancel();
                setSelection((current) => (current ? null : new Set()));
              }}
              size="icon-sm"
              title="选择图片"
              variant="ghost"
            >
              <SquareCheckBig aria-hidden="true" />
            </Button>
          </>
        )}
        {!selection && (
          <GalleryAIButton
            analyzing={Boolean(analysis)}
            className={toolButton}
            desktop={!isBrowserGallery}
            disabled={Boolean(
              loading || loadError || moving || !analysisPhotos.length,
            )}
            onAnalyze={(modelId) => void analyzeFolder(modelId)}
            onError={setAnalysisError}
            onRequestHandled={() => setAnalysisRequest(undefined)}
            request={
              acceptPaletteRequest && !loading ? analysisRequest : undefined
            }
          />
        )}
      </div>
      <NewFolderDialog
        className="min-w-7 px-1.5 @min-[45rem]/gallery:px-2.5 [&_svg]:stroke-[1.5]"
        disabled={isBrowserGallery}
        onCreated={requestGallery}
      />
    </div>
  );

  return (
    <main
      aria-labelledby="gallery-title"
      className="@container/gallery relative flex h-full min-w-0 flex-col bg-background"
      onClickCapture={drag.suppressPreview}
    >
      <div className="flex min-h-0 flex-1 flex-col" inert={previewOpen}>
        <header className="media-page-header shrink-0" data-tauri-drag-region>
          <h1
            ref={galleryTitle}
            className="shrink-0 whitespace-nowrap"
            id="gallery-title"
            tabIndex={-1}
          >
            画廊
          </h1>

          <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
            <div className="flex h-7 w-36 min-w-0 items-center gap-1 rounded-md border border-input bg-card pr-1 pl-2 text-muted-foreground focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/50">
              <Search
                aria-hidden="true"
                className="size-4 shrink-0 stroke-[1.5]"
              />
              <input
                ref={searchInput}
                aria-label="搜索标题、文件名或标签"
                className="gallery-search min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索"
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
            {!isBrowserGallery && (
              <div className={toolGroup}>
                <Button
                  aria-label="扫描磁盘图片"
                  className={`${toolControl} gap-1 px-1.5 [&_svg]:size-4`}
                  disabled={
                    !library ||
                    Boolean(loading || loadError || moving || analysis)
                  }
                  onClick={() => {
                    drag.cancel();
                    setScanOpen(true);
                  }}
                  ref={scanTrigger}
                  size="sm"
                  title="扫描磁盘图片"
                  variant="ghost"
                >
                  <HardDriveDownload aria-hidden="true" />
                  扫描
                </Button>
              </div>
            )}
            <div className="hidden shrink-0 @min-[29rem]/gallery:flex">
              {additionalActions(true)}
            </div>
            <div className="flex shrink-0 @min-[29rem]/gallery:hidden">
              <Popover>
                <PopoverTrigger
                  aria-label="更多画廊操作"
                  render={
                    <Button
                      size="icon-sm"
                      title="更多画廊操作"
                      variant="outline"
                    />
                  }
                >
                  <Ellipsis aria-hidden="true" />
                </PopoverTrigger>
                <PopoverContent
                  align="end"
                  aria-label="更多画廊操作"
                  className="w-max max-w-(--available-width) gap-0 p-1.5"
                >
                  {additionalActions(false)}
                </PopoverContent>
              </Popover>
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

        {selection && (
          <div className="gallery-inset flex shrink-0 flex-wrap items-center justify-between gap-2 pt-2">
            <p aria-live="polite" className="text-xs text-muted-foreground">
              {selectedPhotos.length
                ? `已选 ${selectedPhotos.length} 张图片`
                : "选择图片"}
            </p>
            <div className="flex items-center gap-1.5">
              <GalleryAIButton
                analyzing={Boolean(analysis)}
                className=""
                desktop
                disabled={selectionActionsDisabled}
                onAnalyze={(modelId) => void analyzeFolder(modelId)}
                onError={setAnalysisError}
                selected
              />
              <Button
                disabled={selectionActionsDisabled}
                onClick={(event) =>
                  openDeleteDialog(selectedPhotos, event.currentTarget)
                }
                size="sm"
                variant="destructive"
              >
                <Trash2 aria-hidden="true" />
                删除所选
              </Button>
            </div>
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

        {(settingWallpaper || wallpaperFeedback) && !previewOpen && (
          <p
            className={`gallery-inset shrink-0 pt-2 text-xs/4 wrap-anywhere ${wallpaperFeedback?.error ? "text-destructive" : "text-muted-foreground"}`}
            role={wallpaperFeedback?.error ? "alert" : "status"}
          >
            {settingWallpaper ? "正在设置壁纸…" : wallpaperFeedback?.text}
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

        {!previewOpen && deleteError && (
          <p
            className="gallery-inset shrink-0 pt-2 text-xs/4 wrap-anywhere text-destructive"
            role="alert"
          >
            {deleteError}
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
              <Link
                className="underline underline-offset-4"
                to="/settings/configuration"
              >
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
              wallpaper={
                supportsGalleryWallpaper && wallpaperTargets.length
                  ? {
                      targets: [
                        { value: null, label: "全部显示器" },
                        ...wallpaperTargets,
                      ],
                      onSelect: (image, displayId, trigger) =>
                        void applyWallpaper(image, displayId, trigger),
                    }
                  : undefined
              }
              onImageAction={(action, image, trigger) => {
                if (action === "preview") {
                  previewTrigger.current = trigger;
                  setDeleteError("");
                  setPreview({
                    src: image.src,
                    order: photos.map(({ src }) => src),
                  });
                  return;
                }

                openDeleteDialog([image], trigger);
              }}
              selection={
                selection
                  ? {
                      disabled: Boolean(analysis),
                      selected: selection,
                      onToggle: togglePhotoSelection,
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
                        : "暂无未分组图片"}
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
                  to="/settings/configuration"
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
          src={
            drag.photo.kind === "video"
              ? (drag.photo.posterSrc ?? drag.photo.src)
              : drag.photo.src
          }
          style={{ objectPosition: drag.photo.position }}
        />
      )}

      {previewOpen && preview && (
        <GalleryPreview
          deleteError={deleteError}
          index={previewIndex}
          onClose={() => setPreview(null)}
          onDelete={(photo, trigger) => openDeleteDialog([photo], trigger)}
          onSelect={(index) => {
            setDeleteError("");
            setPreview({ ...preview, src: previewPhotos[index].src });
          }}
          onTagsChange={updatePhotoTags}
          photos={previewPhotos}
          tagsReadOnly={Boolean(analysis)}
        />
      )}
      {photosToDelete && (
        <DeletePhotosDialog
          deleting={deleting}
          onClose={() => setPhotosToDelete(null)}
          onDelete={() => void deletePhotos(photosToDelete)}
          photos={photosToDelete}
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
      {scanOpen && library && (
        <GalleryScanDialog
          finalFocus={scanTrigger}
          library={library}
          onClose={() => setScanOpen(false)}
          onImported={() =>
            setRequest((current) => ({ folder: current.folder }))
          }
        />
      )}
    </main>
  );
}

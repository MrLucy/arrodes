import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDotDashed,
  Monitor,
  PanelsTopLeft,
  Play,
  Trash2,
  Wallpaper,
} from "lucide-react";
import {
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";

import {
  listGalleryWallpaperDisplays,
  setGalleryWallpaper,
  supportsGalleryWallpaper,
  type WallpaperDisplay,
} from "./library";
import { PhotoDetails } from "./photo-details";
import {
  formatMediaDuration,
  type GalleryPhoto,
  type PhotoTag,
} from "./photos";
import { ZoomablePhoto } from "./zoomable-photo";

type GalleryPreviewProps = {
  photos: readonly GalleryPhoto[];
  index: number;
  onSelect: (index: number) => void;
  onClose: () => void;
  onDelete: (photo: GalleryPhoto, trigger: HTMLButtonElement) => void;
  onTagsChange: (photo: GalleryPhoto, tags: PhotoTag[]) => void;
  deleteError: string;
  tagsReadOnly: boolean;
};

const navigationButton =
  "size-8 rounded-lg text-muted-foreground motion-safe:transition-colors hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-30 aria-disabled:hover:bg-transparent [&_svg]:stroke-[1.5]";

export function GalleryPreview({
  photos,
  index,
  onSelect,
  onClose,
  onDelete,
  onTagsChange,
  deleteError,
  tagsReadOnly,
}: GalleryPreviewProps) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const activeThumbnail = useRef<HTMLButtonElement>(null);
  const photo = photos[index];
  const hasPrevious = index > 0;
  const hasNext = index + 1 < photos.length;
  const [wallpaperPickerOpen, setWallpaperPickerOpen] = useState(false);
  const [wallpaperDisplays, setWallpaperDisplays] = useState<
    WallpaperDisplay[] | string | null
  >(null);
  const [settingWallpaper, setSettingWallpaper] = useState(false);
  const [wallpaperResult, setWallpaperResult] = useState<{
    path: string;
    message: string;
    failed: boolean;
  } | null>(null);
  const wallpaperFeedback =
    wallpaperResult?.path === photo.path ? wallpaperResult : null;

  useEffect(() => {
    if (!wallpaperPickerOpen) return;
    let ignore = false;

    void listGalleryWallpaperDisplays().then(
      (displays) => {
        if (!ignore) setWallpaperDisplays(displays);
      },
      (reason: unknown) => {
        if (!ignore)
          setWallpaperDisplays(
            typeof reason === "string"
              ? reason
              : "无法获取显示器列表，请重试。",
          );
      },
    );

    return () => {
      ignore = true;
    };
  }, [wallpaperPickerOpen]);

  useLayoutEffect(() => {
    closeButton.current?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    const scroller = strip.current;
    const thumbnail = activeThumbnail.current;
    if (!scroller || !thumbnail) return;

    const centerThumbnail = () => {
      const scrollerBounds = scroller.getBoundingClientRect();
      const thumbnailBounds = thumbnail.getBoundingClientRect();
      scroller.scrollLeft +=
        thumbnailBounds.left -
        scrollerBounds.left -
        (scrollerBounds.width - thumbnailBounds.width) / 2;
    };

    centerThumbnail();
    const observer = new ResizeObserver(centerThumbnail);
    observer.observe(scroller);

    return () => observer.disconnect();
  }, [index]);

  function showAdjacent(offset: -1 | 1) {
    const nextIndex = index + offset;
    if (nextIndex >= 0 && nextIndex < photos.length) {
      onSelect(nextIndex);
    }
  }

  function handleWallpaperPickerChange(open: boolean) {
    if (open && settingWallpaper) return;
    if (open) setWallpaperDisplays(null);
    setWallpaperPickerOpen(open);
  }

  async function applyWallpaper(display?: { id: number; label: string }) {
    const { path } = photo;
    setWallpaperPickerOpen(false);
    setSettingWallpaper(true);
    setWallpaperResult(null);
    try {
      await setGalleryWallpaper(
        path,
        display ? { kind: "display", id: display.id } : { kind: "all" },
      );
      setWallpaperResult({
        path,
        message: display
          ? `已设置「${display.label}」的桌面壁纸。`
          : "已设置全部显示器的桌面壁纸。",
        failed: false,
      });
    } catch (reason) {
      setWallpaperResult({
        path,
        message: typeof reason === "string" ? reason : "无法设置壁纸，请重试。",
        failed: true,
      });
    } finally {
      setSettingWallpaper(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.defaultPrevented ||
      !event.currentTarget.contains(event.target as Node)
    )
      return;

    switch (event.key) {
      case "ArrowLeft":
        event.preventDefault();
        showAdjacent(-1);
        break;
      case "ArrowRight":
        event.preventDefault();
        showAdjacent(1);
        break;
      case "Escape":
        event.preventDefault();
        onClose();
        break;
    }
  }

  return (
    <section
      aria-label="图片预览"
      className="absolute inset-0 z-10 flex min-w-0 flex-col bg-background outline-none"
      onKeyDown={handleKeyDown}
      tabIndex={-1}
    >
      <header className="media-page-header shrink-0" data-tauri-drag-region>
        <Button
          ref={closeButton}
          aria-label="返回画廊"
          className="text-muted-foreground motion-safe:transition-colors [&_svg]:stroke-[1.5]"
          onClick={onClose}
          size="icon"
          title="返回画廊"
          variant="ghost"
        >
          <ArrowLeft aria-hidden="true" />
        </Button>
        <h2
          aria-live="polite"
          className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium"
        >
          <span className="truncate">{photo.title}</span>
          {photo.isLivePhoto ? (
            <span className="shrink-0 text-muted-foreground" title="实况照片">
              <CircleDotDashed
                aria-label="实况照片"
                className="size-3.5"
                role="img"
              />
            </span>
          ) : (
            photo.kind === "video" &&
            photo.durationSeconds !== null && (
              <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
                {formatMediaDuration(photo.durationSeconds)}
              </span>
            )
          )}
        </h2>
        <p className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {index + 1} / {photos.length}
        </p>
        {supportsGalleryWallpaper && photo.kind !== "video" && (
          <Popover
            onOpenChange={handleWallpaperPickerChange}
            open={wallpaperPickerOpen}
          >
            <PopoverTrigger
              aria-disabled={settingWallpaper}
              render={<Button size="sm" variant="outline" />}
            >
              <Wallpaper aria-hidden="true" />
              {settingWallpaper ? "正在设置…" : "设为壁纸"}
              <ChevronDown aria-hidden="true" className="size-3" />
            </PopoverTrigger>
            <PopoverContent
              align="end"
              className="max-h-(--available-height) gap-1 overflow-y-auto overscroll-contain"
            >
              <PopoverTitle className="px-2 py-1">选择显示器</PopoverTitle>
              {Array.isArray(wallpaperDisplays) ? (
                wallpaperDisplays.length > 0 ? (
                  <>
                    {wallpaperDisplays.map(({ id, name, isPrimary }, index) => {
                      const duplicateName = wallpaperDisplays.some(
                        (display) => display.id !== id && display.name === name,
                      );
                      const label = !name
                        ? `显示器 ${index + 1}`
                        : duplicateName
                          ? `${name}（显示器 ${index + 1}）`
                          : name;
                      return (
                        <Button
                          className="min-w-0 justify-start gap-2"
                          key={id}
                          onClick={() => void applyWallpaper({ id, label })}
                          title={label}
                          variant="ghost"
                        >
                          <Monitor aria-hidden="true" />
                          <span className="min-w-0 truncate">{label}</span>
                          {isPrimary && (
                            <span className="ml-auto text-xs text-muted-foreground">
                              主显示器
                            </span>
                          )}
                        </Button>
                      );
                    })}
                    <div className="border-t border-border pt-1">
                      <Button
                        className="w-full justify-start gap-2"
                        onClick={() => void applyWallpaper()}
                        variant="ghost"
                      >
                        <PanelsTopLeft aria-hidden="true" />
                        全部显示器
                      </Button>
                    </div>
                  </>
                ) : (
                  <p
                    className="px-2 pb-1 text-xs text-muted-foreground"
                    role="status"
                  >
                    未检测到可用显示器。
                  </p>
                )
              ) : (
                <p
                  className={`px-2 pb-1 text-xs ${wallpaperDisplays ? "text-destructive" : "text-muted-foreground"}`}
                  role={wallpaperDisplays ? "alert" : "status"}
                >
                  {wallpaperDisplays ?? "正在读取显示器…"}
                </p>
              )}
            </PopoverContent>
          </Popover>
        )}
        <Button
          aria-label="删除当前图片"
          onClick={(event) => onDelete(photo, event.currentTarget)}
          size="sm"
          variant="destructive"
        >
          <Trash2 aria-hidden="true" />
          删除
        </Button>
      </header>

      {wallpaperFeedback && (
        <p
          className={`gallery-inset shrink-0 py-2 text-xs/4 wrap-anywhere ${wallpaperFeedback.failed ? "text-destructive" : "text-muted-foreground"}`}
          role={wallpaperFeedback.failed ? "alert" : "status"}
        >
          {wallpaperFeedback.message}
        </p>
      )}

      {deleteError && (
        <p
          className="gallery-inset shrink-0 py-2 text-xs/4 wrap-anywhere text-destructive"
          role="alert"
        >
          {deleteError}
        </p>
      )}

      <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,2fr)_minmax(0,1fr)] @xl/gallery:grid-cols-[minmax(0,1fr)_minmax(0,min(34%,17.5rem))] @xl/gallery:grid-rows-1">
        <div className="grid min-h-0 min-w-0 grid-rows-[minmax(0,1fr)_auto] bg-background">
          <div className="grid min-h-0 grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[minmax(0,1fr)] items-center gap-2 overflow-hidden px-2 py-2 @xl/gallery:gap-3 @xl/gallery:px-3">
            <Button
              aria-disabled={!hasPrevious}
              aria-label="上一张"
              className={navigationButton}
              onClick={() => showAdjacent(-1)}
              size="icon"
              title="上一张"
              variant="ghost"
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
            {photo.kind === "video" ? (
              <div className="grid h-full min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center">
                <video
                  key={photo.src}
                  aria-label={photo.title}
                  autoPlay
                  className="block max-h-full max-w-full rounded-lg bg-black"
                  controls={!photo.isLivePhoto}
                  loop
                  muted={photo.isLivePhoto}
                  playsInline
                  poster={photo.posterSrc ?? undefined}
                  src={photo.src}
                />
              </div>
            ) : (
              <ZoomablePhoto photo={photo} />
            )}
            <Button
              aria-disabled={!hasNext}
              aria-label="下一张"
              className={navigationButton}
              onClick={() => showAdjacent(1)}
              size="icon"
              title="下一张"
              variant="ghost"
            >
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>

          <div
            ref={strip}
            className="w-full overflow-x-auto border-t border-border [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            <ul
              aria-label="预览缩略图"
              className="mx-auto flex w-max gap-2 px-3 py-2"
            >
              {photos.map((thumbnail, thumbnailIndex) => {
                const active = thumbnailIndex === index;

                return (
                  <li key={thumbnail.src}>
                    <button
                      ref={active ? activeThumbnail : undefined}
                      aria-current={active ? "true" : undefined}
                      aria-label={
                        thumbnail.isLivePhoto
                          ? `${thumbnail.title}（实况照片）`
                          : thumbnail.title
                      }
                      className="relative block size-10 shrink-0 cursor-pointer rounded-lg border-2 border-transparent p-0.5 opacity-65 motion-safe:transition-[border-color,opacity] hover:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring aria-[current=true]:border-primary aria-[current=true]:opacity-100 @xl/gallery:size-14"
                      onClick={() => onSelect(thumbnailIndex)}
                      title={thumbnail.title}
                      type="button"
                    >
                      {thumbnail.kind === "video" && !thumbnail.posterSrc ? (
                        <span className="grid size-full place-items-center rounded-sm bg-muted text-muted-foreground">
                          {!thumbnail.isLivePhoto && (
                            <Play
                              aria-hidden="true"
                              className="size-4 fill-current stroke-0"
                            />
                          )}
                        </span>
                      ) : (
                        <img
                          alt=""
                          className="block size-full rounded-sm bg-muted object-cover"
                          decoding="async"
                          loading="lazy"
                          src={
                            thumbnail.kind === "video"
                              ? (thumbnail.posterSrc ?? thumbnail.src)
                              : thumbnail.src
                          }
                          style={{ objectPosition: thumbnail.position }}
                        />
                      )}
                      {thumbnail.isLivePhoto && (
                        <span
                          aria-hidden="true"
                          className="absolute bottom-1 left-1 grid size-3.5 place-items-center rounded-sm bg-background/85 text-foreground"
                        >
                          <CircleDotDashed className="size-2.5" />
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
        <PhotoDetails
          key={photo.src}
          onTagsChange={onTagsChange}
          photo={photo}
          tagsReadOnly={tagsReadOnly}
        />
      </div>
    </section>
  );
}

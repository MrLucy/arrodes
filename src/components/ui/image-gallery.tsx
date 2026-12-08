import { ContextMenu } from "@base-ui/react/context-menu";
import {
  Check,
  ChevronRight,
  CircleDotDashed,
  FolderInput,
  Maximize,
  Monitor,
  PanelsTopLeft,
  Play,
  Trash2,
  Wallpaper,
} from "lucide-react";
import {
  type CSSProperties,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import { LoadingImage } from "@/components/loading-image";
import { formatMediaDuration } from "@/lib/duration";

export type GalleryImage = {
  src: string;
  title: string;
  aspectRatio: number;
  previewSrc?: string;
  position?: string;
  kind?: "image" | "video";
  isLivePhoto?: boolean;
  posterSrc?: string | null;
  durationSeconds?: number | null;
};

type ImageMove<T> = {
  targets: (image: T) => readonly { folder: string | null; label: string }[];
  onSelect: (
    image: T,
    folder: string | null,
    trigger: HTMLButtonElement,
  ) => void;
  onPointerDown: (event: PointerEvent<HTMLButtonElement>, image: T) => void;
};

type ImageWallpaper<T> = {
  targets: readonly {
    value: number | null;
    label: string;
    primary?: boolean;
  }[];
  onSelect: (
    image: T,
    displayId: number | null,
    trigger: HTMLButtonElement,
  ) => void;
};

type ImageGalleryProps<T extends GalleryImage> = {
  images: readonly T[];
  layout: "justified" | "grid";
  thumbnailSize: number;
  move?: ImageMove<T>;
  wallpaper?: ImageWallpaper<T>;
  selection?: {
    disabled: boolean;
    selected: ReadonlySet<string>;
    onToggle: (image: T) => void;
  };
  onImageAction: (
    action: ImageAction,
    image: T,
    trigger: HTMLButtonElement,
  ) => void;
};

type ImageAction = "preview" | "delete";

const gap = 12;

const menuItemBase =
  "flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-sm outline-none data-disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:stroke-[1.65]";
const menuItem = `${menuItemBase} data-highlighted:bg-foreground/10 data-highlighted:text-foreground`;
const menuItemDestructive = `${menuItemBase} text-destructive data-highlighted:bg-destructive/15 data-highlighted:text-destructive`;
const menuPopupBase =
  "rounded-lg border border-border-strong bg-popover p-1 text-popover-foreground outline-none";
const menuPopup = `${menuPopupBase} w-40`;
const menuWidePopup = `${menuPopupBase} w-56`;

function GalleryTile<T extends GalleryImage>({
  image,
  move,
  onImageAction,
  selection,
  wallpaper,
}: {
  image: T;
  move?: ImageMove<T>;
  onImageAction: ImageGalleryProps<T>["onImageAction"];
  selection?: ImageGalleryProps<T>["selection"];
  wallpaper?: ImageWallpaper<T>;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const actionChosen = useRef(false);
  const moveTargets = move?.targets(image) ?? [];
  const selected = selection?.selected.has(image.src) ?? false;

  function choose(action: ImageAction) {
    if (!trigger.current) return;
    actionChosen.current = true;
    onImageAction(action, image, trigger.current);
  }

  const video = image.kind === "video";
  const title = image.isLivePhoto ? `${image.title}（实况照片）` : image.title;

  return (
    <>
      {video && !image.posterSrc ? (
        <div
          aria-hidden="true"
          className="grid h-full w-full place-items-center bg-muted text-muted-foreground"
        >
          {!image.isLivePhoto && (
            <Play className="size-5 fill-current stroke-0" />
          )}
        </div>
      ) : (
        <LoadingImage
          alt={image.title}
          objectPosition={image.position}
          previewSrc={image.previewSrc}
          src={video ? (image.posterSrc ?? image.src) : image.src}
        />
      )}
      {image.isLivePhoto ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-1.5 left-1.5 grid size-5 place-items-center rounded-sm bg-background/85 text-foreground backdrop-blur-sm"
        >
          <CircleDotDashed className="size-3.5" />
        </span>
      ) : (
        video && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-sm bg-background/85 px-1.5 py-0.5 text-[10px]/[13px] font-medium text-foreground tabular-nums backdrop-blur-sm"
          >
            <Play className="size-2.5 fill-current stroke-0" />
            {formatMediaDuration(image.durationSeconds) || "视频"}
          </span>
        )
      )}
      {selection ? (
        <button
          aria-label={`选择「${title}」`}
          aria-pressed={selected}
          className="group absolute inset-0 cursor-pointer rounded-md border-2 border-transparent outline-none hover:border-foreground/50 focus-visible:border-ring aria-pressed:border-primary"
          disabled={selection.disabled}
          onClick={() => selection.onToggle(image)}
          type="button"
        >
          <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded border border-ring bg-background/90 text-foreground group-aria-pressed:border-primary group-aria-pressed:bg-primary group-aria-pressed:text-primary-foreground">
            {selected && <Check aria-hidden="true" className="size-3.5" />}
          </span>
        </button>
      ) : (
        <ContextMenu.Root
          onOpenChange={(open) => {
            if (open) actionChosen.current = false;
          }}
        >
          <ContextMenu.Trigger className="absolute inset-0">
            <button
              ref={trigger}
              aria-keyshortcuts="Shift+F10"
              aria-label={`预览${title}`}
              className="block size-full cursor-zoom-in rounded-md outline-1 -outline-offset-1 outline-transparent motion-safe:transition-[outline-color] hover:outline-foreground/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              onClick={() => choose("preview")}
              onPointerDown={(event) => move?.onPointerDown(event, image)}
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
              title={image.title}
              type="button"
            />
          </ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Positioner className="z-30">
              <ContextMenu.Popup
                aria-label="图片操作"
                className={menuPopup}
                finalFocus={() =>
                  actionChosen.current ? false : trigger.current
                }
              >
                <ContextMenu.Item
                  className={menuItem}
                  onClick={() => choose("preview")}
                >
                  <Maximize aria-hidden="true" />
                  预览
                </ContextMenu.Item>
                {wallpaper && !video && wallpaper.targets.length > 0 && (
                  <ContextMenu.SubmenuRoot>
                    <ContextMenu.SubmenuTrigger className={menuItem}>
                      <Wallpaper aria-hidden="true" />
                      设为壁纸
                      <ChevronRight aria-hidden="true" className="ml-auto" />
                    </ContextMenu.SubmenuTrigger>
                    <ContextMenu.Portal>
                      <ContextMenu.Positioner
                        align="start"
                        className="z-30"
                        side="right"
                        sideOffset={4}
                      >
                        <ContextMenu.Popup
                          aria-label="选择显示器"
                          className={menuWidePopup}
                          style={{
                            maxHeight: "var(--available-height)",
                            overflowY: "auto",
                          }}
                        >
                          {wallpaper.targets.map(
                            ({ value, label, primary }) => (
                              <ContextMenu.Item
                                className={menuItem}
                                key={value ?? "all"}
                                onClick={() => {
                                  if (trigger.current) {
                                    wallpaper.onSelect(
                                      image,
                                      value,
                                      trigger.current,
                                    );
                                  }
                                }}
                              >
                                {value === null ? (
                                  <PanelsTopLeft aria-hidden="true" />
                                ) : (
                                  <Monitor aria-hidden="true" />
                                )}
                                <span
                                  className="min-w-0 truncate"
                                  title={label}
                                >
                                  {label}
                                </span>
                                {primary && (
                                  <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                                    主显示器
                                  </span>
                                )}
                              </ContextMenu.Item>
                            ),
                          )}
                        </ContextMenu.Popup>
                      </ContextMenu.Positioner>
                    </ContextMenu.Portal>
                  </ContextMenu.SubmenuRoot>
                )}
                {move && (
                  <ContextMenu.SubmenuRoot>
                    <ContextMenu.SubmenuTrigger
                      className={menuItem}
                      disabled={!moveTargets.length}
                    >
                      <FolderInput aria-hidden="true" />
                      移动到
                      <ChevronRight aria-hidden="true" className="ml-auto" />
                    </ContextMenu.SubmenuTrigger>
                    <ContextMenu.Portal>
                      <ContextMenu.Positioner
                        className="z-30"
                        side="right"
                        align="start"
                        sideOffset={4}
                      >
                        <ContextMenu.Popup
                          aria-label="移动到文件夹"
                          className={menuPopup}
                          style={{
                            maxHeight: "var(--available-height)",
                            overflowY: "auto",
                          }}
                        >
                          {moveTargets.map(({ folder, label }) => (
                            <ContextMenu.Item
                              className={menuItem}
                              key={folder ?? ""}
                              onClick={() => {
                                if (trigger.current) {
                                  move.onSelect(image, folder, trigger.current);
                                }
                              }}
                            >
                              <span className="truncate" title={label}>
                                {label}
                              </span>
                            </ContextMenu.Item>
                          ))}
                        </ContextMenu.Popup>
                      </ContextMenu.Positioner>
                    </ContextMenu.Portal>
                  </ContextMenu.SubmenuRoot>
                )}
                <ContextMenu.Separator className="my-1 h-px bg-border" />
                <ContextMenu.Item
                  className={menuItemDestructive}
                  onClick={() => choose("delete")}
                >
                  <Trash2 aria-hidden="true" />
                  删除
                </ContextMenu.Item>
              </ContextMenu.Popup>
            </ContextMenu.Positioner>
          </ContextMenu.Portal>
        </ContextMenu.Root>
      )}
    </>
  );
}

function arrangeRows<T extends GalleryImage>(
  images: readonly T[],
  width: number,
  thumbnailSize: number,
) {
  const targetHeight = Math.min(thumbnailSize, width / 1.8);
  const rows: { images: T[]; height: number; fill: boolean }[] = [];
  let row: T[] = [];
  let ratio = 0;

  function addRow(last = false) {
    const height = (width - gap * (row.length - 1)) / ratio;
    rows.push({
      images: row,
      height: last ? Math.min(height, targetHeight * 1.2) : height,
      fill: !last || height <= targetHeight * 1.2,
    });
    row = [];
    ratio = 0;
  }

  for (const image of images) {
    const currentWidth =
      ratio * targetHeight + gap * Math.max(0, row.length - 1);
    const nextWidth = currentWidth + image.aspectRatio * targetHeight + gap;

    if (row.length && nextWidth - width > width - currentWidth) {
      addRow();
    }

    row.push(image);
    ratio += image.aspectRatio;
  }

  if (row.length) addRow(true);

  return rows;
}

export function ImageGallery<T extends GalleryImage>({
  images,
  layout,
  thumbnailSize,
  move,
  onImageAction,
  selection,
  wallpaper,
}: ImageGalleryProps<T>) {
  const viewport = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;

    const observer = new ResizeObserver(([entry]) => {
      setWidth(entry.contentRect.width);
    });
    observer.observe(element);

    return () => observer.disconnect();
  }, []);

  const tileClassName = "relative min-w-0 overflow-hidden rounded-md bg-muted";

  return (
    <div
      ref={viewport}
      aria-label="图片"
      className="min-w-0"
      role="region"
      style={{ "--image-gallery-gap": `${gap}px` } as CSSProperties}
    >
      {layout === "grid" ? (
        <ul
          className="grid gap-(--image-gallery-gap)"
          style={{
            gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${thumbnailSize * 0.8}px), 1fr))`,
          }}
        >
          {images.map((image) => (
            <li className={`${tileClassName} aspect-square`} key={image.src}>
              <GalleryTile
                image={image}
                move={move}
                onImageAction={onImageAction}
                selection={selection}
                wallpaper={wallpaper}
              />
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex flex-col gap-(--image-gallery-gap)">
          {width > 0 &&
            arrangeRows(images, width, thumbnailSize).map((row) => (
              <ul
                className="flex gap-(--image-gallery-gap)"
                key={row.images[0].src}
                style={{ height: row.height }}
              >
                {row.images.map((image) => (
                  <li
                    className={tileClassName}
                    key={image.src}
                    style={
                      row.fill
                        ? { flex: image.aspectRatio }
                        : { width: row.height * image.aspectRatio }
                    }
                  >
                    <GalleryTile
                      image={image}
                      move={move}
                      onImageAction={onImageAction}
                      selection={selection}
                      wallpaper={wallpaper}
                    />
                  </li>
                ))}
              </ul>
            ))}
        </div>
      )}
    </div>
  );
}

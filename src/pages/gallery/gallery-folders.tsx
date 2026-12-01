import "./gallery-folders.css";

import { useEffect, useLayoutEffect, useRef } from "react";

import { FolderIcon } from "./folder-icon";
import { type GalleryFolder } from "./library";

type GalleryFoldersProps = {
  folders: readonly GalleryFolder[];
  selectedFolder: string | null;
  dropFolder: string | null | undefined;
  dropSourceDirectory?: string;
  dropEnabled: boolean;
  rootDirectory?: string;
  summary: string;
  onSelect: (folder: string | null) => void;
};

export function GalleryFolders({
  folders,
  selectedFolder,
  dropFolder,
  dropSourceDirectory,
  dropEnabled,
  rootDirectory,
  summary,
  onSelect,
}: GalleryFoldersProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const selectedButton = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    selectedButton.current?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [selectedFolder, folders]);

  useEffect(() => {
    const strip = scroller.current;
    if (!strip) return;

    const scrollWithWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey || event.deltaX !== 0) return;
      if (strip.scrollWidth <= strip.clientWidth) return;

      const unit = [1, 16, strip.clientWidth][event.deltaMode] ?? 1;
      const before = strip.scrollLeft;
      strip.scrollLeft += event.deltaY * unit;
      if (strip.scrollLeft !== before) event.preventDefault();
    };

    strip.addEventListener("wheel", scrollWithWheel, { passive: false });
    return () => strip.removeEventListener("wheel", scrollWithWheel);
  }, []);

  return (
    <div className="gallery-inset flex shrink-0 items-center gap-3 border-b border-border">
      <div
        ref={scroller}
        aria-label="画廊文件夹"
        className="gallery-folders min-w-0 flex-1 overflow-x-auto overflow-y-hidden overscroll-x-contain"
        role="group"
      >
        <ul className="flex w-max gap-2 pt-1 pb-2">
          {[null, ...folders].map((folder) => {
            const name = folder?.name ?? null;
            const selected = name === selectedFolder;
            const label = name ?? "根目录";
            const directory = folder?.directory ?? rootDirectory;
            const canDrop =
              dropEnabled &&
              directory !== undefined &&
              directory !== dropSourceDirectory;

            return (
              <li key={name ?? ""}>
                <button
                  ref={selected ? selectedButton : undefined}
                  aria-pressed={selected}
                  className="gallery-folder relative flex h-9 max-w-48 cursor-pointer items-center gap-2 rounded-lg border border-transparent px-3 text-sm text-muted-foreground motion-safe:transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:border-border aria-pressed:bg-muted/40 aria-pressed:text-foreground"
                  data-drop-active={
                    canDrop && dropFolder === name ? "" : undefined
                  }
                  data-gallery-drop-folder={canDrop ? (name ?? "") : undefined}
                  onClick={() => onSelect(name)}
                  title={name ?? "查看全部图片"}
                  type="button"
                >
                  <FolderIcon color={folder?.color} root={name === null} />
                  <span className="min-w-0 truncate">{label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <p
        aria-live="polite"
        className="shrink-0 pb-1 text-xs/4 whitespace-nowrap text-muted-foreground tabular-nums"
      >
        {summary}
      </p>
    </div>
  );
}

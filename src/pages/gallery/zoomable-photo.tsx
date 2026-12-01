import { Scan } from "lucide-react";
import {
  type MouseEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";

import { LoadingImage } from "@/components/loading-image";
import { Button } from "@/components/ui/button";

import { type GalleryPhoto } from "./photos";

type Point = { x: number; y: number };
type View = Point & { scale: number };
type Drag = Point & { pointerId: number };

const fittedView: View = { scale: 1, x: 0, y: 0 };
const maxScale = 5;
const center = { x: 0, y: 0 };

function constrainPan(view: View, image: HTMLElement): View {
  if (view.scale === 1) return fittedView;

  // Keep the zoomed image covering its fitted bounds, even when letterboxed.
  const maxX = (image.offsetWidth * (view.scale - 1)) / 2;
  const maxY = (image.offsetHeight * (view.scale - 1)) / 2;
  const x = Math.min(maxX, Math.max(-maxX, view.x));
  const y = Math.min(maxY, Math.max(-maxY, view.y));

  return x === view.x && y === view.y ? view : { scale: view.scale, x, y };
}

function zoomAt(view: View, scale: number, anchor: Point, image: HTMLElement) {
  const nextScale = Math.min(maxScale, Math.max(1, scale));
  if (nextScale === view.scale) return view;

  const ratio = nextScale / view.scale;

  return constrainPan(
    {
      scale: nextScale,
      x: anchor.x - (anchor.x - view.x) * ratio,
      y: anchor.y - (anchor.y - view.y) * ratio,
    },
    image,
  );
}

function relativePoint(element: HTMLElement, clientX: number, clientY: number) {
  const bounds = element.getBoundingClientRect();
  return {
    x: clientX - bounds.left - bounds.width / 2,
    y: clientY - bounds.top - bounds.height / 2,
  };
}

export function ZoomablePhoto({ photo }: { photo: GalleryPhoto }) {
  const viewport = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={viewport}
      aria-label="图片缩放，按加号或减号缩放，按 0 恢复适应窗口"
      className="relative grid h-full min-h-0 min-w-0 place-items-center overflow-clip outline-none [container-type:size] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      role="group"
      tabIndex={0}
    >
      <PhotoSurface key={photo.src} photo={photo} viewport={viewport} />
    </div>
  );
}

function PhotoSurface({
  photo,
  viewport,
}: {
  photo: GalleryPhoto;
  viewport: RefObject<HTMLDivElement | null>;
}) {
  const image = useRef<HTMLElement>(null);
  const drag = useRef<Drag | null>(null);
  const [view, setView] = useState(fittedView);
  const [dragging, setDragging] = useState(false);
  const zoomed = view.scale > 1;
  const aspectRatio = photo.width / photo.height;

  useEffect(() => {
    const stage = viewport.current;
    const figure = image.current;
    if (!stage || !figure) return;

    const handleWheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return;
      event.preventDefault();

      const unit = [1, 16, stage.clientHeight][event.deltaMode] ?? 1;
      const multiplier = Math.exp(-event.deltaY * unit * 0.0025);
      const anchor = relativePoint(stage, event.clientX, event.clientY);
      setView((current) =>
        zoomAt(current, current.scale * multiplier, anchor, figure),
      );
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.defaultPrevented
      )
        return;

      switch (event.key) {
        case "+":
        case "=":
          event.preventDefault();
          setView((current) =>
            zoomAt(current, current.scale * 1.25, center, figure),
          );
          break;
        case "-":
          event.preventDefault();
          setView((current) =>
            zoomAt(current, current.scale / 1.25, center, figure),
          );
          break;
        case "0":
          event.preventDefault();
          stage.focus({ preventScroll: true });
          setView(fittedView);
          break;
      }
    };

    stage.addEventListener("wheel", handleWheel, { passive: false });
    stage.addEventListener("keydown", handleKeyDown);
    const observer = new ResizeObserver(() => {
      setView((current) => constrainPan(current, figure));
    });
    observer.observe(figure);

    return () => {
      stage.removeEventListener("wheel", handleWheel);
      stage.removeEventListener("keydown", handleKeyDown);
      observer.disconnect();
    };
  }, [viewport]);

  function toggleZoom(event: MouseEvent<HTMLElement>) {
    const stage = viewport.current;
    if (!stage) return;

    const figure = event.currentTarget;
    const anchor = relativePoint(stage, event.clientX, event.clientY);
    setView((current) =>
      current.scale > 1 ? fittedView : zoomAt(current, 2, anchor, figure),
    );
  }

  function startDrag(event: PointerEvent<HTMLElement>) {
    if (!zoomed || !event.isPrimary || event.button !== 0) return;

    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
    setDragging(true);
  }

  function moveDrag(event: PointerEvent<HTMLElement>) {
    const previous = drag.current;
    if (!previous || previous.pointerId !== event.pointerId) return;

    const figure = event.currentTarget;
    const dx = event.clientX - previous.x;
    const dy = event.clientY - previous.y;
    drag.current = { ...previous, x: event.clientX, y: event.clientY };
    setView((current) =>
      constrainPan(
        { scale: current.scale, x: current.x + dx, y: current.y + dy },
        figure,
      ),
    );
  }

  function endDrag(event: PointerEvent<HTMLElement>) {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
  }

  return (
    <>
      <figure
        ref={image}
        className={`touch-none overflow-hidden rounded-lg select-none ${dragging ? "cursor-grabbing" : zoomed ? "cursor-grab" : "cursor-zoom-in"}`}
        onDoubleClick={toggleZoom}
        onDragStart={(event) => event.preventDefault()}
        onLostPointerCapture={endDrag}
        onPointerCancel={endDrag}
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        style={{
          aspectRatio: aspectRatio,
          width: `min(100cqw, ${aspectRatio * 100}cqh)`,
          transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`,
        }}
      >
        <LoadingImage
          alt={photo.title}
          previewSrc={photo.previewSrc}
          src={photo.src}
        />
      </figure>
      {zoomed && (
        <Button
          aria-label="恢复适应窗口"
          className="absolute right-2 bottom-2 gap-1.5 border-border bg-secondary/90 text-xs tabular-nums backdrop-blur-sm hover:bg-secondary"
          onClick={() => {
            viewport.current?.focus({ preventScroll: true });
            setView(fittedView);
          }}
          size="sm"
          title="恢复适应窗口"
          variant="secondary"
        >
          <Scan aria-hidden="true" className="size-3.5" />
          {Math.round(view.scale * 100)}%
        </Button>
      )}
    </>
  );
}

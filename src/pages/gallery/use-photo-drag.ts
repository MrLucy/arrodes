import {
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import { type GalleryPhoto } from "./photos";

const holdDelay = 180;
type Point = { x: number; y: number };
type ThumbnailGeometry = { width: number; height: number; grab: Point };

function folderAt({ x, y }: Point): string | null | undefined {
  const target = document
    .elementFromPoint(x, y)
    ?.closest<HTMLElement>("[data-gallery-drop-folder]");
  if (!target) return undefined;
  return target.dataset.galleryDropFolder || null;
}

function positionThumbnail(
  image: HTMLImageElement,
  { x, y }: Point,
  grab: Point,
) {
  image.style.transform = `translate3d(${x - grab.x}px, ${y - grab.y}px, 0)`;
}

export function usePhotoDrag(
  onMove: (
    photo: GalleryPhoto,
    folder: string | null,
    trigger: HTMLButtonElement,
  ) => void,
) {
  const [photo, setPhoto] = useState<GalleryPhoto | null>(null);
  const [dropFolder, setDropFolder] = useState<string | null>();
  const session = useRef<AbortController | null>(null);
  const blockedClick = useRef<HTMLButtonElement | null>(null);
  const position = useRef<Point>({ x: 0, y: 0 });
  const geometry = useRef<ThumbnailGeometry>(null);
  const thumbnail = useRef<HTMLImageElement>(null);

  useEffect(() => () => session.current?.abort(), []);

  function cancel() {
    session.current?.abort();
    session.current = null;
    setPhoto(null);
    setDropFolder(undefined);
  }

  function start(
    event: PointerEvent<HTMLButtonElement>,
    image: GalleryPhoto,
    enabled: boolean,
  ) {
    if (event.button !== 0 || event.pointerType !== "mouse" || event.ctrlKey)
      return;
    blockedClick.current = null;
    if (!enabled || !image.path) return;

    session.current?.abort();
    const controller = new AbortController();
    session.current = controller;
    const { signal } = controller;
    const trigger = event.currentTarget;
    const { pointerId } = event;
    const bounds = trigger.getBoundingClientRect();
    const scale = Math.min(1, 96 / bounds.width, 80 / bounds.height);
    const grab = {
      x: (event.clientX - bounds.left) * scale,
      y: (event.clientY - bounds.top) * scale,
    };
    geometry.current = {
      width: bounds.width * scale,
      height: bounds.height * scale,
      grab,
    };
    let dragging = false;

    function updatePosition(pointer: globalThis.PointerEvent) {
      position.current = { x: pointer.clientX, y: pointer.clientY };
      if (thumbnail.current)
        positionThumbnail(thumbnail.current, position.current, grab);
      if (dragging) setDropFolder(folderAt(position.current));
    }

    position.current = { x: event.clientX, y: event.clientY };
    const timer = window.setTimeout(() => {
      if (!trigger.isConnected) {
        cancel();
        return;
      }
      dragging = true;
      blockedClick.current = trigger;
      setDropFolder(folderAt(position.current));
      setPhoto(image);
    }, holdDelay);
    signal.addEventListener("abort", () => window.clearTimeout(timer), {
      once: true,
    });

    window.addEventListener(
      "pointermove",
      (pointer) => {
        if (pointer.pointerId !== pointerId) return;
        if (!(pointer.buttons & 1)) cancel();
        else updatePosition(pointer);
      },
      { signal },
    );
    window.addEventListener(
      "pointerup",
      (pointer) => {
        if (pointer.pointerId !== pointerId || pointer.button !== 0) return;
        const folder = dragging
          ? folderAt({ x: pointer.clientX, y: pointer.clientY })
          : undefined;
        cancel();
        if (folder !== undefined) onMove(image, folder, trigger);
      },
      { signal },
    );
    window.addEventListener(
      "pointercancel",
      (pointer) => {
        if (pointer.pointerId === pointerId) cancel();
      },
      { signal },
    );
    window.addEventListener("blur", cancel, { signal });
    window.addEventListener(
      "scroll",
      () => {
        if (dragging) setDropFolder(folderAt(position.current));
      },
      { capture: true, signal },
    );
    window.addEventListener(
      "keydown",
      (key) => {
        if (key.key === "Escape") cancel();
      },
      { signal },
    );
  }

  function suppressPreview(event: MouseEvent<HTMLElement>) {
    const trigger = blockedClick.current;
    if (event.detail && trigger?.contains(event.target as Node)) {
      blockedClick.current = null;
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function attachThumbnail(image: HTMLImageElement | null) {
    thumbnail.current = image;
    const bounds = geometry.current;
    if (!image || !bounds) return;
    image.style.width = `${bounds.width}px`;
    image.style.height = `${bounds.height}px`;
    positionThumbnail(image, position.current, bounds.grab);
  }

  return { photo, dropFolder, start, cancel, suppressPreview, attachThumbnail };
}

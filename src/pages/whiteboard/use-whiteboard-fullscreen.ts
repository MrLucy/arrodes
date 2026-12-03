import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useRef, useState } from "react";

import { whiteboardError } from "./whiteboard-api";

type FullscreenSession = {
  nativeWindow: ReturnType<typeof getCurrentWindow>;
  restoreWindow: boolean;
  observedFullscreen: boolean;
};

export function useWhiteboardFullscreen() {
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const session = useRef<FullscreenSession | null>(null);
  const pending = useRef<Promise<void> | null>(null);
  const mounted = useRef(false);

  const toggle = useCallback(() => {
    if (pending.current) return;
    setBusy(true);
    setError("");

    async function changeFullscreen() {
      const current = session.current;
      if (current) {
        if (current.restoreWindow)
          await current.nativeWindow.setFullscreen(false);
        session.current = null;
        if (mounted.current) setActive(false);
        return;
      }

      const nativeWindow = getCurrentWindow();
      const alreadyFullscreen = await nativeWindow.isFullscreen();
      if (!mounted.current) return;
      if (!alreadyFullscreen) await nativeWindow.setFullscreen(true);
      session.current = {
        nativeWindow,
        restoreWindow: !alreadyFullscreen,
        observedFullscreen:
          alreadyFullscreen ||
          (await nativeWindow.isFullscreen().catch(() => false)),
      };
      if (mounted.current) setActive(true);
    }

    pending.current = changeFullscreen()
      .catch((reason) => {
        if (mounted.current)
          setError(`无法切换白板全屏。${whiteboardError(reason)}`);
      })
      .finally(() => {
        pending.current = null;
        if (mounted.current) setBusy(false);
      });
  }, []);

  useEffect(() => {
    mounted.current = true;

    async function syncFullscreen() {
      const current = session.current;
      if (!current || pending.current) return;
      const fullscreen = await current.nativeWindow
        .isFullscreen()
        .catch(() => null);
      if (!mounted.current || session.current !== current || pending.current)
        return;

      // On macOS a resize may arrive before the native transition completes.
      if (fullscreen === true) current.observedFullscreen = true;
      else if (fullscreen === false && current.observedFullscreen) {
        session.current = null;
        setActive(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || !session.current) return;
      toggle();
    }

    window.addEventListener("resize", syncFullscreen);
    window.addEventListener("focus", syncFullscreen);
    window.addEventListener("keydown", handleEscape, true);
    return () => {
      mounted.current = false;
      window.removeEventListener("resize", syncFullscreen);
      window.removeEventListener("focus", syncFullscreen);
      window.removeEventListener("keydown", handleEscape, true);

      function restoreWindow() {
        const current = session.current;
        if (mounted.current || !current) return;
        session.current = null;
        if (current.restoreWindow)
          void current.nativeWindow.setFullscreen(false).catch(console.error);
      }

      if (pending.current) void pending.current.then(restoreWindow);
      else restoreWindow();
    };
  }, [toggle]);

  return { active, busy, error, toggle };
}

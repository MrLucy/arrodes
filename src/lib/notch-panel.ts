import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { useEffect, useEffectEvent, useState } from "react";

export const supportsNotchPanel =
  isTauri() && navigator.userAgent.includes("Macintosh");

type NotchInteractiveContent = "upload-file" | "voice";
export type NotchPanelContent = NotchInteractiveContent | "podcast";
export type NotchPoint = [x: number, y: number];

export type NotchPanelSize = {
  width?: number;
  height?: number;
};

type NotchState = [content: NotchPanelContent | null, drag: NotchPoint | null];

export type NotchDroppedFile = {
  name: string;
  path: string;
  size: number;
  thumbnail: string | null;
  point: NotchPoint;
};

export function pickNotchUpload(): Promise<NotchDroppedFile | null> {
  return invoke("pick_notch_upload");
}

type NotchFileDrop = { Ok: NotchDroppedFile } | { Err: string };

let podcastUpdate = Promise.resolve();

export function setNotchPodcastPlaying(playing: boolean) {
  if (!supportsNotchPanel) return;
  podcastUpdate = podcastUpdate
    .then(() => invoke<void>("set_notch_podcast_playing", { playing }))
    .catch(console.error);
}

/** Dimensions are in macOS points. */
export async function openNotchPanel({
  content = "upload-file",
  width,
  height,
}: NotchPanelSize & { content?: NotchInteractiveContent } = {}): Promise<void> {
  if (
    [width, height].some(
      (size) => size !== undefined && (!Number.isFinite(size) || size <= 0),
    )
  ) {
    throw new RangeError("刘海面板的宽度和高度必须为有限的正数。");
  }

  await invoke("set_notch_panel_visible", {
    visible: true,
    content,
    width,
    height,
  });
}

export function closeNotchPanel(): Promise<void> {
  return invoke("set_notch_panel_visible", { visible: false });
}

export function markNotchPanelContentReady(
  content: NotchPanelContent,
): Promise<void> {
  return invoke("notch_panel_content_ready", { content });
}

export function useNotchPanelToggle() {
  const content = useNotchPanelContent();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function toggle(next: NotchInteractiveContent = "upload-file") {
    setPending(true);
    setError("");
    try {
      await (content === next
        ? closeNotchPanel()
        : openNotchPanel({ content: next }));
    } catch {
      setError("刘海面板切换失败，请重试。");
    } finally {
      setPending(false);
    }
  }

  return { content, pending, error, toggle };
}

export function useNotchPanelContent() {
  const [content, setContent] = useState<NotchPanelContent | null>(null);

  useEffect(() => {
    if (!supportsNotchPanel) return;
    let disposed = false;
    let receivedContent = false;

    function updateContent(next: NotchPanelContent | null) {
      if (disposed) return;
      setContent(next);
    }

    const subscription = listen<NotchPanelContent | null>(
      "notch-panel:content",
      ({ payload }) => {
        receivedContent = true;
        updateContent(payload);
      },
      { target: getCurrentWebviewWindow().label },
    );

    void subscription
      .then(() => invoke<NotchState>("get_notch_panel_state"))
      .then(([initialContent]) => {
        if (!receivedContent) updateContent(initialContent);
      })
      .catch(console.error);

    return () => {
      disposed = true;
      void subscription.then((unlisten) => unlisten()).catch(console.error);
    };
  }, []);

  return content;
}

export function useNotchPanelDrop(
  enabled: boolean,
  onDrop: (drop: NotchFileDrop) => void,
) {
  const [drag, setDrag] = useState<NotchPoint | null>(null);
  const receive = useEffectEvent(onDrop);

  useEffect(() => {
    if (!enabled || !supportsNotchPanel) return;
    let disposed = false;
    let receivedDrag = false;
    const options = { target: getCurrentWebviewWindow().label };

    async function receiveDrop() {
      if (disposed) return;
      const packets = await invoke<NotchFileDrop[]>("take_notch_drops");
      if (disposed) return;
      for (const packet of packets) {
        receive(packet);
      }
    }

    const dragSubscription = listen<NotchPoint | null>(
      "notch-panel:drag",
      ({ payload }) => {
        receivedDrag = true;
        if (!disposed) setDrag(payload);
      },
      options,
    );
    const dropSubscription = listen(
      "notch-panel:drop-ready",
      () => {
        void receiveDrop().catch(console.error);
      },
      options,
    );

    void dragSubscription
      .then(() => invoke<NotchState>("get_notch_panel_state"))
      .then(([, initialDrag]) => {
        if (!disposed && !receivedDrag) setDrag(initialDrag);
      })
      .catch(console.error);
    void dropSubscription.then(receiveDrop).catch(console.error);

    return () => {
      disposed = true;
      for (const subscription of [dragSubscription, dropSubscription]) {
        void subscription.then((unlisten) => unlisten()).catch(console.error);
      }
    };
  }, [enabled]);

  return enabled ? drag : null;
}

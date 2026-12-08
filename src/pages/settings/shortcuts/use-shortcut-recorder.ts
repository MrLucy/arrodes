import { useEffect, useEffectEvent, useState } from "react";

import {
  beginShortcutCapture,
  isModifierKey,
  modifierLabels,
  shortcutFromKeyEvent,
} from "@/lib/recording-shortcut";

/**
 * 录制录音快捷键：开始录制后直接按键盘上的组合键即可，
 * 捕获到合法组合键立刻回调，Esc 取消。
 */
export function useShortcutRecorder({
  active,
  onCapture,
  onCancel,
}: {
  active: boolean;
  onCapture: (shortcut: string) => void;
  onCancel: () => void;
}) {
  const [held, setHeld] = useState<string[]>([]);
  const [hint, setHint] = useState("");
  const capture = useEffectEvent(onCapture);
  const cancel = useEffectEvent(onCancel);

  useEffect(() => {
    if (!active) return;
    const release = beginShortcutCapture();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.isComposing) return;
      // 录制期间独占按键，避免触发搜索、表单提交等界面行为。
      event.preventDefault();
      event.stopPropagation();
      if (isModifierKey(event.key)) {
        setHeld(modifierLabels(event));
        return;
      }
      if (
        event.key === "Escape" &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        !event.shiftKey
      ) {
        cancel();
        return;
      }
      const result = shortcutFromKeyEvent(event);
      if ("error" in result) {
        setHeld(modifierLabels(event));
        setHint(result.error);
        return;
      }
      setHint("");
      capture(result.shortcut);
    }

    function handleKeyUp(event: KeyboardEvent) {
      setHeld(modifierLabels(event));
    }

    function handleBlur() {
      setHeld([]);
    }

    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("keyup", handleKeyUp, true);
    window.addEventListener("blur", handleBlur);
    return () => {
      release();
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("keyup", handleKeyUp, true);
      window.removeEventListener("blur", handleBlur);
    };
  }, [active]);

  return {
    held,
    hint,
    reset() {
      setHeld([]);
      setHint("");
    },
  };
}

import { useCallback, useEffect, useRef, useState } from "react";

import {
  saveWhiteboard,
  type Whiteboard,
  whiteboardError,
  type WhiteboardSummary,
} from "./whiteboard-api";

type Draft = {
  saved: Whiteboard;
  title: string;
  scene: string | (() => string);
};

function hasChanges(draft: Draft) {
  return draft.title !== draft.saved.title || draft.scene !== draft.saved.scene;
}

export function useWhiteboardSave(onSaved: (board: WhiteboardSummary) => void) {
  const draft = useRef<Draft | null>(null);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const hasPending = useCallback(() => {
    const current = draft.current;
    return (
      inFlight.current !== null || (current !== null && hasChanges(current))
    );
  }, []);

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    if (inFlight.current) return inFlight.current;

    const current = draft.current;
    if (!current || !hasChanges(current)) {
      setSaving(false);
      setSaveError("");
      return Promise.resolve(true);
    }

    setSaving(true);
    const work = async () => {
      try {
        while (hasChanges(current)) {
          const nextTitle = current.title;
          const nextScene =
            typeof current.scene === "function"
              ? current.scene()
              : current.scene;
          current.scene = nextScene;
          if (!hasChanges(current)) break;

          const updated = await saveWhiteboard(
            current.saved,
            nextTitle,
            nextScene === current.saved.scene ? null : nextScene,
          );
          current.saved = { ...updated, scene: nextScene };
          onSaved(updated);
        }
        setSaveError("");
        return true;
      } catch (error) {
        setSaveError(whiteboardError(error));
        return false;
      }
    };

    inFlight.current = work().finally(() => {
      inFlight.current = null;
      setSaving(false);
    });
    return inFlight.current;
  }, [onSaved]);

  const schedule = useCallback(() => {
    setSaving(true);
    if (inFlight.current || timer.current !== undefined) return;
    timer.current = window.setTimeout(() => void flush(), 700);
  }, [flush]);

  const begin = useCallback((board: Whiteboard) => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    draft.current = { saved: board, title: board.title, scene: board.scene };
    setTitle(board.title);
    setSaving(false);
    setSaveError("");
  }, []);

  const changeScene = useCallback(
    (id: string, scene: () => string) => {
      const current = draft.current;
      if (!current || current.saved.id !== id) return;
      current.scene = scene;
      schedule();
    },
    [schedule],
  );

  const rename = useCallback(
    (value: string) => {
      const current = draft.current;
      const nextTitle = value.trim();
      if (!current || !nextTitle || current.title === nextTitle) return;
      current.title = nextTitle;
      setTitle(nextTitle);
      schedule();
    },
    [schedule],
  );

  return {
    begin,
    changeScene,
    flush,
    hasPending,
    rename,
    saveError,
    saving,
    title,
  };
}

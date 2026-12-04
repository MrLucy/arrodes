import { invoke } from "@tauri-apps/api/core";
import { useCallback, useRef, useState } from "react";

import { listNotes } from "@/pages/notes/notes-api";
import {
  type RecordingLibrary,
  recordingName,
} from "@/pages/recordings/recording";

import { whiteboardError } from "./whiteboard-api";

const contentOrigin = "https://arrodes.invalid";
const contentLinkPattern =
  /^https:\/\/arrodes\.invalid\/(notes|recordings)\/([1-9]\d*)$/;

export const contentLabels = { notes: "笔记", recordings: "录音" } as const;
export type WhiteboardContentKind = keyof typeof contentLabels;
export type WhiteboardContentRef = { kind: WhiteboardContentKind; id: number };

type ContentText = { id: number; title: string; excerpt: string };
export type WhiteboardContentItem = ContentText &
  (
    { kind: "notes" } | { kind: "recordings"; path: string; durationMs: number }
  );

export function whiteboardContentLink({ kind, id }: WhiteboardContentRef) {
  return `${contentOrigin}/${kind}/${id}`;
}

export function whiteboardContentRef(link: string | null) {
  const match = link?.match(contentLinkPattern);
  if (!match) return null;
  const id = Number(match[2]);
  if (!Number.isSafeInteger(id)) return null;
  const kind: WhiteboardContentKind =
    match[1] === "notes" ? "notes" : "recordings";
  return { kind, id };
}

export function whiteboardContentRoute({ kind, id }: WhiteboardContentRef) {
  return `/${kind}?id=${id}`;
}

async function listContent(
  kind: WhiteboardContentKind,
): Promise<WhiteboardContentItem[]> {
  if (kind === "notes") {
    return (await listNotes()).map(({ id, title, summary }) => ({
      kind,
      id,
      title,
      excerpt: summary,
    }));
  }
  const library = await invoke<RecordingLibrary>("get_recording_library");
  return library.recordings.map((recording) => ({
    kind,
    id: recording.id,
    title: recordingName(recording),
    excerpt: recording.segments
      .slice(0, 6)
      .map(({ text }) => text.trim())
      .join(" ")
      .trim()
      .slice(0, 180),
    durationMs: recording.durationMs,
    path: recording.path,
  }));
}

type ContentSource =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; items: WhiteboardContentItem[] };

export function useWhiteboardContent() {
  const [sources, setSources] = useState<
    Partial<Record<WhiteboardContentKind, ContentSource>>
  >({});
  const loading = useRef(new Set<WhiteboardContentKind>());

  const load = useCallback((kind: WhiteboardContentKind) => {
    if (loading.current.has(kind)) return;
    loading.current.add(kind);
    setSources((current) =>
      current[kind]?.status === "ready"
        ? current
        : { ...current, [kind]: { status: "loading" } },
    );
    void listContent(kind)
      .then(
        (items) =>
          setSources((current) => ({
            ...current,
            [kind]: { status: "ready", items },
          })),
        (reason: unknown) =>
          setSources((current) => ({
            ...current,
            [kind]: { status: "error", message: whiteboardError(reason) },
          })),
      )
      .finally(() => loading.current.delete(kind));
  }, []);

  return { sources, load };
}

export type WhiteboardContentLibrary = ReturnType<typeof useWhiteboardContent>;

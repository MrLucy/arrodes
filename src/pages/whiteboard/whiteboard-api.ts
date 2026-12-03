import { invoke } from "@tauri-apps/api/core";

export type WhiteboardSummary = {
  id: string;
  title: string;
  sceneRevision: number;
  createdAt: string;
  updatedAt: string;
};

export type Whiteboard = WhiteboardSummary & { scene: string };

export function listWhiteboards() {
  return invoke<WhiteboardSummary[]>("list_whiteboards");
}

export function getWhiteboard(id: string) {
  return invoke<Whiteboard>("get_whiteboard", { id });
}

export function createWhiteboard(scene: string) {
  return invoke<Whiteboard>("create_whiteboard", { scene });
}

export function saveWhiteboard(
  board: WhiteboardSummary,
  title: string,
  scene: string | null,
) {
  return invoke<WhiteboardSummary>("save_whiteboard", {
    id: board.id,
    expectedRevision: board.sceneRevision,
    title,
    scene,
  });
}

export function whiteboardError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

import type { DroppedItem } from "./drop";

export type SendItem = { id: string; dedupeKey: string; name: string } & (
  { path: string; dropped?: never } | { dropped: DroppedItem; path?: never }
);

export type SendQueue = {
  items: SendItem[];
  duplicates: number;
  revision: number;
};

export const emptySendQueue: SendQueue = {
  items: [],
  duplicates: 0,
  revision: 0,
};

/** Paths chosen with the native dialog carry their own identity. */
export function pathKey(path: string) {
  return `path:${path.replace(/[/\\]+$/, "")}`;
}

/**
 * Dropped items expose no absolute path inside the webview, so identity is the
 * item name plus size and modification time. Sorting keeps a folder's entries
 * comparable across separate drags.
 */
export function droppedKey(item: DroppedItem) {
  return `drop:${item.entries
    .map(({ parts, file }) =>
      file
        ? `file:${parts.join("/")}:${file.size}:${file.lastModified}`
        : `dir:${parts.join("/")}`,
    )
    .sort()
    .join("\n")}`;
}

/** Append items, skipping every entry whose identity is already queued. */
export function addItems(queue: SendQueue, added: SendItem[]): SendQueue {
  const seen = new Set(queue.items.map((item) => item.dedupeKey));
  const fresh = added.filter((item) => {
    if (seen.has(item.dedupeKey)) return false;
    seen.add(item.dedupeKey);
    return true;
  });
  return {
    items: fresh.length ? [...queue.items, ...fresh] : queue.items,
    duplicates: added.length - fresh.length,
    revision: queue.revision + 1,
  };
}

export function removeItem(queue: SendQueue, id: string): SendQueue {
  return { ...queue, items: queue.items.filter((item) => item.id !== id) };
}

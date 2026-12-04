import { invoke } from "@tauri-apps/api/core";

type DropEntry = { parts: string[]; file: File | null };
export type DroppedItem = { name: string; entries: DropEntry[] };

const chunkSize = 512 * 1024;

async function readEntry(
  entry: FileSystemEntry,
  parent: string[],
  entries: DropEntry[],
) {
  const parts = [...parent, entry.name];
  if (parts.length > 64 || entries.length >= 20_000) {
    throw new Error("拖入的文件夹层级或项目数量过多。");
  }
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => {
      (entry as FileSystemFileEntry).file(resolve, reject);
    });
    entries.push({ parts, file });
    return;
  }
  if (!entry.isDirectory) throw new Error("无法读取拖入的项目。");
  entries.push({ parts, file: null });
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) break;
    for (const child of batch) await readEntry(child, parts, entries);
  }
}

export async function readDroppedItems(
  data: DataTransfer,
): Promise<DroppedItem[]> {
  // Capture the native drop entries before the drag data store becomes unavailable.
  const sources = Array.from(data.items)
    .filter((item) => item.kind === "file")
    .map((item) => item.webkitGetAsEntry?.() ?? item.getAsFile());
  const items = sources.length ? sources : Array.from(data.files);
  const result: DroppedItem[] = [];
  for (const item of items) {
    if (!item) throw new Error("无法读取拖入的项目。");
    const entries: DropEntry[] = [];
    if (item instanceof File) entries.push({ parts: [item.name], file: item });
    else await readEntry(item, [], entries);
    result.push({ name: item.name, entries });
  }
  return result;
}

export async function stageDroppedItems(
  items: DroppedItem[],
  progress: (moved: number, total: number) => void,
) {
  if (!items.length) return undefined;
  const entries = items.flatMap((item) => item.entries);
  const total = entries.reduce(
    (sum, entry) => sum + (entry.file?.size ?? 0),
    0,
  );
  let moved = 0;
  progress(moved, total);
  const id = await invoke<string>("begin_lan_drop", {
    entries: entries.map(({ parts, file }) => ({
      parts,
      bytes: file?.size ?? null,
    })),
  });
  try {
    let lastUpdate = performance.now();
    for (const [index, { file }] of entries.entries()) {
      if (!file) continue;
      for (let offset = 0; offset < file.size; offset += chunkSize) {
        const bytes = await file
          .slice(offset, offset + chunkSize)
          .arrayBuffer();
        await invoke("write_lan_drop_chunk", bytes, {
          headers: {
            "x-arrodes-drop": id,
            "x-arrodes-index": String(index),
            "x-arrodes-offset": String(offset),
          },
        });
        moved += bytes.byteLength;
        if (performance.now() - lastUpdate >= 150) {
          lastUpdate = performance.now();
          progress(moved, total);
        }
      }
    }
    return id;
  } catch (error) {
    await invoke("discard_lan_drop", { id }).catch(console.error);
    throw error;
  }
}

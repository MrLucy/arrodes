import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";

import {
  type Note,
  type NoteFolder,
  type NoteSummary,
  toSummary,
} from "./note";

const UNTITLED = "未命名";

/**
 * 浏览器预览没有 SQLite，用内存数据复现同样的读写行为，
 * 桌面端一律走 Tauri 命令操作笔记和文件夹表。
 */
let memoryNotes: Note[] | null = null;
let highestDeletedNoteId = 0;
const memoryFolders: NoteFolder[] = [];
const previewImages = new Map<string, { noteId: number; url: string }>();
const noteImagePath =
  /^images\/([\p{Alphabetic}\p{Number}_-]+\.(?:png|jpg|gif|webp|bmp|tiff|ico|avif))$/u;

export function isNoteImagePath(path: string) {
  return noteImagePath.test(path);
}

export function noteImageSrc(src: string, imageDirectory?: string) {
  // Markdown 渲染器会把非 ASCII 文件名百分号编码，先还原再解析。
  const path = decodeImagePath(src);
  const name = noteImagePath.exec(path)?.[1];
  if (!name) return src;
  if (!imageDirectory)
    return previewImages.get(src)?.url ?? previewImages.get(path)?.url ?? src;
  const separator = imageDirectory.startsWith("/") ? "/" : "\\";
  return convertFileSrc(`${imageDirectory}${separator}${name}`);
}

function decodeImagePath(src: string) {
  try {
    return decodeURIComponent(src);
  } catch {
    return src;
  }
}

export async function saveNoteImage(noteId: number, title: string, file: File) {
  if (isTauri()) {
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",", 2)[1]);
      reader.onerror = () => reject(new Error("无法读取剪贴板图片。"));
      reader.readAsDataURL(file);
    });
    return invoke<string>("save_note_image", { noteId, title, data });
  }

  if (!memory().some((note) => note.id === noteId))
    throw new Error("笔记不存在。");
  const extension = file.type.split("/")[1]?.replace(/^jpeg$/, "jpg");
  const name =
    Array.from(title.trim())
      .slice(0, 48)
      .join("")
      .replace(/[^\p{Alphabetic}\p{Number}_]+/gu, "-")
      .replace(/^-+|-+$/g, "") || UNTITLED;
  let timestamp = Date.now();
  let path = `images/${name}-${timestamp}.${extension}`;
  if (!noteImagePath.test(path)) throw new Error("不支持此图片格式。");
  while (previewImages.has(path)) {
    path = `images/${name}-${++timestamp}.${extension}`;
  }
  previewImages.set(path, { noteId, url: URL.createObjectURL(file) });
  return path;
}

function nowIso() {
  return new Date().toISOString();
}

function seedNotes(): Note[] {
  const stamp = Date.now();
  return [
    {
      id: 1,
      folderId: null,
      title: "项目启动会记录",
      summary: "本周目标、负责人和时间节点…",
      content:
        "# 项目启动会记录\n\n## 本周目标\n\n- 明确 MVP 范围\n- 排定验收时间\n\n## 分工\n\n- 前端：YG\n- 后端：YG\n\n> 会后把结论同步到周报。\n",
      markdownPath: null,
      podcastPath: null,
      podcastTranscript: "",
      createdAt: new Date(stamp - 60_000 * 90).toISOString(),
      updatedAt: new Date(stamp - 60_000 * 12).toISOString(),
    },
    {
      id: 2,
      folderId: null,
      title: "灵感速记",
      summary: "关于笔记与录音联动的几个想法…",
      content: "# 灵感速记\n\n笔记和录音应该共用一套时间轴。\n",
      markdownPath: null,
      podcastPath: null,
      podcastTranscript: "",
      createdAt: new Date(stamp - 60_000 * 600).toISOString(),
      updatedAt: new Date(stamp - 60_000 * 600).toISOString(),
    },
    {
      id: 3,
      folderId: null,
      title: "周报草稿",
      summary: "本周完成度与下周计划…",
      content: "# 周报草稿\n\n## 本周完成\n\n1. 笔记页骨架\n2. 右面板折叠\n",
      markdownPath: null,
      podcastPath: null,
      podcastTranscript: "",
      createdAt: new Date(stamp - 60_000 * 2_000).toISOString(),
      updatedAt: new Date(stamp - 60_000 * 2_000).toISOString(),
    },
  ];
}

function memory(): Note[] {
  memoryNotes ??= seedNotes();
  return memoryNotes;
}

function localSummary(content: string) {
  const lines = content
    .split("\n")
    .map((item) => item.trim())
    .filter(
      (item) =>
        item.length > 0 && !item.startsWith("```") && !item.startsWith("---"),
    );
  const line = lines.find((item) => !item.startsWith("#")) ?? lines[0];
  if (!line) return "";
  const text = line
    .replace(/^[#>\-*+|]+ */, "")
    .replace(/^\d+\. /, "")
    .replace(/[*_`]/g, "");
  return text.length > 80 ? `${text.slice(0, 80)}…` : text;
}

export async function listNotes(): Promise<NoteSummary[]> {
  if (!isTauri()) {
    return [...memory()]
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .map(toSummary);
  }
  return invoke<NoteSummary[]>("list_notes");
}

export async function listNoteFolders(): Promise<NoteFolder[]> {
  if (!isTauri()) return [...memoryFolders];
  return invoke<NoteFolder[]>("list_note_folders");
}

export async function createNoteFolder(
  name: string,
  parentId: number | null,
): Promise<NoteFolder> {
  if (isTauri())
    return invoke<NoteFolder>("create_note_folder", { name, parentId });

  name = name.trim();
  if (!name || /\p{Cc}/u.test(name)) {
    throw new Error("请输入有效的文件夹名称。");
  }
  requireMemoryFolder(parentId);
  if (
    memoryFolders.some(
      (folder) => folder.parentId === parentId && folder.name === name,
    )
  ) {
    throw new Error("已存在同名文件夹。");
  }
  const folder = { id: (memoryFolders.at(-1)?.id ?? 0) + 1, name, parentId };
  memoryFolders.push(folder);
  return folder;
}

export async function renameNoteFolder(
  id: number,
  name: string,
): Promise<NoteFolder> {
  if (isTauri()) return invoke<NoteFolder>("rename_note_folder", { id, name });

  name = name.trim();
  if (!name || /\p{Cc}/u.test(name)) {
    throw new Error("请输入有效的文件夹名称。");
  }
  const folder = memoryFolders.find((item) => item.id === id);
  if (!folder) throw new Error("找不到目标文件夹。");
  if (
    memoryFolders.some(
      (item) =>
        item.id !== id &&
        item.parentId === folder.parentId &&
        item.name === name,
    )
  ) {
    throw new Error("已存在同名文件夹。");
  }
  folder.name = name;
  return { ...folder };
}

export async function deleteNoteFolder(id: number): Promise<void> {
  if (isTauri()) return invoke("delete_note_folder", { id });

  const index = memoryFolders.findIndex((folder) => folder.id === id);
  if (index === -1) throw new Error("找不到目标文件夹。");
  if (
    memory().some((note) => note.folderId === id) ||
    memoryFolders.some((folder) => folder.parentId === id)
  ) {
    throw new Error("只能删除没有笔记或子文件夹的空文件夹。");
  }
  memoryFolders.splice(index, 1);
}

export async function moveNoteToFolder(id: number, folderId: number | null) {
  if (isTauri()) return invoke<void>("move_note_to_folder", { id, folderId });

  const note = memory().find((item) => item.id === id);
  if (
    !note ||
    (folderId !== null &&
      !memoryFolders.some((folder) => folder.id === folderId))
  ) {
    throw new Error("找不到该笔记或目标文件夹。");
  }
  note.folderId = folderId;
}

export async function getNote(id: number): Promise<Note> {
  if (!isTauri()) {
    const note = memory().find((item) => item.id === id);
    if (!note) throw new Error("笔记不存在。");
    return { ...note };
  }
  return invoke<Note>("get_note", { id });
}

function requireMemoryFolder(id: number | null) {
  if (id !== null && !memoryFolders.some((folder) => folder.id === id)) {
    throw new Error("找不到目标文件夹。");
  }
}

export async function createNote(folderId: number | null): Promise<Note> {
  if (!isTauri()) {
    requireMemoryFolder(folderId);
    const stamp = nowIso();
    const note: Note = {
      id:
        Math.max(highestDeletedNoteId, ...memory().map((item) => item.id)) + 1,
      folderId,
      title: UNTITLED,
      summary: "",
      content: "",
      markdownPath: null,
      podcastPath: null,
      podcastTranscript: "",
      createdAt: stamp,
      updatedAt: stamp,
    };
    memoryNotes = [note, ...memory()];
    return { ...note };
  }
  return invoke<Note>("create_note", { folderId });
}

export async function deleteNote(id: number) {
  if (isTauri()) return invoke<string | null>("delete_note", { id });
  const note = memory().find((item) => item.id === id);
  if (!note) throw new Error("笔记不存在。");
  memoryNotes = memory().filter((item) => item.id !== id);
  highestDeletedNoteId = Math.max(highestDeletedNoteId, id);
  for (const [path, image] of previewImages) {
    if (image.noteId !== id) continue;
    const other = memoryNotes.find(({ content }) =>
      content.split(/[^\p{Alphabetic}\p{Number}_./-]+/u).includes(path),
    );
    if (other) image.noteId = other.id;
    else {
      URL.revokeObjectURL(image.url);
      previewImages.delete(path);
    }
  }
  return null;
}

export async function saveNote(id: number, title: string, content: string) {
  if (!isTauri()) {
    const stamp = nowIso();
    memoryNotes = memory().map((item) =>
      item.id === id
        ? {
            ...item,
            title: title.trim() || UNTITLED,
            summary: localSummary(content),
            content,
            updatedAt: stamp,
          }
        : item,
    );
    const saved = memory().find((item) => item.id === id);
    if (!saved) throw new Error("笔记不存在。");
    return { ...saved };
  }
  return invoke<Note>("save_note", { id, title, content });
}

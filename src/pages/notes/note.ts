export type NoteSummary = {
  id: number;
  title: string;
  summary: string;
  createdAt: string;
  updatedAt: string;
};

export type Note = NoteSummary & {
  content: string;
  markdownPath: string | null;
  imageDirectory?: string;
  podcastPath: string | null;
  podcastTranscript: string;
};

export type NoteDraft = {
  id: number;
  title: string;
  content: string;
};

const timeFormat = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
});

export function summarize(note: NoteSummary) {
  return note.summary || "空白笔记";
}

/** 列表时间：当天只显示时:分，更早的显示日期。 */
export function formatNoteTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  return sameDay ? timeFormat.format(date) : dateFormat.format(date);
}

export function countWords(content: string) {
  return content.replace(/\s+/g, "").length;
}

export function toSummary(note: Note): NoteSummary {
  const { id, title, summary, createdAt, updatedAt } = note;
  return { id, title, summary, createdAt, updatedAt };
}

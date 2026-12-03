import {
  FileText,
  Image,
  type LucideIcon,
  Mic,
  NotebookPen,
} from "lucide-react";

import type { WorkspaceTurn } from "./use-workspace-chat";

const tools: Record<string, { label: string; icon: LucideIcon }> = {
  search_notes: { label: "搜索笔记", icon: NotebookPen },
  read_note: { label: "读取笔记", icon: NotebookPen },
  search_recordings: { label: "搜索录音", icon: Mic },
  read_recording: { label: "读取录音转写", icon: Mic },
  search_gallery: { label: "搜索画廊", icon: Image },
};

export function describeTool(name: string) {
  return tools[name] ?? { label: "查询资料", icon: FileText };
}

export function agentStatusLabel(turn: WorkspaceTurn) {
  const tool = turn.activities.find(
    (activity) => activity.type === "tool" && activity.pending,
  );
  if (tool?.type === "tool") return `正在${describeTool(tool.name).label}`;
  if (turn.phase === "answering") return "正在生成回复";
  if (turn.phase === "thinking") return "正在推理";
  return turn.activities.length ? "正在整理查询结果" : "正在等待模型响应";
}

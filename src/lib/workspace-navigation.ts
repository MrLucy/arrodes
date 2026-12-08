import { useEffect } from "react";

export const workspaceShortcut = /Mac/.test(navigator.platform)
  ? "⌘ K"
  : "Ctrl K";

export type JumpKind =
  "note" | "recording" | "photo" | "album" | "whiteboard" | "settings";

export type WorkspaceJump = {
  to: string;
  title: string;
  kind: JumpKind;
};

const recentKey = "arrodes.workspace-jumps";

export const settingsJumps: WorkspaceJump[] = [
  { to: "/settings/appearance", title: "主题设置", kind: "settings" },
  { to: "/settings/configuration", title: "配置项", kind: "settings" },
  { to: "/settings/shortcuts", title: "快捷键", kind: "settings" },
  { to: "/settings/models", title: "模型配置", kind: "settings" },
  { to: "/settings/usage", title: "用量统计", kind: "settings" },
  { to: "/settings/lan", title: "设备互传设置", kind: "settings" },
  {
    to: "/settings/appearance#theme-mode-heading",
    title: "主题模式",
    kind: "settings",
  },
  {
    to: "/settings/configuration#gallery-storage-heading",
    title: "画廊存储目录",
    kind: "settings",
  },
  {
    to: "/settings/models#speech-recognition-heading",
    title: "语音识别",
    kind: "settings",
  },
  {
    to: "/settings/shortcuts#recording-shortcuts-heading",
    title: "录音快捷键",
    kind: "settings",
  },
  { to: "/settings/lan#lan-device-name", title: "设备名称", kind: "settings" },
];

export function workspaceRoute(
  pathname: string,
  values: Record<string, string | number | null | undefined>,
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null) params.set(key, String(value));
  }
  const search = params.toString();
  return search ? `${pathname}?${search}` : pathname;
}

export function recentWorkspaceJumps(): WorkspaceJump[] {
  try {
    const items: WorkspaceJump[] = JSON.parse(
      localStorage.getItem(recentKey) ?? "[]",
    );
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

function saveRecentJumps(jumps: WorkspaceJump[]) {
  try {
    localStorage.setItem(recentKey, JSON.stringify(jumps.slice(0, 60)));
  } catch {
    // Navigation still works when persistent storage is unavailable.
  }
}

export function forgetWorkspaceJump(to: string) {
  saveRecentJumps(recentWorkspaceJumps().filter((jump) => jump.to !== to));
}

export function useRememberWorkspaceJump(
  kind: JumpKind,
  to: string | undefined,
  title: string | undefined,
) {
  useEffect(() => {
    if (!to || !title) return;
    const recent = recentWorkspaceJumps().filter((jump) => jump.to !== to);
    saveRecentJumps([{ kind, to, title }, ...recent]);
  }, [kind, title, to]);
}

export function matchingTerm(text: string, term: string) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(escaped, "iu").exec(text);
}

import { isTauri } from "@tauri-apps/api/core";

export const supportsWindowsRecording =
  isTauri() && navigator.userAgent.includes("Windows");

type ModifierState = {
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
};

export type ShortcutCapture = { shortcut: string } | { error: string };

/**
 * 只有这些按键能完整往返 `set_recording_shortcut`：
 * 后端用 `format_shortcut` 输出 Code 名称（去掉 Key、Digit 前缀），
 * 再用 `Shortcut::from_str` 解析，因此名称必须与解析表一致。
 */
const NAMED_KEYS = new Set([
  "Backquote",
  "Backslash",
  "BracketLeft",
  "BracketRight",
  "Pause",
  "Comma",
  "Equal",
  "Minus",
  "Period",
  "Quote",
  "Semicolon",
  "Slash",
  "Backspace",
  "CapsLock",
  "Enter",
  "Space",
  "Tab",
  "Escape",
  "Delete",
  "End",
  "Home",
  "Insert",
  "PageDown",
  "PageUp",
  "PrintScreen",
  "ScrollLock",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "NumLock",
  "NumpadAdd",
  "NumpadDecimal",
  "NumpadDivide",
  "NumpadEnter",
  "NumpadEqual",
  "NumpadMultiply",
  "NumpadSubtract",
  ...Array.from({ length: 12 }, (_, index) => `F${index + 1}`),
  ...Array.from({ length: 10 }, (_, index) => `Numpad${index}`),
]);

const MODIFIER_KEYS = new Set([
  "Alt",
  "AltGraph",
  "Control",
  "Meta",
  "OS",
  "Shift",
  "Super",
]);

let activeCaptures = 0;

/**
 * 录制组合键期间界面独占键盘，其他全局监听器（例如 ⌘K 搜索）据此跳过，
 * 避免按键被界面行为抢走。
 */
export function beginShortcutCapture() {
  activeCaptures += 1;
  return () => {
    activeCaptures = Math.max(0, activeCaptures - 1);
  };
}

export function isCapturingShortcut() {
  return activeCaptures > 0;
}

/** 与后端 `format_shortcut` 的修饰键顺序保持一致：Ctrl、Alt、Shift、Cmd。 */
export function modifierLabels(state: ModifierState) {
  const labels: string[] = [];
  if (state.ctrlKey) labels.push("Ctrl");
  if (state.altKey) labels.push("Alt");
  if (state.shiftKey) labels.push("Shift");
  if (state.metaKey) labels.push("Cmd");
  return labels;
}

export function isModifierKey(key: string) {
  return MODIFIER_KEYS.has(key);
}

export function shortcutKeyLabel(code: string) {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1];
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return digit[1];
  return NAMED_KEYS.has(code) ? code : null;
}

/**
 * 把一次按键转换成后端能注册的字符串，例如 `Cmd+E`。
 * 与后端一致：组合键必须含 Ctrl、Alt 或 Cmd，单独 Shift 不算修饰键。
 */
export function shortcutFromKeyEvent(event: KeyboardEvent): ShortcutCapture {
  const key = shortcutKeyLabel(event.code);
  if (!key) {
    return { error: "这个按键暂不支持，请改用字母、数字或功能键。" };
  }
  if (!event.ctrlKey && !event.altKey && !event.metaKey) {
    return { error: "请按住 Ctrl、Alt 或 Cmd 再按一个键。" };
  }
  return { shortcut: [...modifierLabels(event), key].join("+") };
}

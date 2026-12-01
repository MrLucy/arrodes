import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export type Theme = "light" | "dark";

const storageKey = "arrodes:theme";

export function getTheme(): Theme {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle("dark", theme === "dark");

  if (isTauri()) {
    void getCurrentWindow().setTheme(theme).catch(console.error);
  }
}

export function initializeTheme() {
  let theme = getTheme();
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === "light" || saved === "dark") theme = saved;
  } catch (error) {
    console.error(error);
  }
  applyTheme(theme);
}

export function setTheme(theme: Theme) {
  applyTheme(theme);
  try {
    localStorage.setItem(storageKey, theme);
  } catch (error) {
    console.error(error);
  }
}

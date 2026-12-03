import type {
  AppState,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";
import { type RefObject, useCallback, useRef, useState } from "react";

type NativeMenu = NonNullable<AppState["contextMenu"]>;

type MenuItem = {
  id: string;
  label: string;
  shortcut: string;
  button: HTMLButtonElement;
  destructive: boolean;
  checked?: boolean;
};

export type WhiteboardMenu = {
  anchor: { getBoundingClientRect: () => DOMRect; contextElement: HTMLElement };
  groups: MenuItem[][];
  host: HTMLElement;
};

export function useWhiteboardContextMenu(
  section: RefObject<HTMLElement | null>,
) {
  const api = useRef<ExcalidrawImperativeAPI | null>(null);
  const lastMenu = useRef<NativeMenu | null>(null);
  const [menu, setMenu] = useState<WhiteboardMenu | null>(null);

  const attach = useCallback((editor: ExcalidrawImperativeAPI) => {
    api.current = editor;
  }, []);

  function sync(nativeMenu: NativeMenu | null) {
    if (nativeMenu === lastMenu.current) return;
    if (!nativeMenu) {
      lastMenu.current = null;
      setMenu(null);
      return;
    }

    const editor = section.current?.querySelector<HTMLElement>(".excalidraw");
    const list = editor?.querySelector<HTMLUListElement>(".context-menu");
    const host = list?.parentElement;
    if (!editor || !list || !host) return;
    const groups = readGroups(list, nativeMenu);
    if (groups.length === 0) return;

    // Excalidraw owns hit testing, action visibility and execution. Keeping the
    // custom popup inside its popover also preserves native outside dismissal.
    list.hidden = true;
    lastMenu.current = nativeMenu;
    setMenu({
      anchor: {
        contextElement: editor,
        getBoundingClientRect: () => {
          const { x, y } = editor.getBoundingClientRect();
          return new DOMRect(x + nativeMenu.left, y + nativeMenu.top);
        },
      },
      groups,
      host,
    });
  }

  const dismiss = useCallback(
    (restoreFocus: boolean) => {
      api.current?.updateScene({ appState: { contextMenu: null } });
      if (restoreFocus)
        section.current?.querySelector<HTMLElement>(".excalidraw")?.focus();
    },
    [section],
  );

  return { attach, dismiss, menu, sync };
}

function readGroups(list: HTMLUListElement, nativeMenu: NativeMenu) {
  const checkboxes = new Set<string>(
    nativeMenu.items.flatMap((item) =>
      item && item !== "separator" && item.checked ? [item.name] : [],
    ),
  );
  const groups: MenuItem[][] = [[]];
  for (const row of list.children) {
    if (row.tagName === "HR") {
      groups.push([]);
      continue;
    }

    const id = row.getAttribute("data-testid");
    const button = row.querySelector("button");
    const label = row
      .querySelector(".context-menu-item__label")
      ?.textContent?.trim();
    if (!id || !button || !label) continue;

    groups.at(-1)?.push({
      id,
      label,
      shortcut: row.querySelector("kbd")?.textContent?.trim() ?? "",
      button,
      destructive: button.classList.contains("dangerous"),
      checked: checkboxes.has(id)
        ? button.classList.contains("checkmark")
        : undefined,
    });
  }
  return groups.filter((group) => group.length > 0);
}

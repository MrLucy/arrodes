import { Fragment, useEffect, useRef } from "react";

import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
} from "@/components/ui/context-menu";

import type { WhiteboardMenu } from "./use-whiteboard-context-menu";

export function WhiteboardContextMenu({
  menu,
  onDismiss,
}: {
  menu: WhiteboardMenu;
  onDismiss: (restoreFocus: boolean) => void;
}) {
  const popup = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const { host } = menu;
    // The menu backdrop is inside Excalidraw's popover, so its outside handler
    // never sees presses on the backdrop.
    function dismissOnBackdrop(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !popup.current?.contains(event.target)
      ) {
        onDismiss(false);
      }
    }
    host.addEventListener("pointerdown", dismissOnBackdrop);
    return () => host.removeEventListener("pointerdown", dismissOnBackdrop);
  }, [menu, onDismiss]);

  return (
    <ContextMenu
      open
      onOpenChange={(open, details) => {
        if (!open && details.reason !== "item-press") {
          onDismiss(details.reason === "escape-key");
        }
      }}
    >
      <ContextMenuContent
        anchor={menu.anchor}
        aria-label="白板右键菜单"
        className="max-h-[min(26rem,var(--available-height))] min-w-52"
        collisionBoundary={menu.anchor.contextElement}
        container={menu.host}
        finalFocus={false}
        ref={popup}
        side="bottom"
      >
        {menu.groups.map((group, index) => (
          <Fragment key={group[0].id}>
            {index > 0 && <ContextMenuSeparator />}
            <ContextMenuGroup>
              {group.map(
                ({ id, label, shortcut, button, destructive, checked }) => {
                  const content = (
                    <>
                      <span className="min-w-0 flex-1">{label}</span>
                      {shortcut && (
                        <ContextMenuShortcut className="pl-2">
                          {shortcut}
                        </ContextMenuShortcut>
                      )}
                    </>
                  );
                  const execute = () => button.click();
                  return checked === undefined ? (
                    <ContextMenuItem
                      key={id}
                      onClick={execute}
                      variant={destructive ? "destructive" : "default"}
                    >
                      {content}
                    </ContextMenuItem>
                  ) : (
                    <ContextMenuCheckboxItem
                      key={id}
                      checked={checked}
                      onClick={execute}
                      closeOnClick
                    >
                      {content}
                    </ContextMenuCheckboxItem>
                  );
                },
              )}
            </ContextMenuGroup>
          </Fragment>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  );
}

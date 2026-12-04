import { Maximize, Minimize } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";

export function WhiteboardToolbarActions({
  canvasSection,
  children,
}: {
  canvasSection: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const [slot] = useState(() => {
    const element = document.createElement("span");
    element.className = "whiteboard-toolbar-actions";
    return element;
  });

  useLayoutEffect(() => {
    const section = canvasSection.current;
    if (!section) return;

    // The SDK has no slot between drawing tools. Reattach when its toolbar
    // changes layout or reappears after leaving view mode.
    function attach() {
      const moreTools = section?.querySelector(
        ".App-toolbar__extra-tools-trigger",
      );
      if (moreTools) {
        if (slot.nextElementSibling !== moreTools) moreTools.before(slot);
      } else if (section && slot.parentElement !== section) {
        section.append(slot);
      }
    }

    attach();
    const observer = new MutationObserver(attach);
    observer.observe(section, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      slot.remove();
    };
  }, [canvasSection, slot]);

  return createPortal(children, slot);
}

export function WhiteboardFullscreenButton({
  active,
  busy,
  onToggle,
}: {
  active: boolean;
  busy: boolean;
  onToggle: () => void;
}) {
  const label = active ? "退出白板全屏" : "白板全屏";
  return (
    <Button
      aria-label={label}
      aria-pressed={active}
      disabled={busy}
      onClick={onToggle}
      size="icon"
      title={active ? `${label}（Esc）` : label}
      variant="ghost"
    >
      {active ? (
        <Minimize aria-hidden="true" />
      ) : (
        <Maximize aria-hidden="true" />
      )}
    </Button>
  );
}

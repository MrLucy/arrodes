import { Maximize, Minimize } from "lucide-react";
import { type RefObject, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";

export function WhiteboardFullscreenButton({
  active,
  busy,
  canvasSection,
  onToggle,
}: {
  active: boolean;
  busy: boolean;
  canvasSection: RefObject<HTMLElement | null>;
  onToggle: () => void;
}) {
  const [slot] = useState(() => {
    const element = document.createElement("span");
    element.className = "whiteboard-fullscreen-slot";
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

  const label = active ? "退出白板全屏" : "白板全屏";
  return createPortal(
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
    </Button>,
    slot,
  );
}

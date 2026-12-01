import { useEffect } from "react";

import {
  closeNotchPanel,
  markNotchPanelContentReady,
  supportsNotchPanel,
  useNotchPanelContent,
} from "@/lib/notch-panel";
import TopUploadFilePanel from "@/top-panel/upload-file";
import VoicePanel from "@/top-panel/voice-panel";

export function NotchPanelPage() {
  const content = useNotchPanelContent();
  const activePanel = content ?? "upload-file";

  useEffect(() => {
    if (!supportsNotchPanel) return;
    void markNotchPanelContentReady(activePanel).catch(console.error);
  }, [activePanel]);

  useEffect(() => {
    if (!content || !supportsNotchPanel) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") void closeNotchPanel().catch(console.error);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [content]);

  return (
    <main className="min-h-dvh bg-black">
      <div hidden={activePanel === "voice"}>
        <TopUploadFilePanel nativeDrop />
      </div>
      {content === "voice" && <VoicePanel />}
    </main>
  );
}

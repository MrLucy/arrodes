import "./podcast-indicator.css";

import { useEffect } from "react";

import {
  closeNotchPanel,
  markNotchPanelContentReady,
  supportsNotchPanel,
  useNotchPanelContent,
} from "@/lib/notch-panel";
import { LanInbox } from "@/pages/lan/inbox";
import TopUploadFilePanel from "@/top-panel/upload-file";
import VoicePanel from "@/top-panel/voice-panel";

export function NotchPanelPage() {
  const content = useNotchPanelContent();
  const activePanel = content ?? "upload-file";

  useEffect(() => {
    if (!supportsNotchPanel || activePanel === "voice") return;
    void markNotchPanelContentReady(activePanel).catch(console.error);
  }, [activePanel]);

  useEffect(() => {
    if (!content || content === "podcast" || !supportsNotchPanel) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") void closeNotchPanel().catch(console.error);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [content]);

  return (
    <main className="min-h-dvh bg-overlay" data-theme="dark">
      <div hidden={activePanel !== "upload-file"}>
        <TopUploadFilePanel nativeDrop />
      </div>
      {content === "voice" && <VoicePanel />}
      {content === "lan-receive" && <LanInbox compact />}
      {content === "podcast" && (
        <div className="notch-podcast-status" role="status">
          <div aria-hidden="true" className="notch-podcast-levels">
            <span />
            <span />
            <span />
            <span />
            <span />
          </div>
          <span>正在播放播客</span>
        </div>
      )}
    </main>
  );
}

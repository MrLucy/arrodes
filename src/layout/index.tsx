import { invoke } from "@tauri-apps/api/core";
import { useLayoutEffect, useRef, useState } from "react";
import { Outlet, useLocation, useMatch } from "react-router";

import { supportsNotchPanel } from "@/lib/notch-panel";
import { supportsWindowsRecording } from "@/lib/recording-shortcut";
import {
  settingsJumps,
  useRememberWorkspaceJump,
} from "@/lib/workspace-navigation";
import { AssistantPage } from "@/pages/assistant";
import { LanInbox } from "@/pages/lan/inbox";
import { UploadsPage } from "@/pages/uploads";

import { CommandPalette } from "./command-palette";
import { RecordingDialog } from "./recording-dialog";
import AppSidebar from "./sidebar";

export function AppLayout() {
  const { pathname, hash } = useLocation();
  const showAssistant = useMatch("/") !== null;
  const showUploads = useMatch("/uploads") !== null;
  const inSettings = useMatch("/settings/*") !== null;
  const pageScroll = useRef<HTMLDivElement>(null);
  const recorder = useRef<{ start: () => void }>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const settings = settingsJumps.find((jump) => jump.to === pathname + hash);
  useRememberWorkspaceJump("settings", settings?.to, settings?.title);

  async function startRecording() {
    if (supportsNotchPanel) await invoke("start_palette_recording");
    else recorder.current?.start();
  }

  useLayoutEffect(() => {
    pageScroll.current?.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="flex h-dvh w-full bg-background" data-slot="app-layout">
      <AppSidebar
        inSettings={inSettings}
        onSearch={() => setPaletteOpen(true)}
      />
      <div className="min-w-0 flex-1 p-1.5 bg-sidebar" data-slot="app-content">
        <div
          ref={pageScroll}
          data-slot="app-page"
          className="size-full overflow-y-auto overscroll-y-contain bg-background rounded-lg border"
        >
          <div hidden={!showAssistant} className="h-full">
            <AssistantPage visible={showAssistant} />
          </div>
          {/* Keep staged files and their previews available across navigation. */}
          <div hidden={!showUploads}>
            <UploadsPage />
          </div>
          <Outlet />
        </div>
      </div>
      {!supportsNotchPanel && <LanInbox />}
      {supportsWindowsRecording && <RecordingDialog ref={recorder} />}
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onRecord={
          supportsNotchPanel || supportsWindowsRecording
            ? startRecording
            : undefined
        }
      />
    </div>
  );
}

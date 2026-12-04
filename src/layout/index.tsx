import { useLayoutEffect, useRef } from "react";
import { Outlet, useLocation, useMatch } from "react-router";

import { supportsNotchPanel } from "@/lib/notch-panel";
import { AssistantPage } from "@/pages/assistant";
import { LanInbox } from "@/pages/lan/inbox";
import { UploadsPage } from "@/pages/uploads";

import AppSidebar from "./sidebar";

export function AppLayout() {
  const { pathname } = useLocation();
  const showAssistant = useMatch("/") !== null;
  const showUploads = useMatch("/uploads") !== null;
  const inSettings = useMatch("/settings/*") !== null;
  const pageScroll = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    pageScroll.current?.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="flex h-dvh w-full bg-background" data-slot="app-layout">
      <AppSidebar inSettings={inSettings} />
      <div className="min-w-0 flex-1" data-slot="app-content">
        <div
          ref={pageScroll}
          data-slot="app-page"
          className="size-full overflow-y-auto overscroll-y-contain bg-background"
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
    </div>
  );
}

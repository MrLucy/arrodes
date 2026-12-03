import { useLayoutEffect, useRef } from "react";
import { Outlet, useLocation, useMatch } from "react-router";

import { AssistantPage } from "@/pages/assistant";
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
    <div className="flex h-dvh w-full" data-slot="app-layout">
      <AppSidebar inSettings={inSettings} />
      <div className="min-w-0 flex-1 bg-sidebar p-2" data-slot="app-content">
        <div
          ref={pageScroll}
          data-slot="app-page"
          className="size-full overflow-y-auto overscroll-y-contain rounded-lg bg-background p-0.5"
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
    </div>
  );
}

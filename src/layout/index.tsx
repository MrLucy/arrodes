import { useLayoutEffect, useRef } from "react";
import { Outlet, useLocation, useMatch } from "react-router";

import { HomePage } from "@/pages/home";

import AppSidebar from "./sidebar";

export function AppLayout() {
  const { pathname } = useLocation();
  const showWorkspace = useMatch("/") !== null;
  const inSettings = useMatch("/settings/*") !== null;
  const pageScroll = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    pageScroll.current?.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="flex h-dvh w-full overflow-clip">
      <AppSidebar inSettings={inSettings} />
      <div className="min-w-0 flex-1 bg-sidebar p-2">
        <div
          ref={pageScroll}
          className="size-full overflow-y-auto overscroll-y-contain rounded-lg bg-background p-0.5"
        >
          {/* Keep staged files and their previews available across navigation. */}
          <div hidden={!showWorkspace}>
            <HomePage />
          </div>
          <Outlet />
        </div>
      </div>
    </div>
  );
}

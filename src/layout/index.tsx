import { Outlet, useMatch } from "react-router";

import { cn } from "@/lib/utils";
import { HomePage } from "@/pages/home";

import AppSidebar from "./sidebar";

export function AppLayout() {
  const showWorkspace = useMatch("/") !== null;
  const inSettings = useMatch("/settings/*") !== null;

  return (
    <div
      className={cn(
        "flex w-full items-stretch justify-between",
        inSettings ? "h-dvh overflow-clip" : "min-h-dvh",
      )}
    >
      <AppSidebar inSettings={inSettings} />
      <div
        className={cn(
          "min-w-0 flex-1",
          inSettings && "relative overflow-y-auto overscroll-y-contain",
        )}
      >
        {/* Keep staged files and their previews available while settings are open. */}
        <div hidden={!showWorkspace}>
          <HomePage />
        </div>
        <Outlet />
      </div>
    </div>
  );
}

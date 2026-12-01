import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  ChartNoAxesColumn,
  Cpu,
  FolderOpen,
  Images,
  LayoutGrid,
  Mic,
  NotebookPen,
  Palette,
  Settings,
  Settings2,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { Link } from "react-router";

import { SidebarRow } from "./row";

const headerActionClassName =
  "grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sidebar-ring disabled:bg-transparent disabled:text-muted-foreground disabled:opacity-50";

function SidebarGroup({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const headingId = useId();

  return (
    <div>
      <h2
        id={headingId}
        className="px-3 pb-1 text-xs font-medium text-muted-foreground"
      >
        {title}
      </h2>
      <ul
        aria-labelledby={headingId}
        className="flex flex-col gap-0.5"
        role="list"
      >
        {children}
      </ul>
    </div>
  );
}

const AppSidebar = ({ inSettings }: { inSettings: boolean }) => {
  const desktop = isTauri();
  const [openingDirectory, setOpeningDirectory] = useState(false);
  const [directoryError, setDirectoryError] = useState("");

  async function openConfigDirectory() {
    setOpeningDirectory(true);
    setDirectoryError("");
    try {
      await invoke("open_config_directory");
    } catch (error: unknown) {
      setDirectoryError(
        typeof error === "string" ? error : "无法打开应用配置目录。",
      );
    } finally {
      setOpeningDirectory(false);
    }
  }

  return (
    <aside
      aria-label={inSettings ? "Arrodes 设置" : "Arrodes 工作台"}
      data-tauri-drag-region
      className="flex w-36 shrink-0 flex-col border-r border-sidebar-border bg-sidebar pb-3 text-sidebar-foreground sm:w-48"
    >
      <div
        data-tauri-drag-region
        className="mb-1 flex h-9 shrink-0 items-center justify-end px-2 sm:px-3"
      >
        {inSettings ? (
          <button
            aria-label="打开配置目录"
            className={`${headerActionClassName} enabled:cursor-pointer`}
            disabled={!desktop || openingDirectory}
            onClick={() => void openConfigDirectory()}
            title={desktop ? "打开配置目录" : "请在桌面应用中打开配置目录"}
            type="button"
          >
            <FolderOpen aria-hidden="true" className="size-4 stroke-[1.75]" />
          </button>
        ) : (
          <Link
            aria-label="设置"
            className={headerActionClassName}
            title="设置"
            to="/settings/appearance"
          >
            <Settings aria-hidden="true" className="size-4 stroke-[1.75]" />
          </Link>
        )}
      </div>
      {inSettings && directoryError && (
        <p
          className="px-2 pb-2 text-xs break-words text-destructive"
          role="alert"
        >
          {directoryError}
        </p>
      )}
      <nav
        aria-label={inSettings ? "设置菜单" : "主页菜单"}
        className="px-2 sm:px-3"
      >
        <div className="flex flex-col gap-3 pt-3">
          {inSettings ? (
            <>
              <SidebarGroup title="通用">
                <SidebarRow icon={Palette} to="/settings/appearance">
                  主题设置
                </SidebarRow>
                <SidebarRow icon={Settings2} to="/settings/configuration">
                  配置项
                </SidebarRow>
              </SidebarGroup>
              <SidebarGroup title="模型">
                <SidebarRow icon={Cpu} to="/settings/models">
                  模型配置
                </SidebarRow>
                <SidebarRow icon={ChartNoAxesColumn} to="/settings/usage">
                  用量统计
                </SidebarRow>
              </SidebarGroup>
            </>
          ) : (
            <>
              <SidebarGroup title="工作台">
                <SidebarRow icon={LayoutGrid} to="/">
                  概览
                </SidebarRow>
                <SidebarRow icon={NotebookPen} to="/notes">
                  笔记
                </SidebarRow>
              </SidebarGroup>
              <SidebarGroup title="媒体">
                <SidebarRow icon={Images} to="/gallery">
                  画廊
                </SidebarRow>
                <SidebarRow icon={Mic} to="/recordings">
                  录音
                </SidebarRow>
              </SidebarGroup>
            </>
          )}
        </div>
      </nav>
      {inSettings && (
        <div className="mt-auto px-2 pt-3 sm:px-3">
          <ul role="list">
            <SidebarRow icon={ArrowLeft} to="/">
              返回工作台
            </SidebarRow>
          </ul>
        </div>
      )}
    </aside>
  );
};

export default AppSidebar;

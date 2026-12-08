import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  ChartNoAxesColumn,
  Cpu,
  FolderOpen,
  Images,
  Keyboard,
  MessageSquareText,
  Mic,
  Network,
  NotebookPen,
  Palette,
  Presentation,
  Search,
  Settings,
  Settings2,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { Link } from "react-router";

import { Kbd } from "@/components/ui/kbd";
import { workspaceShortcut } from "@/lib/workspace-navigation";

import { SidebarRow } from "./row";

const headerActionClassName =
  "grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sidebar-ring disabled:bg-transparent disabled:text-muted-foreground disabled:opacity-50";

const sidebarActionClassName =
  "flex min-h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-left hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sidebar-ring";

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
        className="sr-only pb-1 px-2.5 text-xs font-medium tracking-[0.02em] text-muted-foreground sm:not-sr-only"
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

const AppSidebar = ({
  inSettings,
  onSearch,
}: {
  inSettings: boolean;
  onSearch: () => void;
}) => {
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
      className="flex w-14 shrink-0 flex-col  border-sidebar-border bg-sidebar pb-3 text-sidebar-foreground sm:w-44 lg:w-48"
    >
      <div
        data-tauri-drag-region
        className="mb-2 flex h-10 shrink-0 items-center justify-center px-2 min-[800px]:justify-end sm:px-3"
      >
        {!inSettings && (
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
      {inSettings && (
        <div className="mb-3 shrink-0 px-2 sm:px-3">
          <div className="border-b border-sidebar-border pb-2">
            <Link
              className={`${sidebarActionClassName} text-sm/5 font-medium`}
              to="/"
            >
              <ArrowLeft
                aria-hidden="true"
                className="size-4 shrink-0 stroke-[1.75]"
              />
              <span className="sr-only sm:not-sr-only">返回工作台</span>
            </Link>
          </div>
        </div>
      )}
      <nav
        aria-label={inSettings ? "设置菜单" : "主页菜单"}
        className="min-h-0 overflow-y-auto px-2 sm:px-3"
      >
        <div className="flex flex-col gap-3">
          <button
            aria-keyshortcuts={
              workspaceShortcut === "⌘ K" ? "Meta+K" : "Control+K"
            }
            aria-label="全局搜索"
            className={`${sidebarActionClassName} justify-center text-sm sm:justify-start`}
            onClick={onSearch}
            title={`全局搜索 (${workspaceShortcut})`}
            type="button"
          >
            <Search
              aria-hidden="true"
              className="size-4 shrink-0 stroke-[1.75]"
            />
            <span className="sr-only sm:not-sr-only">全局搜索</span>
            <Kbd className="ml-auto hidden sm:inline-flex">
              {workspaceShortcut}
            </Kbd>
          </button>
          {inSettings ? (
            <>
              <SidebarGroup title="通用">
                <SidebarRow icon={Palette} to="/settings/appearance">
                  主题设置
                </SidebarRow>
                <SidebarRow icon={Settings2} to="/settings/configuration">
                  配置项
                </SidebarRow>
                <SidebarRow icon={Keyboard} to="/settings/shortcuts">
                  快捷键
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
              <ul className="border-t border-sidebar-border pt-2" role="list">
                <SidebarRow icon={Network} to="/settings/lan">
                  设备互传
                </SidebarRow>
              </ul>
            </>
          ) : (
            <>
              <ul role="list">
                <SidebarRow icon={MessageSquareText} to="/">
                  AI 助手
                </SidebarRow>
              </ul>
              <SidebarGroup title="内容库">
                <SidebarRow icon={NotebookPen} to="/notes">
                  笔记
                </SidebarRow>
                <SidebarRow icon={Mic} to="/recordings">
                  录音
                </SidebarRow>
                <SidebarRow icon={Images} to="/gallery">
                  画廊
                </SidebarRow>
                <SidebarRow icon={Presentation} to="/whiteboard">
                  白板
                </SidebarRow>
              </SidebarGroup>
              <ul className="border-t border-sidebar-border pt-2" role="list">
                <SidebarRow icon={Network} to="/lan">
                  设备互传
                </SidebarRow>
              </ul>
            </>
          )}
        </div>
      </nav>
      {inSettings && (
        <div className="mt-auto shrink-0 px-2 pt-3 sm:px-3">
          <div className="border-t border-sidebar-border pt-2">
            {directoryError && (
              <p
                className="px-3 pb-2 text-xs break-words text-destructive"
                role="alert"
              >
                {directoryError}
              </p>
            )}
            <button
              className={`${sidebarActionClassName} text-xs/4 text-muted-foreground disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-muted-foreground`}
              disabled={!desktop || openingDirectory}
              onClick={() => void openConfigDirectory()}
              title={desktop ? undefined : "请在桌面应用中打开配置目录"}
              type="button"
            >
              <FolderOpen
                aria-hidden="true"
                className="size-4 shrink-0 stroke-[1.75]"
              />
              <span className="sr-only sm:not-sr-only">打开配置目录</span>
            </button>
          </div>
        </div>
      )}
    </aside>
  );
};

export default AppSidebar;

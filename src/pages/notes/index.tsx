import "./notes.css";

import { Plus, Podcast, Search, Sparkles, X } from "lucide-react";
import { useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { NoteAiPanel } from "./ai-panel";
import { NotePodcastPanel } from "./podcast-panel";

const placeholderNotes = [
  {
    id: "note-1",
    title: "项目启动会记录",
    snippet: "本周目标、负责人和时间节点…",
    time: "10:24",
  },
  {
    id: "note-2",
    title: "灵感速记",
    snippet: "关于笔记与录音联动的几个想法…",
    time: "昨天",
  },
  {
    id: "note-3",
    title: "读书笔记 · 深度工作",
    snippet: "专注力是一种可训练的能力…",
    time: "周一",
  },
  {
    id: "note-4",
    title: "周报草稿",
    snippet: "本周完成度与下周计划…",
    time: "11/24",
  },
];

type PanelView = "ai" | "podcast";

const panelTitles: Record<PanelView, string> = {
  ai: "AI 助手",
  podcast: "播客",
};

export function NotesPage() {
  const [panelView, setPanelView] = useState<PanelView | null>(null);
  const [query, setQuery] = useState("");
  const panelId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const panelOpen = panelView !== null;

  return (
    <main
      aria-labelledby="notes-title"
      className="flex h-dvh min-w-0 flex-col bg-background"
    >
      <header className="media-page-header shrink-0" data-tauri-drag-region>
        <h1 className="shrink-0 whitespace-nowrap" id="notes-title">
          笔记
        </h1>

        <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
          <div className="notes-search flex h-7 w-40 min-w-0 items-center gap-1 rounded-lg border border-border bg-muted/25 pr-1 pl-2 text-muted-foreground focus-within:border-ring">
            <Search
              aria-hidden="true"
              className="size-3.5 shrink-0 stroke-[1.5]"
            />
            <input
              aria-label="搜索笔记"
              className="notes-search-input min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索笔记"
              ref={searchInput}
              type="search"
              value={query}
            />
            {query && (
              <Button
                aria-label="清除搜索"
                className="rounded-md text-muted-foreground [&_svg]:stroke-[1.5]"
                onClick={() => {
                  setQuery("");
                  searchInput.current?.focus();
                }}
                size="icon-xs"
                title="清除搜索"
                variant="ghost"
              >
                <X aria-hidden="true" />
              </Button>
            )}
          </div>

          <Button size="sm" title="新建笔记" type="button" variant="default">
            <Plus aria-hidden="true" data-icon="inline-start" />
            新建笔记
          </Button>

          <Button
            aria-controls={panelId}
            aria-expanded={panelView === "ai"}
            aria-label="AI 助手"
            className="[&_svg]:stroke-[1.5]"
            onClick={() =>
              setPanelView((view) => (view === "ai" ? null : "ai"))
            }
            size="icon-sm"
            title="AI 助手"
            variant="outline"
          >
            <Sparkles aria-hidden="true" className="size-4" />
          </Button>

          <Button
            aria-controls={panelId}
            aria-expanded={panelView === "podcast"}
            aria-label={panelView === "podcast" ? "收起播客" : "打开播客"}
            className="[&_svg]:stroke-[1.5]"
            onClick={() =>
              setPanelView((view) => (view === "podcast" ? null : "podcast"))
            }
            size="icon-sm"
            title={panelView === "podcast" ? "收起播客" : "打开播客"}
            variant="outline"
          >
            <Podcast aria-hidden="true" className="size-4" />
          </Button>
        </div>
      </header>

      <div className="notes-workspace">
        <aside aria-label="笔记列表" className="notes-list">
          <ul aria-label="笔记条目" className="notes-list-items" role="list">
            {placeholderNotes.map((note, index) => (
              <li key={note.id}>
                <div
                  className="notes-list-item"
                  data-active={index === 0 ? "true" : undefined}
                >
                  <div className="notes-list-item-head">
                    <span className="notes-list-item-title">{note.title}</span>
                    <span className="notes-list-item-time">{note.time}</span>
                  </div>
                  <span className="notes-list-item-snippet">
                    {note.snippet}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </aside>

        <section aria-label="笔记内容" className="notes-content">
          <div className="notes-document">
            <span className="notes-document-title">项目启动会记录</span>
            <div className="notes-document-meta">
              <span>更新于 10:24</span>
              <span aria-hidden="true">·</span>
              <span>524 字</span>
            </div>
            <div aria-hidden="true" className="notes-document-body">
              <span className="notes-placeholder-block h-3 w-11/12" />
              <span className="notes-placeholder-block h-3 w-10/12" />
              <span className="notes-placeholder-block h-3 w-full" />
              <span className="notes-placeholder-block h-3 w-9/12" />
              <span className="notes-placeholder-block h-3 w-8/12" />
              <span className="notes-placeholder-block h-3 w-11/12" />
              <span className="notes-placeholder-block h-3 w-7/12" />
            </div>
          </div>
        </section>

        <aside
          aria-hidden={!panelOpen}
          aria-label={panelView ? panelTitles[panelView] : "右侧面板"}
          className={cn(
            "notes-panel shrink-0 overflow-hidden",
            panelOpen ? "w-96" : "w-0",
          )}
          id={panelId}
          inert={!panelOpen}
        >
          <div
            className={cn(
              "notes-panel-inner flex w-96 flex-col",
              panelOpen ? "translate-x-0" : "translate-x-full",
            )}
          >
            <div className="notes-panel-header">
              <h2>{panelView ? panelTitles[panelView] : ""}</h2>
            </div>

            {panelView === "ai" && <NoteAiPanel />}
            {panelView === "podcast" && <NotePodcastPanel />}
          </div>
        </aside>
      </div>
    </main>
  );
}

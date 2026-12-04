import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { AudioLines, FilePlus2, NotebookPen, Search } from "lucide-react";
import { type RefObject, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { formatDuration } from "@/pages/recordings/recording";

import {
  contentLabels,
  type WhiteboardContentItem,
  type WhiteboardContentKind,
  type WhiteboardContentLibrary,
  whiteboardContentLink,
} from "./content";
import { appendWhiteboardElements } from "./scene-elements";

const contentKinds = ["notes", "recordings"] as const;

export function WhiteboardContentPicker({
  editor,
  library,
}: {
  editor: RefObject<ExcalidrawImperativeAPI | null>;
  library: WhiteboardContentLibrary;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<WhiteboardContentKind>("notes");
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const source = library.sources[kind];
  const search = query.trim().toLocaleLowerCase();
  const results =
    source?.status === "ready"
      ? source.items.filter(
          ({ title, excerpt }) =>
            title.toLocaleLowerCase().includes(search) ||
            excerpt.toLocaleLowerCase().includes(search),
        )
      : [];
  const label = contentLabels[kind];

  function changeOpen(next: boolean) {
    setOpen(next);
    if (next) {
      setQuery("");
      library.load(kind);
    }
  }

  function insert(item: WhiteboardContentItem) {
    const api = editor.current;
    if (!api) return;
    const [element] = convertToExcalidrawElements([
      {
        type: "rectangle",
        x: 0,
        y: 0,
        width: item.kind === "recordings" ? 360 : 308,
        height: item.kind === "recordings" ? 210 : 160,
        strokeColor: "transparent",
        backgroundColor: "transparent",
        link: whiteboardContentLink(item),
      },
    ]);
    appendWhiteboardElements(api, [{ ...element, type: "embeddable" }], {
      fitToContent: false,
    });
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger
        aria-label="插入内容"
        title="插入内容"
        render={<Button size="icon" variant="ghost" />}
      >
        <FilePlus2 aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        initialFocus={input}
        className="max-h-(--available-height) w-88 max-w-[calc(100vw-2rem)] overflow-y-auto p-3"
      >
        <PopoverTitle>插入内容</PopoverTitle>
        <div aria-label="内容类型" className="flex gap-1" role="group">
          {contentKinds.map((itemKind) => (
            <Button
              aria-pressed={itemKind === kind}
              key={itemKind}
              onClick={() => {
                setKind(itemKind);
                if (!library.sources[itemKind]) library.load(itemKind);
              }}
              size="sm"
              variant={itemKind === kind ? "secondary" : "ghost"}
            >
              {itemKind === "notes" ? (
                <NotebookPen aria-hidden="true" />
              ) : (
                <AudioLines aria-hidden="true" />
              )}
              {contentLabels[itemKind]}
            </Button>
          ))}
        </div>
        <label className="flex items-center gap-2 rounded-md border border-input bg-background px-2.5 text-sm focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/35">
          <Search
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
          <input
            aria-label={`搜索${label}`}
            className="h-8 min-w-0 flex-1 bg-transparent outline-none"
            onChange={(event) => setQuery(event.target.value)}
            placeholder={`搜索${label}…`}
            ref={input}
            type="search"
            value={query}
          />
        </label>
        {(!source || source.status === "loading") && (
          <p className="py-2 text-xs text-muted-foreground" role="status">
            正在读取{label}…
          </p>
        )}
        {source?.status === "error" && (
          <div className="flex items-center justify-between gap-2">
            <p
              className="min-w-0 text-xs wrap-anywhere text-destructive"
              role="alert"
            >
              {source.message}
            </p>
            <Button
              onClick={() => library.load(kind)}
              size="xs"
              variant="outline"
            >
              重试
            </Button>
          </div>
        )}
        {source?.status === "ready" &&
          (results.length ? (
            <ul className="max-h-60 overflow-y-auto overscroll-contain">
              {results.map((item) => (
                <li key={item.id}>
                  <Button
                    className="h-auto w-full min-w-0 justify-between gap-3 px-2 py-2 text-left"
                    onClick={() => insert(item)}
                    variant="ghost"
                  >
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate">{item.title}</span>
                      {item.excerpt && (
                        <span className="truncate text-xs font-normal text-muted-foreground">
                          {item.excerpt}
                        </span>
                      )}
                    </span>
                    {item.kind === "recordings" && (
                      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                        {formatDuration(item.durationMs)}
                      </span>
                    )}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-2 text-xs text-muted-foreground" role="status">
              {search ? `没有匹配的${label}。` : `暂无${label}。`}
            </p>
          ))}
      </PopoverContent>
    </Popover>
  );
}

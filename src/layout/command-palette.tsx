import { Dialog } from "@base-ui/react/dialog";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  ArrowDown,
  ArrowUp,
  AudioLines,
  CornerDownLeft,
  FilePlus2,
  FolderOpen,
  Image,
  type LucideIcon,
  Mic,
  NotebookPen,
  Podcast,
  Presentation,
  ScanLine,
  Search,
  Send,
  Settings,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";

import { Kbd } from "@/components/ui/kbd";
import { isCapturingShortcut } from "@/lib/recording-shortcut";
import { cn } from "@/lib/utils";
import {
  type JumpKind,
  matchingTerm,
  recentWorkspaceJumps,
  settingsJumps,
  type WorkspaceJump,
  workspaceRoute,
} from "@/lib/workspace-navigation";
import { useLanDiscovery } from "@/pages/lan/use-lan-discovery";
import { createNote } from "@/pages/notes/notes-api";

type ContentKind = Exclude<JumpKind, "album" | "settings">;
type Hit = {
  kind: ContentKind;
  id: string;
  title: string;
  snippet: string;
  term: string | null;
  folder: string | null;
};
type Entry = {
  key: string;
  title: string;
  label?: string;
  icon: LucideIcon;
  detail?: string;
  term?: string | null;
  keywords?: string;
  run: () => void | Promise<void>;
};

const jumpIcons: Record<JumpKind, LucideIcon> = {
  note: NotebookPen,
  recording: AudioLines,
  photo: Image,
  album: FolderOpen,
  whiteboard: Presentation,
  settings: Settings,
};
const jumpLabels: Record<JumpKind, string> = {
  note: "笔记",
  recording: "录音",
  photo: "图片",
  album: "相册",
  whiteboard: "白板",
  settings: "设置",
};

const moduleJumps: WorkspaceJump[] = [
  { to: "/notes", title: "笔记", kind: "note" },
  { to: "/recordings", title: "录音", kind: "recording" },
  { to: "/gallery", title: "画廊", kind: "album" },
  { to: "/whiteboard", title: "白板", kind: "whiteboard" },
];

function hitRoute(hit: Hit) {
  if (hit.kind === "photo")
    return workspaceRoute("/gallery", { folder: hit.folder, photo: hit.id });
  const page = {
    note: "notes",
    recording: "recordings",
    whiteboard: "whiteboard",
  }[hit.kind];
  return workspaceRoute(`/${page}`, { id: hit.id, match: hit.term });
}

function snippetText(text: string, term: string | null | undefined) {
  const match = term ? matchingTerm(text, term) : null;
  if (!match) return text;
  return (
    <>
      {text.slice(0, match.index)}
      <mark className="bg-primary/15 text-inherit">{match[0]}</mark>
      {text.slice(match.index + match[0].length)}
    </>
  );
}

export function CommandPalette({
  open,
  onOpenChange,
  onRecord,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRecord?: () => void | Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (isCapturingShortcut()) return;
      if (
        event.isComposing ||
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== "k"
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) onOpenChange(!open);
    }
    window.addEventListener("keydown", shortcut, true);
    return () => window.removeEventListener("keydown", shortcut, true);
  }, [open, onOpenChange]);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[100] bg-overlay/45" />
        <Dialog.Popup
          className="fixed top-[min(15dvh,8rem)] left-1/2 z-[101] flex max-h-[min(74dvh,36rem)] w-[calc(100%-2rem)] max-w-[38rem] -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-border-strong bg-background text-foreground shadow-2xl outline-none"
          initialFocus={input}
        >
          <Dialog.Title className="sr-only">全局搜索与命令</Dialog.Title>
          {open && (
            <PaletteSearch
              close={() => onOpenChange(false)}
              input={input}
              onRecord={onRecord}
            />
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function PaletteSearch({
  close,
  input,
  onRecord,
}: {
  close: () => void;
  input: React.RefObject<HTMLInputElement | null>;
  onRecord?: () => void | Promise<void>;
}) {
  const desktop = isTauri();
  const navigate = useNavigate();
  const location = useLocation();
  const { discovery } = useLanDiscovery();
  const [recent] = useState(recentWorkspaceJumps);
  const [query, setQuery] = useState("");
  const [activeKey, setActiveKey] = useState<string>();
  const [gallery, setGallery] = useState<{
    folders: string[];
    error?: string;
  }>();
  const [results, setResults] = useState<{
    query: string;
    hits: Hit[];
    error?: string;
  }>();
  const [running, setRunning] = useState(false);
  const [actionError, setActionError] = useState("");
  const executing = useRef(false);
  const listId = useId();
  const term = query.trim();

  useEffect(() => {
    // The popup can reopen before its previous focus restoration completes.
    const frame = requestAnimationFrame(() =>
      input.current?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, [input]);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    void invoke<string[]>("prepare_gallery_search").then(
      (folders) => {
        if (active) setGallery({ folders });
      },
      () => {
        if (active) setGallery({ folders: [], error: "无法刷新画廊索引。" });
      },
    );
    return () => {
      active = false;
    };
  }, [desktop]);

  useEffect(() => {
    if (!desktop || !term) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void invoke<Hit[]>("search_workspace", { query: term }).then(
        (hits) => {
          if (active) setResults({ query: term, hits });
        },
        (error: unknown) => {
          if (active)
            setResults({
              query: term,
              hits: [],
              error:
                typeof error === "string" ? error : "无法读取全文搜索索引。",
            });
        },
      );
    }, 100);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [desktop, gallery, term]);

  function go(to: string) {
    void navigate(to);
  }

  const knownJumps = new Map(
    [
      ...moduleJumps,
      ...settingsJumps,
      ...(gallery?.folders ?? []).map((folder): WorkspaceJump => ({
        title: folder,
        kind: "album",
        to: workspaceRoute("/gallery", { folder }),
      })),
    ].map((jump) => [jump.to, jump]),
  );
  const jumps = new Map<string, WorkspaceJump>();
  for (const jump of recent) {
    if (
      jump.kind === "album" &&
      gallery &&
      !gallery.error &&
      !knownJumps.has(jump.to)
    )
      continue;
    jumps.set(jump.to, knownJumps.get(jump.to) ?? jump);
  }
  for (const jump of knownJumps.values()) {
    if (!jumps.has(jump.to)) jumps.set(jump.to, jump);
  }

  const queryWords = term.toLowerCase().split(/\s+/).filter(Boolean);
  const matching = (entry: Entry) => {
    const searchable =
      `${entry.title} ${entry.label ?? ""} ${entry.keywords ?? ""}`.toLowerCase();
    const compact = searchable.replace(/\s+/g, "");
    return queryWords.every(
      (word) => searchable.includes(word) || compact.includes(word),
    );
  };
  const jumpEntries = [...jumps.values()]
    .map((jump): Entry => ({
      key: `jump:${jump.to}`,
      title: jump.title,
      icon: jumpIcons[jump.kind],
      label: jumpLabels[jump.kind],
      run: () => go(jump.to),
    }))
    .filter(matching)
    .slice(0, term ? 10 : 7);

  const commands: Entry[] = [];
  if (onRecord)
    commands.push({
      key: "record",
      title: "开始录音",
      keywords: "record",
      icon: Mic,
      run: onRecord,
    });
  if (desktop) {
    commands.push({
      key: "new-note",
      title: "新建笔记",
      keywords: "new note",
      icon: FilePlus2,
      run: async () => {
        const note = await createNote(null);
        go(workspaceRoute("/notes", { id: note.id }));
      },
    });
    if (location.pathname === "/gallery")
      commands.push({
        key: "organize",
        title: "整理这个文件夹",
        keywords: "整理当前相册 organize folder",
        icon: ScanLine,
        run: () => {
          void navigate(location.pathname + location.search, {
            replace: true,
            state: { paletteAction: "organize" },
          });
        },
      });

    const latestNote = recent.find((jump) => jump.kind === "note");
    if (latestNote || location.pathname === "/notes")
      commands.push({
        key: "podcast",
        title: "生成播客",
        keywords: "podcast",
        detail: latestNote?.title,
        icon: Podcast,
        run: () => {
          const currentNote = location.pathname === "/notes";
          void navigate(
            currentNote
              ? location.pathname + location.search
              : (latestNote?.to ?? "/notes"),
            {
              replace: currentNote,
              state: { paletteAction: "podcast" },
            },
          );
        },
      });

    const devices = [...(discovery?.devices ?? [])];
    if (discovery?.virtualDevice) devices.unshift(discovery.virtualDevice);
    if (devices.length === 0)
      commands.push({
        key: "send",
        title: "发到某台设备",
        keywords: "发送文件 send device",
        icon: Send,
        run: () => go("/lan"),
      });
    for (const device of devices)
      commands.push({
        key: `send:${device.id}`,
        title: `发到 ${device.name}`,
        keywords: "发到某台设备 发送文件 send device",
        icon: Send,
        run: () => go(workspaceRoute("/lan", { device: device.id })),
      });
  }

  const current = term && results?.query === term ? results : undefined;
  const fullText: Entry[] = (current?.hits ?? []).map((hit) => ({
    key: `hit:${hit.kind}:${hit.id}`,
    title: hit.title,
    label: jumpLabels[hit.kind],
    icon: jumpIcons[hit.kind],
    detail: hit.snippet,
    term: hit.term,
    run: () => go(hitRoute(hit)),
  }));
  const jumpGroup = { title: "跳转", entries: jumpEntries };
  const commandGroup = { title: "命令", entries: commands.filter(matching) };
  const groups = term
    ? [commandGroup, { title: "全文检索", entries: fullText }, jumpGroup]
    : [jumpGroup, commandGroup];
  const entries = groups.flatMap(({ entries }) => entries);
  const selected = entries.find(({ key }) => key === activeKey) ?? entries[0];
  const optionId = (index: number) => `${listId}-${index}`;

  useEffect(() => {
    if (!activeKey) return;
    const active = document
      .getElementById(listId)
      ?.querySelector('[aria-selected="true"]');
    active?.scrollIntoView({ block: "nearest" });
  }, [activeKey, listId]);

  async function run(entry: Entry) {
    if (executing.current) return;
    executing.current = true;
    setRunning(true);
    setActionError("");
    try {
      await entry.run();
      close();
    } catch (error) {
      setActionError(
        typeof error === "string" ? error : "无法执行命令，请重试。",
      );
    } finally {
      executing.current = false;
      setRunning(false);
    }
  }

  return (
    <>
      <div className="flex shrink-0 items-center gap-3 border-b border-border px-4">
        <Search
          aria-hidden="true"
          className="size-5 shrink-0 text-muted-foreground"
        />
        <input
          aria-activedescendant={
            selected ? optionId(entries.indexOf(selected)) : undefined
          }
          aria-autocomplete="list"
          aria-controls={listId}
          aria-expanded={true}
          aria-label="搜索内容或输入命令"
          className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
          maxLength={256}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveKey(undefined);
            setActionError("");
            document.getElementById(listId)?.scrollTo(0, 0);
          }}
          onKeyDown={(event) => {
            if (
              event.nativeEvent.isComposing ||
              event.keyCode === 229 ||
              !selected
            )
              return;
            if (event.key === "Enter") {
              event.preventDefault();
              void run(selected);
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const step = event.key === "ArrowDown" ? 1 : -1;
              const next =
                (entries.indexOf(selected) + step + entries.length) %
                entries.length;
              setActiveKey(entries[next].key);
            }
          }}
          placeholder="搜索笔记、录音、画廊、白板或命令…"
          ref={input}
          role="combobox"
          value={query}
        />
        <Dialog.Close
          aria-label="关闭全局搜索"
          className="rounded-sm focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Kbd>Esc</Kbd>
        </Dialog.Close>
      </div>
      <div
        aria-label="搜索结果"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2"
        id={listId}
        role="listbox"
      >
        {groups.map(
          ({ title, entries: items }) =>
            items.length > 0 && (
              <div
                aria-label={title}
                className="pb-1.5"
                key={title}
                role="group"
              >
                <div
                  aria-hidden="true"
                  className="px-2.5 pt-1.5 pb-1 text-xs font-medium text-muted-foreground"
                >
                  {title}
                </div>
                {items.map((item) => {
                  const active = item.key === selected?.key;
                  return (
                    <div
                      aria-selected={active}
                      className={cn(
                        "flex min-h-9 cursor-pointer items-center gap-3 rounded-md border-l-2 border-transparent px-2.5 py-1.5",
                        active && "border-l-primary bg-muted",
                      )}
                      id={optionId(entries.indexOf(item))}
                      key={item.key}
                      onClick={() => void run(item)}
                      onPointerMove={() => setActiveKey(item.key)}
                      onMouseDown={(event) => event.preventDefault()}
                      role="option"
                    >
                      <item.icon
                        className="size-4 shrink-0 stroke-[1.7] text-muted-foreground"
                        aria-hidden="true"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">
                          {item.title}
                        </div>
                        {item.detail && (
                          <div className="truncate text-xs text-muted-foreground">
                            {snippetText(item.detail, item.term)}
                          </div>
                        )}
                      </div>
                      {item.label && (
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {item.label}
                        </span>
                      )}
                      <CornerDownLeft
                        aria-hidden="true"
                        className={cn(
                          "size-3.5 shrink-0 text-muted-foreground",
                          !active && "invisible",
                        )}
                      />
                    </div>
                  );
                })}
              </div>
            ),
        )}
        {!entries.length && !current?.error && (
          <div className="px-3 py-8 text-center text-sm text-muted-foreground">
            {desktop && term && (!current || !gallery)
              ? "正在搜索…"
              : "没有匹配的内容或命令"}
          </div>
        )}
      </div>
      {(actionError || current?.error || (term && gallery?.error)) && (
        <p
          className="border-t border-border px-4 py-2 text-xs text-destructive"
          role="alert"
        >
          {actionError || current?.error || gallery?.error}
        </p>
      )}
      <div className="flex shrink-0 items-center gap-3 border-t border-border bg-surface px-4 py-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <Kbd>
            <ArrowUp />
          </Kbd>
          <Kbd>
            <ArrowDown />
          </Kbd>
          选择
        </span>
        <span className="flex items-center gap-1.5">
          <Kbd>
            <CornerDownLeft />
          </Kbd>
          打开或执行
        </span>
        {running && (
          <span className="ml-auto" role="status">
            正在执行…
          </span>
        )}
      </div>
    </>
  );
}

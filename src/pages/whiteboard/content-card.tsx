import { convertFileSrc } from "@tauri-apps/api/core";
import { AudioLines, ExternalLink, NotebookPen } from "lucide-react";
import {
  type ComponentProps,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Markdown, { type Components } from "react-markdown";
import { Link } from "react-router";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";

import { Button, buttonVariants } from "@/components/ui/button";
import { noteLanguages } from "@/pages/notes/code-highlight";
import { getNote, noteImageSrc } from "@/pages/notes/notes-api";
import { formatDuration } from "@/pages/recordings/recording";

import {
  contentLabels,
  type WhiteboardContentLibrary,
  type WhiteboardContentRef,
  whiteboardContentRoute,
} from "./content";

/** 卡片里的笔记正文与编辑器使用同一套代码块高亮语言表。 */
const noteRehypePlugins: NonNullable<
  ComponentProps<typeof Markdown>["rehypePlugins"]
> = [[rehypeHighlight, { languages: noteLanguages }]];

function RecordingAudio({ path }: { path: string }) {
  const [failed, setFailed] = useState(false);

  return failed ? (
    <p className="text-xs text-destructive" role="alert">
      无法播放此录音。
    </p>
  ) : (
    <audio
      aria-label="录音播放器"
      className="h-9 w-full min-w-0 shrink-0"
      controls
      onError={() => setFailed(true)}
      preload="none"
      src={convertFileSrc(path)}
    />
  );
}

/** 卡片里的内容是正文本身，按需读取一次，读不到就退回摘要。 */
function useNoteContent(id: number | null) {
  const [note, setNote] = useState<Awaited<ReturnType<typeof getNote>>>();

  useEffect(() => {
    if (id === null) return;
    let active = true;
    void getNote(id).then(
      (value) => {
        if (active) setNote(value);
      },
      (reason: unknown) => {
        console.error(reason);
      },
    );
    return () => {
      active = false;
    };
  }, [id]);

  return id !== null && note?.id === id ? note : undefined;
}

export function WhiteboardContentCard({
  active,
  contentRef,
  library,
  onReveal,
  selected,
}: {
  active: boolean;
  contentRef: WhiteboardContentRef;
  library: WhiteboardContentLibrary;
  onReveal: () => void;
  selected: boolean;
}) {
  const { kind, id } = contentRef;
  const { sources, load } = library;
  const source = sources[kind];
  const label = contentLabels[kind];
  const item =
    source?.status === "ready"
      ? source.items.find((entry) => entry.id === id)
      : undefined;
  const Icon = kind === "notes" ? NotebookPen : AudioLines;
  const openLink = useRef<HTMLAnchorElement>(null);
  const reveal = useEffectEvent(onReveal);
  const note = useNoteContent(kind === "notes" && item ? id : null);
  const imageDirectory = note?.imageDirectory;

  useEffect(() => {
    if (!source) load(kind);
  }, [kind, load, source]);

  useLayoutEffect(() => {
    if (!active || !openLink.current) return;
    const { left, top, width, height } =
      openLink.current.getBoundingClientRect();
    const coveringElement = document.elementFromPoint(
      left + width / 2,
      top + height / 2,
    );
    if (coveringElement?.closest(".FixedSideContainer_side_top")) reveal();
  }, [active, item]);

  const markdownComponents = useMemo<Components>(
    () => ({
      img: ({ alt, src, title }) => {
        if (typeof src !== "string" || !src) return null;
        return (
          <img
            alt={alt ?? ""}
            src={noteImageSrc(src, imageDirectory)}
            title={title}
          />
        );
      },
    }),
    [imageDirectory],
  );

  return (
    <article
      aria-label={`${label}卡片`}
      className="whiteboard-content-card flex size-full min-w-0 flex-col gap-2 overflow-hidden border border-border bg-card p-3 text-card-foreground"
      data-selected={selected || undefined}
    >
      <header className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        <span className="truncate">{label}</span>
        {item?.kind === "recordings" && (
          <span className="shrink-0 tabular-nums">
            {formatDuration(item.durationMs)}
          </span>
        )}
        {item && (
          <Link
            className={buttonVariants({
              className: "ml-auto",
              size: "xs",
              variant: "outline",
            })}
            ref={openLink}
            to={whiteboardContentRoute(item)}
          >
            打开{label}
            <ExternalLink aria-hidden="true" />
          </Link>
        )}
      </header>
      {(!source || source.status === "loading") && (
        <p className="text-sm text-muted-foreground" role="status">
          正在读取{label}…
        </p>
      )}
      {source?.status === "error" && (
        <>
          <p className="text-sm text-destructive" role="alert">
            无法读取{label}。
          </p>
          <Button
            className="self-start"
            onClick={() => load(kind)}
            size="xs"
            title={source.message}
            variant="outline"
          >
            重试
          </Button>
        </>
      )}
      {source?.status === "ready" && !item && (
        <p className="text-sm text-muted-foreground">这条{label}已不存在。</p>
      )}
      {item && (
        <>
          <h3
            className="shrink-0 truncate text-sm font-semibold"
            title={item.title}
          >
            {item.title}
          </h3>
          {note && note.content.trim() ? (
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <div className="notes-prose">
                <Markdown
                  components={markdownComponents}
                  disallowedElements={["a"]}
                  rehypePlugins={noteRehypePlugins}
                  remarkPlugins={[remarkGfm]}
                  skipHtml
                  unwrapDisallowed
                >
                  {note.content}
                </Markdown>
              </div>
            </div>
          ) : (
            item.excerpt && (
              <p
                className="line-clamp-2 shrink-0 text-xs leading-relaxed text-muted-foreground"
                title={item.excerpt}
              >
                {item.excerpt}
              </p>
            )
          )}
          {item.kind === "recordings" && (
            <RecordingAudio key={item.path} path={item.path} />
          )}
        </>
      )}
    </article>
  );
}

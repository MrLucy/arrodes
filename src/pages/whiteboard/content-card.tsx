import { convertFileSrc } from "@tauri-apps/api/core";
import { AudioLines, ExternalLink, NotebookPen } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Link } from "react-router";

import { Button, buttonVariants } from "@/components/ui/button";
import { formatDuration } from "@/pages/recordings/recording";

import {
  contentLabels,
  type WhiteboardContentLibrary,
  type WhiteboardContentRef,
  whiteboardContentRoute,
} from "./content";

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

  return (
    <article
      aria-label={`${label}卡片`}
      className="whiteboard-content-card flex size-full min-w-0 flex-col gap-2 overflow-auto border border-border bg-card p-3 text-card-foreground"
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
          {item.excerpt && (
            <p
              className="line-clamp-2 shrink-0 text-xs leading-relaxed text-muted-foreground"
              title={item.excerpt}
            >
              {item.excerpt}
            </p>
          )}
          {item.kind === "recordings" && (
            <RecordingAudio key={item.path} path={item.path} />
          )}
        </>
      )}
    </article>
  );
}

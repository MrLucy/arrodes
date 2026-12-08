import "./podcast-panel.css";

import { Menu } from "@base-ui/react/menu";
import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ChevronDown,
  Ellipsis,
  FileText,
  ListMusic,
  MicVocal,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  WandSparkles,
} from "lucide-react";
import {
  type CSSProperties,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import { Button } from "@/components/ui/button";
import { setNotchPodcastPlaying } from "@/lib/notch-panel";

import type { Note } from "./note";

const SPEEDS = [1, 1.25, 1.5, 2, 0.75];

type PodcastProgress = {
  status: "queued" | "running" | "ready" | "failed";
  stage: "reading" | "planning" | "writing" | "synthesizing" | "mixing";
  completedSegments: number;
  totalSegments: number;
  outdated: boolean;
  error: string | null;
};

type PodcastEpisode = {
  title: string;
  durationMs: number;
  speakers: string[];
  chapters: { title: string; startMs: number }[];
  waveform: number[];
  transcriptCues?: { startMs: number; speakerIndex: number; text: string }[];
};

type PublishedPodcast = {
  path: string;
  episode: PodcastEpisode | null;
  transcript: string;
  cover: { path: string | null; pending: boolean; error: string | null };
  outdated: boolean;
};

type PodcastState = {
  progress: PodcastProgress | null;
  published: PublishedPodcast | null;
};

function clock(value: number) {
  const seconds = Math.max(0, Math.floor(value));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function progressLabel(progress: PodcastProgress | null) {
  if (!progress || progress.status === "queued") return "等待生成播客";
  switch (progress.stage) {
    case "reading":
      return "正在通读笔记";
    case "planning":
      return "正在策划主题和角色";
    case "writing":
      return "正在编写对话脚本";
    case "synthesizing":
      return `正在合成音频（${progress.completedSegments}/${progress.totalSegments} 段）`;
    case "mixing":
      return "正在拼接音频";
  }
}

export function NotePodcastPanel({
  note,
  hasContent,
  onClose,
  prepareSource,
  startRequest,
  onStartRequestHandled,
}: {
  note: Note | null;
  hasContent: boolean;
  onClose: () => void;
  prepareSource: () => Promise<void>;
  startRequest?: string;
  onStartRequestHandled: () => void;
}) {
  const desktop = isTauri();
  const noteId = note?.id;
  const savedAt = note?.updatedAt;
  const [state, setState] = useState<PodcastState | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const revision = useRef(0);
  const actionPending = useRef(false);
  const invalidateRequests = useCallback(() => {
    revision.current++;
  }, []);

  const refresh = useCallback(async () => {
    if (!desktop || noteId === undefined) return;
    const request = ++revision.current;
    try {
      const result = await invoke<PodcastState>("get_note_podcast", { noteId });
      if (request !== revision.current) return;
      setState(result);
      setLoadError("");
    } catch (error) {
      if (request === revision.current) setLoadError(String(error));
    }
  }, [desktop, noteId]);

  useEffect(() => {
    if (!desktop || noteId === undefined) return;
    let disposed = false;
    const onFocus = () => void refresh();
    const subscription = listen<number>(
      "note-podcast-changed",
      (event) => {
        if (!disposed && event.payload === noteId) void refresh();
      },
      { target: "main" },
    );
    const refreshIfMounted = () => {
      if (!disposed) void refresh();
    };
    void subscription.then(refreshIfMounted, refreshIfMounted);
    window.addEventListener("focus", onFocus);
    return () => {
      disposed = true;
      invalidateRequests();
      window.removeEventListener("focus", onFocus);
      void subscription.then((unlisten) => unlisten()).catch(() => {});
    };
  }, [desktop, invalidateRequests, noteId, refresh, savedAt]);

  const progress = state?.progress ?? null;
  const published = state?.published;
  const active =
    progress?.status === "queued" || progress?.status === "running";
  const failed = progress?.status === "failed";
  const busy = submitting || active;
  const loading = desktop && Boolean(note) && !state && !loadError;
  const warning = actionError || loadError || (failed ? progress.error : "");
  const label = submitting ? "正在提交任务" : progressLabel(progress);

  async function start(retry: boolean) {
    if (!desktop || noteId === undefined || busy || actionPending.current)
      return;
    actionPending.current = true;
    setSubmitting(true);
    setActionError("");
    try {
      if (!retry) await prepareSource();
      await invoke("start_note_podcast", { noteId, retry });
      await refresh();
    } catch (error) {
      setActionError(String(error));
    } finally {
      actionPending.current = false;
      setSubmitting(false);
    }
  }

  const startRequested = useEffectEvent(() => {
    onStartRequestHandled();
    if (hasContent) void start(false);
  });

  useEffect(() => {
    if (!startRequest || noteId === undefined || loading) return;
    const task = window.setTimeout(() => startRequested(), 0);
    return () => window.clearTimeout(task);
  }, [loading, noteId, startRequest]);

  const actions =
    !busy && desktop && !loading && note
      ? [
          ...(failed
            ? [
                {
                  retry: true,
                  disabled: false,
                  label: progress.outdated ? "重试上次生成" : "重试生成",
                },
              ]
            : []),
          ...(!failed || hasContent
            ? [
                {
                  retry: false,
                  disabled: !hasContent,
                  label: published || failed ? "重新生成播客" : "生成播客",
                },
              ]
            : []),
        ]
      : [];

  return (
    <div className="notes-podcast">
      <header className="notes-podcast-header">
        <button
          aria-label="收起播客面板"
          className="notes-podcast-icon"
          onClick={onClose}
          title="收起播客面板"
          type="button"
        >
          <ChevronDown aria-hidden="true" />
        </button>
        <h2>播客</h2>
        {published && actions.length > 0 && (
          <Menu.Root>
            <Menu.Trigger
              aria-label="播客选项"
              className="notes-podcast-icon"
              title="播客选项"
            >
              <Ellipsis aria-hidden="true" />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Positioner align="end" className="z-50" sideOffset={6}>
                <Menu.Popup className="notes-podcast-menu">
                  {actions.map((action) => (
                    <Menu.Item
                      disabled={action.disabled}
                      key={action.label}
                      onClick={() => void start(action.retry)}
                    >
                      <WandSparkles aria-hidden="true" />
                      {action.label}
                    </Menu.Item>
                  ))}
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        )}
      </header>
      {published ? (
        <PodcastPlayer
          key={published.path}
          published={published}
          title={note?.title ?? "播客"}
        >
          {(published.outdated || busy || warning) && (
            <div className="notes-podcast-notices">
              {published.outdated && (
                <p>笔记已有更新，当前音频来自早前的版本。</p>
              )}
              {busy && <p role="status">{label}</p>}
              {warning && <p role="alert">{warning}</p>}
            </div>
          )}
        </PodcastPlayer>
      ) : (
        <div
          className="notes-podcast-empty"
          data-state={busy ? "generating" : undefined}
        >
          <div aria-hidden="true" className="notes-podcast-empty-art">
            {busy ? <WandSparkles /> : <MicVocal />}
          </div>
          <h3 role="status">
            {busy
              ? label
              : loading
                ? "正在读取播客…"
                : failed
                  ? "播客生成失败"
                  : "还没有播客"}
          </h3>
          {note && (
            <span className="notes-podcast-empty-source">《{note.title}》</span>
          )}
          {busy && (
            <>
              <p>你可以继续编辑或切换笔记，生成会在后台继续。</p>
              <div aria-hidden="true" className="notes-podcast-generating">
                {[0, 1, 2, 3, 4].map((index) => (
                  <span
                    key={index}
                    style={{ animationDelay: `${index * 120}ms` }}
                  />
                ))}
              </div>
            </>
          )}
          {!busy && !warning && !loading && (
            <p>
              {!note
                ? "选择一篇笔记，开始生成播客。"
                : !desktop
                  ? "请在桌面应用中生成播客。"
                  : !hasContent
                    ? "填写笔记正文后即可生成播客。"
                    : "把笔记改写成双人对谈，可以按章节收听。"}
            </p>
          )}
          {warning && <p role="alert">{warning}</p>}
          {actions.map((action, index) => (
            <Button
              className="notes-podcast-generate"
              data-primary={index === 0}
              disabled={action.disabled}
              key={action.label}
              onClick={() => void start(action.retry)}
              type="button"
              variant={index === 0 ? "default" : "ghost"}
            >
              <WandSparkles aria-hidden="true" data-icon="inline-start" />
              {action.label}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

function PodcastPlayer({
  children,
  published,
  title,
}: {
  children: ReactNode;
  published: PublishedPodcast;
  title: string;
}) {
  const { path, episode, transcript, cover } = published;
  const audioRef = useRef<HTMLAudioElement>(null);
  const chaptersId = useId();
  const transcriptId = useId();
  const disclosureRef = useRef<HTMLHeadingElement>(null);
  const [showChapters, setShowChapters] = useState(false);
  const [showTranscript, setShowTranscript] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState((episode?.durationMs ?? 0) / 1000);
  const [speedIndex, setSpeedIndex] = useState(0);
  const [loop, setLoop] = useState(false);
  const [error, setError] = useState("");
  const [unavailableCover, setUnavailableCover] = useState<string | null>(null);
  const coverPath = cover.path !== unavailableCover ? cover.path : null;
  const coverSrc = coverPath ? convertFileSrc(coverPath) : null;
  const transcriptLines = useMemo(
    () => getTranscriptLines(episode, transcript, duration * 1000),
    [duration, episode, transcript],
  );
  const positionMs = Math.round(position * 1000);
  const nextLine = transcriptLines.findIndex(
    ({ startMs }) => startMs !== null && startMs > positionMs,
  );
  const activeLine =
    transcriptLines[0]?.startMs == null
      ? -1
      : (nextLine === -1 ? transcriptLines.length : nextLine) - 1;
  const chapters = episode?.chapters ?? [];
  const nextChapter = chapters.findIndex(
    (chapter) => position < chapter.startMs / 1000,
  );
  const activeChapter =
    (nextChapter === -1 ? chapters.length : nextChapter) - 1;
  const progress = duration ? Math.min(1, position / duration) : 0;

  useEffect(() => {
    const audio = audioRef.current;
    return () => audio?.pause();
  }, []);

  useEffect(() => {
    if (!playing) return;
    setNotchPodcastPlaying(true);
    return () => setNotchPodcastPlaying(false);
  }, [playing]);

  useEffect(() => {
    if (showChapters) {
      disclosureRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [showChapters]);

  const seek = useCallback(
    (seconds: number) => {
      const audio = audioRef.current;
      if (!audio || !duration) return;
      audio.currentTime = Math.max(0, Math.min(duration, seconds));
      setPosition(audio.currentTime);
    },
    [duration],
  );

  async function togglePlayback() {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.paused) {
      audio.pause();
      return;
    }
    try {
      await audio.play();
      setError("");
    } catch (reason) {
      if (!(reason instanceof DOMException && reason.name === "AbortError"))
        setError("无法播放这段音频。可以尝试重新生成播客。");
    }
  }

  function cycleSpeed() {
    const next = (speedIndex + 1) % SPEEDS.length;
    if (audioRef.current) audioRef.current.playbackRate = SPEEDS[next];
    setSpeedIndex(next);
  }

  return (
    <>
      <div className="notes-podcast-scroll" data-playing={playing}>
        <div className="notes-podcast-content">
          <audio
            loop={loop}
            onDurationChange={(event) => {
              if (Number.isFinite(event.currentTarget.duration))
                setDuration(event.currentTarget.duration);
            }}
            onEnded={(event) => {
              setPlaying(false);
              setPosition(event.currentTarget.currentTime);
            }}
            onError={() => {
              setPlaying(false);
              setError(
                "找不到音频文件，或音频无法读取。可以尝试重新生成播客。",
              );
            }}
            onPause={() => setPlaying(false)}
            onPlaying={() => setPlaying(true)}
            onSeeked={(event) => setPosition(event.currentTarget.currentTime)}
            onTimeUpdate={(event) =>
              setPosition(event.currentTarget.currentTime)
            }
            preload="metadata"
            ref={audioRef}
            src={convertFileSrc(path)}
          />

          <div aria-hidden="true" className="notes-podcast-art">
            {coverSrc ? (
              <img
                alt=""
                className="notes-podcast-cover"
                key={coverSrc}
                onError={() => setUnavailableCover(coverPath)}
                src={coverSrc}
              />
            ) : episode?.waveform.length ? (
              <div className="notes-podcast-wave">
                {episode.waveform.map((height, index) => (
                  <span
                    data-past={
                      index < progress * episode.waveform.length || undefined
                    }
                    key={index}
                    style={{ height: `${Math.max(8, height)}%` }}
                  />
                ))}
              </div>
            ) : (
              <MicVocal />
            )}
          </div>

          <div className="notes-podcast-copy">
            <h3>{episode?.title ?? title}</h3>
            <p className="notes-podcast-meta">
              <span className="notes-podcast-badge">AI 播客</span>
              {Boolean(episode?.speakers.length) && (
                <span>{episode?.speakers.join(" · ")}</span>
              )}
            </p>
            {activeChapter >= 0 && (
              <p
                className="notes-podcast-current"
                title={chapters[activeChapter].title}
              >
                {chapters[activeChapter].title}
              </p>
            )}
            {cover.pending && <p role="status">正在生成封面…</p>}
            {cover.error && <p>封面生成失败。{cover.error}</p>}
          </div>

          <div className="notes-podcast-player">
            <div
              className="notes-podcast-timeline"
              style={
                { "--podcast-progress": `${progress * 100}%` } as CSSProperties
              }
            >
              <span aria-hidden="true" className="notes-podcast-track" />
              <input
                aria-label="播放进度"
                aria-valuetext={`${clock(position)} / ${clock(duration)}`}
                disabled={!duration}
                max={duration || 1}
                min={0}
                onChange={(event) => seek(event.currentTarget.valueAsNumber)}
                step="any"
                type="range"
                value={Math.min(position, duration)}
              />
            </div>
            <div aria-hidden="true" className="notes-podcast-time">
              <span>{clock(position)}</span>
              <span>{clock(duration)}</span>
            </div>
            <div
              aria-label="播放控制"
              className="notes-podcast-transport"
              role="group"
            >
              <button
                aria-label={`播放速度 ${SPEEDS[speedIndex]} 倍，点击切换`}
                className="notes-podcast-icon notes-podcast-speed"
                onClick={cycleSpeed}
                title="切换播放速度"
                type="button"
              >
                {SPEEDS[speedIndex]}×
              </button>
              <button
                aria-label="后退 15 秒"
                className="notes-podcast-icon notes-podcast-skip"
                disabled={!duration}
                onClick={() => seek(position - 15)}
                title="后退 15 秒"
                type="button"
              >
                <RotateCcw aria-hidden="true" />
                <span aria-hidden="true">15</span>
              </button>
              <button
                aria-label={playing ? "暂停" : "播放"}
                className="notes-podcast-play"
                onClick={() => void togglePlayback()}
                title={playing ? "暂停" : "播放"}
                type="button"
              >
                {playing ? (
                  <Pause aria-hidden="true" />
                ) : (
                  <Play aria-hidden="true" />
                )}
              </button>
              <button
                aria-label="前进 15 秒"
                className="notes-podcast-icon notes-podcast-skip"
                disabled={!duration}
                onClick={() => seek(position + 15)}
                title="前进 15 秒"
                type="button"
              >
                <RotateCw aria-hidden="true" />
                <span aria-hidden="true">15</span>
              </button>
              <button
                aria-controls={chapters.length ? chaptersId : undefined}
                aria-expanded={showChapters}
                aria-label="章节"
                className="notes-podcast-icon"
                disabled={!chapters.length}
                onClick={() => setShowChapters((current) => !current)}
                title="章节"
                type="button"
              >
                <ListMusic aria-hidden="true" />
              </button>
            </div>

            <div className="notes-podcast-tools">
              {transcriptLines.length > 0 && (
                <button
                  aria-controls={transcriptId}
                  aria-expanded={showTranscript}
                  onClick={() => setShowTranscript((current) => !current)}
                  type="button"
                >
                  <FileText aria-hidden="true" />
                  逐字稿
                </button>
              )}
              <button
                aria-pressed={loop}
                className="notes-podcast-loop"
                onClick={() => setLoop((current) => !current)}
                type="button"
              >
                <Repeat aria-hidden="true" />
                循环播放
              </button>
            </div>
            {error && (
              <p className="notes-podcast-error" role="alert">
                {error}
              </p>
            )}
          </div>

          {transcriptLines.length > 0 && (
            <section
              aria-label="播客逐字稿"
              className="notes-podcast-detail notes-podcast-live-transcript"
              hidden={!showTranscript}
              id={transcriptId}
            >
              {showTranscript && (
                <PodcastTranscript
                  activeIndex={activeLine}
                  estimated={!episode?.transcriptCues?.length && duration > 0}
                  lines={transcriptLines}
                  onSeek={seek}
                />
              )}
            </section>
          )}

          {children}

          {chapters.length > 0 && (
            <section
              className="notes-podcast-detail"
              hidden={!showChapters}
              id={chaptersId}
            >
              <div className="notes-podcast-chapter-header">
                <h4 ref={disclosureRef}>章节</h4>
                <div aria-label="章节切换" role="group">
                  <button
                    aria-label="上一章"
                    className="notes-podcast-icon"
                    disabled={activeChapter <= 0}
                    onClick={() =>
                      seek(chapters[activeChapter - 1].startMs / 1000)
                    }
                    title="上一章"
                    type="button"
                  >
                    <SkipBack aria-hidden="true" />
                  </button>
                  <button
                    aria-label="下一章"
                    className="notes-podcast-icon"
                    disabled={activeChapter + 1 >= chapters.length}
                    onClick={() =>
                      seek(chapters[activeChapter + 1].startMs / 1000)
                    }
                    title="下一章"
                    type="button"
                  >
                    <SkipForward aria-hidden="true" />
                  </button>
                </div>
              </div>
              <ul aria-label="播客章节" role="list">
                {chapters.map((chapter, index) => {
                  const start = chapter.startMs / 1000;
                  const end = chapters[index + 1]
                    ? chapters[index + 1].startMs / 1000
                    : duration;
                  return (
                    <li key={chapter.startMs}>
                      <button
                        aria-current={
                          index === activeChapter ? "true" : undefined
                        }
                        className="notes-podcast-chapter"
                        onClick={() => seek(start)}
                        type="button"
                      >
                        <span>{clock(start)}</span>
                        <strong>{chapter.title}</strong>
                        <span>{clock(end - start)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      </div>
    </>
  );
}

type TranscriptLine = {
  startMs: number | null;
  speaker?: string;
  text: string;
};

function getTranscriptLines(
  episode: PodcastEpisode | null,
  transcript: string,
  durationMs: number,
): TranscriptLine[] {
  if (episode?.transcriptCues?.length) {
    return episode.transcriptCues.map(({ startMs, speakerIndex, text }) => ({
      startMs,
      speaker: episode.speakers[speakerIndex],
      text,
    }));
  }

  let lines: TranscriptLine[] = [];
  const groups = [lines];
  for (const raw of transcript.split(/\r?\n/)) {
    const text = raw.trim();
    if (text.startsWith("## ")) {
      if (lines.length > 0) {
        lines = [];
        groups.push(lines);
      }
    } else if (text) {
      const speaker = episode?.speakers.find((name) =>
        text.startsWith(`${name}：`),
      );
      const previous = lines.at(-1);
      if (!speaker && previous?.speaker) {
        previous.text += `\n${text}`;
      } else {
        lines.push({
          startMs: null,
          speaker,
          text: speaker ? text.slice(speaker.length + 1).trim() : text,
        });
      }
    }
  }

  const allLines = groups.flat();
  if (durationMs <= 0) return allLines;
  const chapters = episode?.chapters;
  const useChapters = chapters?.length === groups.length;
  const timedGroups = useChapters ? groups : [allLines];
  timedGroups.forEach((group, index) => {
    const start = (useChapters ? chapters[index]?.startMs : undefined) ?? 0;
    const end =
      (useChapters ? chapters[index + 1]?.startMs : undefined) ?? durationMs;
    const weights = group.map(({ text }) => Math.max(1, text.length));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let elapsed = 0;
    group.forEach((line, lineIndex) => {
      line.startMs =
        start + Math.round((elapsed / total) * Math.max(0, end - start));
      elapsed += weights[lineIndex];
    });
  });
  return allLines;
}

const PodcastTranscript = memo(function PodcastTranscript({
  activeIndex,
  estimated,
  lines,
  onSeek,
}: {
  activeIndex: number;
  estimated: boolean;
  lines: TranscriptLine[];
  onSeek: (seconds: number) => void;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const currentLineRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const viewport = viewportRef.current;
    const current = currentLineRef.current;
    if (!viewport) return;
    if (!current) {
      viewport.scrollTop = 0;
      return;
    }
    const offset =
      current.getBoundingClientRect().top -
      viewport.getBoundingClientRect().top;
    viewport.scrollTop += offset - 8;
  }, [activeIndex, lines]);

  return (
    <>
      {estimated && (
        <p className="notes-podcast-transcript-estimate">时间点为估算</p>
      )}
      <div className="notes-podcast-transcript" ref={viewportRef} tabIndex={0}>
        <ol>
          {lines.map(({ startMs, speaker, text }, index) => {
            const active = index === activeIndex;
            const content = (
              <>
                {speaker && <strong>{speaker}</strong>}
                <span>{text}</span>
              </>
            );
            return (
              <li key={index}>
                {startMs === null ? (
                  <p className="notes-podcast-transcript-line">{content}</p>
                ) : (
                  <button
                    aria-current={active ? "true" : undefined}
                    className="notes-podcast-transcript-line"
                    onClick={() => onSeek(startMs / 1000)}
                    ref={active ? currentLineRef : undefined}
                    type="button"
                  >
                    {content}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </>
  );
});

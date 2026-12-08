import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { Captions, LoaderCircle, Pause, Play, Trash2 } from "lucide-react";
import {
  type CSSProperties,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { Link } from "react-router";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { matchingTerm } from "@/lib/workspace-navigation";

import {
  formatDuration,
  type Recording,
  type RecordingGroup,
  recordingName,
  recordingSpeakerName,
} from "./recording";
import { RecordingNameEditor } from "./recording-name-editor";
import { RecordingSpeakers } from "./recording-speakers";
import { RecordingWaveform } from "./recording-waveform";

const fullDate = new Intl.DateTimeFormat("zh-CN", {
  dateStyle: "long",
  timeStyle: "short",
});

export function RecordingDetail({
  groups,
  onCancelRename,
  onDelete,
  onMoveToGroup,
  onRename,
  onStartRename,
  recording,
  searchTerm,
  searchRequest,
  renaming,
  speakerTranscriptionConfigured,
  ungroupedName,
}: {
  groups: RecordingGroup[];
  onCancelRename: () => void;
  onDelete: () => void;
  onMoveToGroup: (groupId: number | null) => Promise<void>;
  onRename: (name: string) => Promise<void>;
  onStartRename: () => void;
  recording: Recording;
  searchTerm: string | null;
  searchRequest: string;
  renaming: boolean;
  speakerTranscriptionConfigured: boolean;
  ungroupedName: string;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const transcript = useRef<HTMLOListElement>(null);
  const transcriptSection = useRef<HTMLElement>(null);
  const activeLine = useRef<HTMLButtonElement>(null);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [playbackError, setPlaybackError] = useState("");
  const [retryError, setRetryError] = useState("");
  const [retrying, setRetrying] = useState(false);
  const [groupError, setGroupError] = useState("");
  const [moving, setMoving] = useState(false);
  const segments = recording.segments.filter(({ text }) => text.trim());
  const speakerIds = [
    ...new Set(
      segments.flatMap(({ speakerId }) =>
        speakerId == null ? [] : [speakerId],
      ),
    ),
  ].sort((a, b) => a - b);
  const hasSpeakers = speakerIds.length > 0;
  const canUpgrade =
    speakerTranscriptionConfigured &&
    recording.status === "ready" &&
    !recording.usesSpeakerTranscription;
  const activePosition = Math.min(position, recording.durationMs - 1);
  const highlighted = segments.findIndex(
    (segment) =>
      activePosition >= segment.startMs && activePosition < segment.endMs,
  );
  const progress = (position / Math.max(1, recording.durationMs)) * 100;
  const searchPosition = searchTerm
    ? segments.find((segment) => matchingTerm(segment.text, searchTerm))
        ?.startMs
    : undefined;

  useEffect(() => {
    const list = transcript.current;
    const line = activeLine.current;
    if (highlighted === -1 || !list || !line) return;
    const offset =
      line.getBoundingClientRect().top - list.getBoundingClientRect().top;
    list.scrollTo({
      top:
        list.scrollTop + offset - (list.clientHeight - line.offsetHeight) / 2,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }, [highlighted]);

  async function togglePlayback() {
    const media = audio.current;
    if (!media) return;
    setPlaybackError("");
    if (!media.paused) {
      media.pause();
      return;
    }
    try {
      await media.play();
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        setPlaybackError("无法播放此录音，请确认本地音频文件仍然可用。");
      }
    }
  }

  function seek(milliseconds: number) {
    const media = audio.current;
    if (!media || !ready) return;
    const time = Math.min(milliseconds / 1_000, media.duration);
    media.currentTime = time;
    setPosition(milliseconds);
  }

  const revealSearchMatch = useEffectEvent(() => {
    transcriptSection.current?.scrollIntoView({ block: "nearest" });
    if (searchPosition !== undefined) {
      setPosition(searchPosition);
      if (ready) seek(searchPosition);
    }
  });

  useEffect(() => {
    if (!searchTerm) return;
    const frame = requestAnimationFrame(() => revealSearchMatch());
    return () => cancelAnimationFrame(frame);
  }, [ready, searchPosition, searchRequest, searchTerm]);

  async function requestTranscription(
    command: "retry_recording_transcription" | "transcribe_recording_speakers",
  ) {
    setRetryError("");
    setRetrying(true);
    try {
      await invoke(command, { id: recording.id });
    } catch (reason) {
      setRetryError(typeof reason === "string" ? reason : "无法重新转写。");
    } finally {
      setRetrying(false);
    }
  }

  const transcribing =
    recording.status === "queued" || recording.status === "transcribing";
  const name = recordingName(recording);
  const groupItems = [
    { value: "ungrouped", label: ungroupedName },
    ...groups.map(({ id, name }) => ({ value: String(id), label: name })),
  ];

  async function changeGroup(value: string | null) {
    if (value === null || moving) return;
    setMoving(true);
    setGroupError("");
    try {
      await onMoveToGroup(value === "ungrouped" ? null : Number(value));
    } catch (reason) {
      setGroupError(typeof reason === "string" ? reason : "无法移动录音。");
    } finally {
      setMoving(false);
    }
  }

  return (
    <section
      className="recording-detail container mx-auto"
      aria-labelledby="recording-title"
    >
      <header className="recording-title relative pe-10">
        <Button
          aria-label="删除录音"
          className="absolute end-0 top-0"
          onClick={onDelete}
          size="icon-sm"
          title="删除录音"
          type="button"
          variant="destructive"
        >
          <Trash2 aria-hidden="true" strokeWidth={1.5} />
        </Button>
        {renaming ? (
          <>
            <h2 className="sr-only" id="recording-title">
              {name}
            </h2>
            <RecordingNameEditor
              name={name}
              onCancel={onCancelRename}
              onSave={onRename}
            />
          </>
        ) : (
          <h2 id="recording-title" onDoubleClick={onStartRename}>
            <button
              className="cursor-text text-start wrap-anywhere focus-visible:rounded-sm focus-visible:outline-2"
              onClick={(event) => {
                if (event.detail === 0) onStartRename();
              }}
              title="双击重命名"
              type="button"
            >
              {name}
            </button>
          </h2>
        )}
        <div className="recording-title-meta">
          <time dateTime={recording.createdAt}>
            {fullDate.format(new Date(recording.createdAt))}
          </time>
          {groups.length > 0 && (
            <Select
              disabled={moving}
              items={groupItems}
              onValueChange={(value) => void changeGroup(value)}
              value={
                recording.groupId === null
                  ? "ungrouped"
                  : String(recording.groupId)
              }
            >
              <SelectTrigger
                aria-describedby={
                  groupError ? "recording-group-move-error" : undefined
                }
                aria-label="录音分组"
                className="max-w-48"
                size="sm"
                title="移动到分组"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  {groupItems.map(({ value, label }) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          )}
        </div>
        {groupError && (
          <p
            className="text-xs text-destructive"
            id="recording-group-move-error"
            role="alert"
          >
            {groupError}
          </p>
        )}
      </header>

      <section className="recording-player" aria-label="录音播放器">
        <RecordingWaveform
          audio={audio}
          playing={playing}
          recordingId={recording.id}
        />
        <div className="recording-transport">
          <button
            aria-label={playing ? "暂停播放" : "播放录音"}
            className="recording-play"
            disabled={Boolean(playbackError) && !ready}
            onClick={() => void togglePlayback()}
            type="button"
          >
            {playing ? (
              <Pause aria-hidden="true" size={16} fill="currentColor" />
            ) : (
              <Play aria-hidden="true" size={16} fill="currentColor" />
            )}
          </button>
          <div className="recording-timeline">
            <input
              aria-label="播放进度"
              aria-valuetext={`${formatDuration(position)} / ${formatDuration(recording.durationMs)}`}
              disabled={!ready || recording.durationMs <= 0}
              max={recording.durationMs}
              min={0}
              onChange={(event) => seek(event.currentTarget.valueAsNumber)}
              onKeyDown={(event) => {
                const step =
                  event.key === "ArrowLeft" || event.key === "ArrowDown"
                    ? -5_000
                    : 5_000;
                if (
                  !["ArrowLeft", "ArrowDown", "ArrowRight", "ArrowUp"].includes(
                    event.key,
                  )
                )
                  return;
                event.preventDefault();
                seek(
                  Math.max(0, Math.min(recording.durationMs, position + step)),
                );
              }}
              step={1}
              style={
                { "--recording-progress": `${progress}%` } as CSSProperties
              }
              type="range"
              value={position}
            />
            <span className="recordings-time">{formatDuration(position)}</span>
            <span className="recordings-time">
              {formatDuration(recording.durationMs)}
            </span>
          </div>
        </div>
        <audio
          ref={audio}
          src={convertFileSrc(recording.path)}
          preload="metadata"
          onLoadedMetadata={() => setReady(true)}
          onPlaying={() => setPlaying(true)}
          onWaiting={() => setPlaying(false)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onTimeUpdate={(event) =>
            setPosition(
              Math.min(
                recording.durationMs,
                Math.round(event.currentTarget.currentTime * 1_000),
              ),
            )
          }
          onError={() => {
            setPlaying(false);
            setReady(false);
            setPlaybackError("无法播放此录音，请确认本地音频文件仍然可用。");
          }}
        />
        {playbackError && (
          <p className="recording-playback-error" role="alert">
            {playbackError}
          </p>
        )}
      </section>

      <section
        className="recording-transcript"
        aria-labelledby="transcript-heading"
        ref={transcriptSection}
      >
        <header className="recording-transcript-header">
          <h3 id="transcript-heading">
            <Captions aria-hidden="true" size={16} strokeWidth={1.5} />
            转写文本
          </h3>
          {(canUpgrade || transcribing || hasSpeakers) && (
            <div className="recording-transcript-actions">
              {canUpgrade && (
                <Button
                  disabled={retrying}
                  onClick={() =>
                    void requestTranscription("transcribe_recording_speakers")
                  }
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  按说话人重新转写
                </Button>
              )}
              {transcribing && (
                <span className="recording-transcript-status" role="status">
                  <LoaderCircle
                    size={13}
                    aria-hidden="true"
                    className="motion-safe:animate-spin"
                  />
                  {recording.status === "queued"
                    ? "等待转写"
                    : recording.usesSpeakerTranscription
                      ? "正在按说话人转写"
                      : "正在转写"}
                </span>
              )}
              {hasSpeakers && (
                <RecordingSpeakers
                  recording={recording}
                  speakerIds={speakerIds}
                />
              )}
            </div>
          )}
        </header>
        {retryError && recording.status !== "failed" && (
          <p className="recording-transcript-message" role="alert">
            {retryError}
          </p>
        )}
        {recording.status === "awaiting_config" && (
          <div className="recording-transcript-message" role="status">
            <span>
              {recording.usesSpeakerTranscription
                ? "启用百炼说话人分离后，将继续转写。"
                : "配置语音识别后，这条录音会自动转写。"}
            </span>
            <Link to="/settings/models">前往配置</Link>
          </div>
        )}
        {recording.status === "failed" && (
          <div className="recording-transcript-message" role="status">
            <span>{retryError || recording.error || "录音转写失败。"}</span>
            <Button
              disabled={retrying}
              onClick={() =>
                void requestTranscription("retry_recording_transcription")
              }
              size="sm"
              type="button"
              variant="outline"
            >
              {retrying ? "正在重试…" : "重试转写"}
            </Button>
          </div>
        )}
        {segments.length > 0 ? (
          <ol
            aria-label="按播放时间排列的转写文本"
            className="recording-lyrics"
            ref={transcript}
          >
            {segments.map((segment, index) => {
              const active = index === highlighted;
              return (
                <li key={`${segment.startMs}-${index}`}>
                  <button
                    aria-current={active ? "time" : undefined}
                    className="recording-lyric"
                    disabled={!ready}
                    onClick={() => seek(segment.startMs)}
                    ref={active ? activeLine : undefined}
                    type="button"
                  >
                    <span className="recordings-time">
                      {formatDuration(segment.startMs)}
                    </span>
                    <span>
                      {(segment.speakerId != null ||
                        (recording.usesSpeakerTranscription &&
                          recording.status === "ready")) && (
                        <>
                          <span className="recording-lyric-speaker">
                            {segment.speakerId == null
                              ? "说话人未知"
                              : recordingSpeakerName(
                                  recording,
                                  segment.speakerId,
                                )}
                          </span>{" "}
                        </>
                      )}
                      {segment.text}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        ) : recording.status === "ready" ? (
          <p className="recording-transcript-message">
            这条录音没有识别到文字。
          </p>
        ) : transcribing ? (
          <p className="recording-transcript-message">
            {recording.usesSpeakerTranscription
              ? "处理完成后会显示每句话的说话人。"
              : "转写完成的片段会陆续显示在这里。"}
          </p>
        ) : null}
      </section>
    </section>
  );
}

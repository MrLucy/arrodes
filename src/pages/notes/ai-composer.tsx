import "./ai-composer.css";

import { ArrowUp, LoaderCircle, Mic, Square, X } from "lucide-react";
import type { Dispatch, RefObject, SetStateAction } from "react";

import { useNoteDictation } from "./use-note-dictation";

export function NoteAiComposer({
  draft,
  inputRef,
  onDraftChange,
  onStop,
  onSubmit,
  sendDisabled,
  sending,
}: {
  draft: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onDraftChange: Dispatch<SetStateAction<string>>;
  onStop: () => void;
  onSubmit: (text: string) => boolean;
  sendDisabled: boolean;
  sending: boolean;
}) {
  const { canvas, phase, error, start, stop, cancel } = useNoteDictation(
    (text) => {
      onDraftChange((current) =>
        current.trim() ? `${current.trimEnd()} ${text}` : text,
      );
      inputRef.current?.focus();
    },
  );

  const busy = phase !== "idle";
  const listening = phase === "listening";
  const canSubmit = !busy && !sending && !sendDisabled && !!draft.trim();
  const voiceStatus =
    phase === "requesting"
      ? "正在打开麦克风…"
      : listening
        ? "正在聆听…"
        : phase === "transcribing"
          ? "正在转写…"
          : "";
  const micLabel = listening ? "完成语音输入" : "开始语音输入";

  function submit() {
    if (!canSubmit || !onSubmit(draft.trim())) return;
    onDraftChange("");
    cancel();
    inputRef.current?.focus();
  }

  return (
    <form
      aria-label="对话输入"
      className="notes-ai-composer"
      data-listening={listening}
      onKeyDown={(event) => {
        if (busy && event.key === "Escape") {
          event.stopPropagation();
          cancel();
          inputRef.current?.focus();
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <textarea
        aria-label="向 AI 提问"
        className="notes-ai-input"
        onChange={(event) => onDraftChange(event.target.value)}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            submit();
          }
        }}
        placeholder={voiceStatus || "向 AI 提问…"}
        readOnly={busy}
        ref={inputRef}
        rows={2}
        value={busy ? "" : draft}
      />

      <div className="notes-ai-toolbar">
        <button
          aria-label={micLabel}
          className="notes-ai-control"
          data-active={listening}
          disabled={sending || (busy && !listening)}
          onClick={listening ? stop : () => void start()}
          title={micLabel}
          type="button"
        >
          {busy && !listening ? (
            <LoaderCircle
              aria-hidden="true"
              className="motion-safe:animate-spin"
              size={14}
            />
          ) : (
            <Mic aria-hidden="true" size={14} />
          )}
        </button>

        {busy ? (
          <button
            aria-label="取消语音输入"
            className="notes-ai-control"
            onClick={(event) => {
              event.preventDefault();
              cancel();
              inputRef.current?.focus();
            }}
            title="取消语音输入"
            type="button"
          >
            <X aria-hidden="true" size={14} />
          </button>
        ) : (
          <button
            aria-label={sending ? "停止生成" : "发送"}
            className="notes-ai-control notes-ai-send"
            disabled={!sending && !canSubmit}
            onClick={
              sending
                ? (event) => {
                    event.preventDefault();
                    onStop();
                  }
                : undefined
            }
            title={sending ? "停止生成" : "发送"}
            type={sending ? "button" : "submit"}
          >
            {sending ? (
              <Square aria-hidden="true" size={11} fill="currentColor" />
            ) : (
              <ArrowUp aria-hidden="true" size={15} />
            )}
          </button>
        )}
      </div>

      <canvas aria-hidden="true" className="notes-ai-waveform" ref={canvas} />
      <span className="sr-only" role="status">
        {voiceStatus}
      </span>
      {error && (
        <p className="notes-ai-input-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

import "./voice-panel.css";

import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import {
  LoaderCircle,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Square,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ThinkingOrb } from "thinking-orbs";

import {
  closeNotchPanel,
  markNotchPanelContentReady,
  supportsNotchPanel,
} from "@/lib/notch-panel";

import {
  captureBody,
  microphoneError,
  releaseCapture,
  type VoiceCapture,
} from "./voice-capture";
import workletUrl from "./voice-capture-worklet.js?url&no-inline";
import { drawVoiceWaveform } from "./voice-waveform";

type PanelCapture = VoiceCapture & { closeOnSave?: boolean };
type UnsavedRecording = { body: Uint8Array; closeOnSave: boolean };

function VoicePanel({
  recordingRequest,
  onCloseBlockedChange,
  onRequestClose,
}: {
  recordingRequest?: { startOnly: boolean };
  onCloseBlockedChange?: (blocked: boolean) => void;
  onRequestClose?: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const capture = useRef<PanelCapture | null>(null);
  const unsaved = useRef<UnsavedRecording | null>(null);
  const mounted = useRef(false);
  const [phase, setPhase] = useState<
    "idle" | "requesting" | "recording" | "stopping" | "saving" | "save-failed"
  >("idle");
  const [error, setError] = useState("");
  const [recordingUrl, setRecordingUrl] = useState("");
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const current = capture.current;
      capture.current = null;
      if (!current) return;
      const shouldFinish = current.stopTimer !== undefined;
      releaseCapture(current);
      if (shouldFinish) {
        const body = captureBody(current);
        if (body) void invoke("save_recording", body).catch(console.error);
      }
    };
  }, []);

  async function dismissPanel() {
    try {
      if (onRequestClose) onRequestClose();
      else await closeNotchPanel();
    } catch {
      if (mounted.current) setError("无法收起录音面板。");
    }
  }

  async function saveRecording(recording: UnsavedRecording) {
    unsaved.current = null;
    setError("");
    setPhase("saving");
    let path: string;
    try {
      path = await invoke<string>("save_recording", recording.body);
    } catch (reason) {
      unsaved.current = recording;
      setPhase("save-failed");
      setError(typeof reason === "string" ? reason : "保存失败，请重试。");
      return;
    }
    if (!mounted.current) return;
    setRecordingUrl(convertFileSrc(path));
    if (recording.closeOnSave) await dismissPanel();
    if (mounted.current) setPhase("idle");
  }

  function finishRecording(session: PanelCapture) {
    if (capture.current !== session) return;
    capture.current = null;
    releaseCapture(session);
    const body = captureBody(session);
    if (body) {
      void saveRecording({ body, closeOnSave: session.closeOnSave ?? false });
    } else {
      setPhase("idle");
      setError("未录到音频，请重试。");
    }
  }

  async function startRecording() {
    if (capture.current) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
      setError("当前环境无法使用麦克风录音。");
      return;
    }

    audio.current?.pause();
    setError("");
    setPhase("requesting");
    let current: PanelCapture | undefined;
    try {
      const context = new AudioContext();
      const session: PanelCapture = { context, chunks: [] };
      current = session;
      capture.current = session;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (capture.current !== session) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      session.stream = stream;
      // An active capture lets Chromium resume audio without a WebView gesture.
      await context.resume();
      if (capture.current !== session) return;

      await context.audioWorklet.addModule(workletUrl);
      if (capture.current !== session) return;

      const source = context.createMediaStreamSource(stream);
      const processor = new AudioWorkletNode(context, "voice-capture", {
        channelCount: 1,
        channelCountMode: "explicit",
      });
      session.processor = processor;
      processor.port.onmessage = ({
        data,
      }: MessageEvent<ArrayBuffer | string>) => {
        if (capture.current !== session) return;
        if (data === "stopped") finishRecording(session);
        else if (data instanceof ArrayBuffer) session.chunks.push(data);
      };
      processor.onprocessorerror = () => finishRecording(session);
      stream.getAudioTracks().forEach((track) => {
        track.addEventListener("ended", () => finishRecording(session), {
          once: true,
        });
      });

      source.connect(processor);
      // The processor writes no output samples, so the microphone is never monitored.
      processor.connect(context.destination);
      if (canvas.current) {
        const analyser = context.createAnalyser();
        analyser.fftSize = 2048;
        source.connect(analyser);
        session.stopWaveform = drawVoiceWaveform(canvas.current, analyser);
      }
      setRecordingUrl("");
      setPlaying(false);
      setPhase("recording");
    } catch (reason) {
      if (current && capture.current !== current) return;
      capture.current = null;
      if (current) releaseCapture(current);
      setPhase("idle");
      setError(microphoneError(reason));
    }
  }

  const handleRecordingRequest = useEffectEvent((startOnly: boolean) => {
    if (phase === "idle") void startRecording();
    else if (startOnly) return;
    else if (phase === "recording" || phase === "requesting")
      stopRecording(true);
    else if (phase === "save-failed" && unsaved.current) {
      void saveRecording(unsaved.current);
    }
  });

  useEffect(() => {
    if (!recordingRequest) return;
    const task = window.setTimeout(
      () => handleRecordingRequest(recordingRequest.startOnly),
      0,
    );
    return () => window.clearTimeout(task);
  }, [recordingRequest]);

  const closeBlocked =
    phase === "recording" || phase === "stopping" || phase === "saving";
  useEffect(() => {
    onCloseBlockedChange?.(closeBlocked);
  }, [closeBlocked, onCloseBlockedChange]);

  useEffect(() => {
    if (!supportsNotchPanel) return;
    let active = true;
    const subscription = listen<boolean>(
      "notch-panel:recording-requested",
      ({ payload }) => {
        if (active) handleRecordingRequest(payload);
      },
      { target: getCurrentWebviewWindow().label },
    );

    // The native panel can issue a recording request as soon as it is shown.
    void subscription
      .then(() => {
        if (active) return markNotchPanelContentReady("voice");
      })
      .catch(console.error);

    return () => {
      active = false;
      void subscription.then((unlisten) => unlisten()).catch(console.error);
    };
  }, []);

  function stopRecording(closeOnSave = false) {
    const session = capture.current;
    if (!session || session.stopTimer !== undefined) return;
    if (!session.processor) {
      capture.current = null;
      releaseCapture(session);
      setPhase("idle");
      if (closeOnSave) void dismissPanel();
      return;
    }
    session.closeOnSave = closeOnSave;
    setPhase("stopping");
    session.processor.port.postMessage("stop");
    session.stopTimer = window.setTimeout(
      () => finishRecording(session),
      1_000,
    );
  }

  function activateRecordButton() {
    if (phase === "recording") stopRecording();
    else if (phase === "save-failed" && unsaved.current) {
      void saveRecording(unsaved.current);
    } else void startRecording();
  }

  async function togglePlayback() {
    if (!audio.current) return;
    setError("");
    if (audio.current.paused) {
      try {
        await audio.current.play();
      } catch (reason) {
        if (!(reason instanceof DOMException && reason.name === "AbortError")) {
          setError("无法播放录音。");
        }
      }
    } else {
      audio.current.pause();
    }
  }

  const embedded = onRequestClose !== undefined;
  const recording = phase === "recording" || phase === "stopping";
  const showRecordingStatus = !embedded && phase === "recording";
  const pending =
    phase === "requesting" || phase === "stopping" || phase === "saving";
  const controlLabel = {
    idle: "开始录音",
    requesting: "正在连接麦克风",
    recording: "停止并保存录音",
    stopping: "正在结束录音",
    saving: "正在保存录音",
    "save-failed": "重新保存录音",
  }[phase];
  const playbackLabel = playing ? "暂停播放" : "播放录音";

  return (
    <section
      aria-label="录音"
      className="voice-panel"
      data-embedded={embedded}
      data-recording={recording}
      data-error={Boolean(error)}
    >
      {embedded && (
        <canvas ref={canvas} className="voice-waveform" aria-hidden="true" />
      )}
      <div className="voice-controls">
        <button
          type="button"
          className={
            showRecordingStatus
              ? "voice-recording-status"
              : "voice-button voice-record"
          }
          aria-label={controlLabel}
          title={controlLabel}
          disabled={pending}
          onClick={activateRecordButton}
        >
          {showRecordingStatus ? (
            <>
              <ThinkingOrb
                state="composing"
                size={64}
                aria-hidden="true"
                style={{
                  width: "min(48px, calc(100dvh - 12px))",
                  height: "auto",
                  aspectRatio: 1,
                }}
              />
              <span className="voice-recording-label">录制中</span>
            </>
          ) : pending ? (
            <LoaderCircle
              aria-hidden="true"
              className="motion-safe:animate-spin"
              size={14}
            />
          ) : recording ? (
            <Square aria-hidden="true" size={10} fill="currentColor" />
          ) : phase === "save-failed" ? (
            <RotateCcw aria-hidden="true" size={14} />
          ) : (
            <Mic aria-hidden="true" size={14} />
          )}
        </button>
        {phase === "idle" && recordingUrl && (
          <button
            type="button"
            className="voice-button voice-playback"
            aria-label={playbackLabel}
            title={playbackLabel}
            onClick={() => void togglePlayback()}
          >
            {playing ? (
              <Pause aria-hidden="true" size={14} />
            ) : (
              <Play aria-hidden="true" size={14} />
            )}
          </button>
        )}
      </div>
      <span className="sr-only" role="status">
        {phase === "recording" ? "正在录音" : pending ? controlLabel : ""}
      </span>
      {recordingUrl && (
        <audio
          ref={audio}
          src={recordingUrl}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
        />
      )}
      {error && (
        <p className="voice-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export default VoicePanel;

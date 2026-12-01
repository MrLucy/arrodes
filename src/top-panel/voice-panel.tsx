import "./voice-panel.css";

import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import {
  LoaderCircle,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Square,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import workletUrl from "./voice-capture-worklet.js?url&no-inline";
import { drawVoiceWaveform } from "./voice-waveform";

type VoiceCapture = {
  context: AudioContext;
  stream?: MediaStream;
  processor?: AudioWorkletNode;
  chunks: ArrayBuffer[];
  stopWaveform?: () => void;
  stopTimer?: number;
};

function releaseCapture(capture: VoiceCapture) {
  window.clearTimeout(capture.stopTimer);
  capture.processor?.port.close();
  capture.stream?.getTracks().forEach((track) => track.stop());
  capture.stopWaveform?.();
  void capture.context.close().catch(() => {});
}

function microphoneError(reason: unknown) {
  if (reason instanceof DOMException) {
    if (reason.name === "NotAllowedError") {
      return "请在系统设置中允许 Arrodes 使用麦克风。";
    }
    if (reason.name === "NotFoundError") return "未找到可用的麦克风。";
  }
  return "无法开始录音，请重试。";
}

function captureBody({ chunks, context }: VoiceCapture) {
  const size = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  if (!size) return null;
  const body = new Uint8Array(4 + size);
  new DataView(body.buffer).setUint32(0, context.sampleRate, true);
  let offset = 4;
  for (const chunk of chunks) {
    body.set(new Uint8Array(chunk), offset);
    offset += chunk.byteLength;
  }
  return body;
}

function VoicePanel() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const capture = useRef<VoiceCapture | null>(null);
  const unsaved = useRef<Uint8Array | null>(null);
  const [phase, setPhase] = useState<
    "idle" | "requesting" | "recording" | "stopping" | "saving" | "save-failed"
  >("idle");
  const [error, setError] = useState("");
  const [recordingUrl, setRecordingUrl] = useState("");
  const [playing, setPlaying] = useState(false);

  useEffect(
    () => () => {
      const current = capture.current;
      capture.current = null;
      if (!current) return;
      const shouldFinish = current.stopTimer !== undefined;
      releaseCapture(current);
      if (shouldFinish) {
        const body = captureBody(current);
        if (body) void invoke("save_recording", body).catch(console.error);
      }
    },
    [],
  );

  async function saveRecording(body: Uint8Array) {
    unsaved.current = body;
    setError("");
    setPhase("saving");
    try {
      const path = await invoke<string>("save_recording", body);
      unsaved.current = null;
      setRecordingUrl(convertFileSrc(path));
      setPhase("idle");
    } catch (reason) {
      setPhase("save-failed");
      setError(typeof reason === "string" ? reason : "保存失败，请重试。");
    }
  }

  function finishRecording(session: VoiceCapture) {
    if (capture.current !== session) return;
    capture.current = null;
    releaseCapture(session);
    const body = captureBody(session);
    if (body) {
      void saveRecording(body);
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
    let current: VoiceCapture | undefined;
    try {
      const context = new AudioContext();
      const session: VoiceCapture = { context, chunks: [] };
      current = session;
      capture.current = session;
      await context.resume();
      if (capture.current !== session) return;

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (capture.current !== session) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      session.stream = stream;
      await context.audioWorklet.addModule(workletUrl);
      if (capture.current !== session) return;

      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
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

      source.connect(analyser);
      source.connect(processor);
      // The processor writes no output samples, so the microphone is never monitored.
      processor.connect(context.destination);
      if (canvas.current) {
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

  function stopRecording() {
    const session = capture.current;
    if (!session?.processor || session.stopTimer !== undefined) return;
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

  const recording = phase === "recording" || phase === "stopping";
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
      data-recording={recording}
      data-error={Boolean(error)}
    >
      <canvas ref={canvas} className="voice-waveform" aria-hidden="true" />
      <div className="voice-controls">
        <button
          type="button"
          className="voice-button voice-record"
          aria-label={controlLabel}
          title={controlLabel}
          disabled={pending}
          onClick={activateRecordButton}
        >
          {pending ? (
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
      {recordingUrl && (
        <audio
          ref={audio}
          src={recordingUrl}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
        />
      )}
      <span className="sr-only" role="status">
        {phase === "recording" ? "正在录音" : pending ? controlLabel : ""}
      </span>
      {error && (
        <p className="voice-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export default VoicePanel;

import { invoke, isTauri } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  captureBody,
  microphoneError,
  releaseCapture,
  type VoiceCapture,
} from "@/top-panel/voice-capture";
import workletUrl from "@/top-panel/voice-capture-worklet.js?url&no-inline";
import { drawVoiceWaveform } from "@/top-panel/voice-waveform";

type DictationPhase = "idle" | "requesting" | "listening" | "transcribing";
type Dictation = { capture?: VoiceCapture };

export function useNoteDictation(onTranscript: (text: string) => void) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const active = useRef<Dictation | null>(null);
  const stopTimer = useRef<number | undefined>(undefined);
  const [phase, setPhase] = useState<DictationPhase>("idle");
  const [error, setError] = useState("");

  const release = useCallback(() => {
    const capture = active.current?.capture;
    active.current = null;
    window.clearTimeout(stopTimer.current);
    stopTimer.current = undefined;
    if (capture) releaseCapture(capture);
  }, []);

  useEffect(() => release, [release]);

  function cancel() {
    release();
    setPhase("idle");
    setError("");
  }

  async function transcribe(session: Dictation) {
    const capture = session.capture;
    if (active.current !== session || !capture) return;
    session.capture = undefined;
    window.clearTimeout(stopTimer.current);
    stopTimer.current = undefined;
    releaseCapture(capture);

    try {
      const body = captureBody(capture);
      if (!body) throw "未录到音频，请重试。";
      if (!isTauri()) throw "请在桌面应用中使用语音转写。";

      const text = await invoke<string>("transcribe_note_dictation", body);
      if (active.current !== session) return;
      if (!text.trim()) throw "未识别到文字，请重试。";
      onTranscript(text);
    } catch (reason) {
      if (active.current !== session) return;
      setError(typeof reason === "string" ? reason : "语音转写失败，请重试。");
    } finally {
      if (active.current === session) {
        active.current = null;
        setPhase("idle");
      }
    }
  }

  function stop() {
    const session = active.current;
    const capture = session?.capture;
    if (!session || !capture?.processor || stopTimer.current !== undefined) {
      return;
    }

    setPhase("transcribing");
    capture.processor.port.postMessage("stop");
    stopTimer.current = window.setTimeout(
      () => void transcribe(session),
      1_000,
    );
  }

  async function start() {
    if (active.current) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
      setError("当前环境无法使用麦克风录音。");
      return;
    }

    setError("");
    setPhase("requesting");
    const session: Dictation = {};
    active.current = session;
    try {
      const context = new AudioContext();
      const capture: VoiceCapture = { context, chunks: [] };
      session.capture = capture;
      await context.resume();
      if (active.current !== session) return;

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (active.current !== session) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      capture.stream = stream;
      await context.audioWorklet.addModule(workletUrl);
      if (active.current !== session) return;

      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      const processor = new AudioWorkletNode(context, "voice-capture", {
        channelCount: 1,
        channelCountMode: "explicit",
      });
      capture.processor = processor;
      processor.port.onmessage = ({
        data,
      }: MessageEvent<ArrayBuffer | string>) => {
        if (active.current !== session) return;
        if (data === "stopped") void transcribe(session);
        else if (data instanceof ArrayBuffer) capture.chunks.push(data);
      };

      function handleCaptureError() {
        if (active.current !== session) return;
        release();
        setPhase("idle");
        setError("麦克风连接中断，请重试。");
      }

      processor.onprocessorerror = handleCaptureError;
      stream.getAudioTracks().forEach((track) => {
        track.addEventListener("ended", handleCaptureError, { once: true });
      });
      source.connect(analyser);
      source.connect(processor);
      // The worklet captures input while outputting silence.
      processor.connect(context.destination);
      if (canvas.current) {
        capture.stopWaveform = drawVoiceWaveform(canvas.current, analyser, {
          card: true,
        });
      }
      setPhase("listening");
    } catch (reason) {
      if (active.current !== session) return;
      release();
      setPhase("idle");
      setError(microphoneError(reason));
    }
  }

  return { canvas, phase, error, start, stop, cancel };
}

import { invoke } from "@tauri-apps/api/core";
import { type RefObject, useEffect, useRef } from "react";

import { paintVoiceWaveform, voiceEnergy } from "@/top-panel/voice-waveform";

type WaveformLevels = {
  windowMs: number;
  rms: number[];
};

export function RecordingWaveform({
  audio,
  playing,
  recordingId,
}: {
  audio: RefObject<HTMLAudioElement | null>;
  playing: boolean;
  recordingId: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const request = useRef<Promise<WaveformLevels | undefined>>(undefined);

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    const media = audio.current;
    if (!element || !context || !media) return;

    const color = getComputedStyle(element).color;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let levels: WaveformLevels | undefined;
    let energy = 0;
    let frame = 0;
    let disposed = false;

    function draw() {
      if (!context || !media) return;
      if (!playing || motion.matches || !levels) {
        paintVoiceWaveform(context, { energy: 0.4, color, card: true });
        return;
      }

      const time = media.currentTime * 1_000;
      const index = Math.floor(time / levels.windowMs);
      const target = voiceEnergy((levels.rms[index] ?? 0) / 32_768);
      energy += (target - energy) * (target > energy ? 0.4 : 0.2);
      paintVoiceWaveform(context, { time, energy, color, card: true });
    }

    function animate() {
      draw();
      frame = requestAnimationFrame(animate);
    }

    function update() {
      cancelAnimationFrame(frame);
      if (playing && levels && !motion.matches) animate();
      else draw();
    }

    const resize = new ResizeObserver(draw);
    resize.observe(element);
    motion.addEventListener("change", update);
    update();

    if (playing) {
      request.current ??= invoke<WaveformLevels>("get_recording_waveform", {
        id: recordingId,
      }).catch(() => {
        request.current = undefined;
        return undefined;
      });
      void request.current.then((result) => {
        if (disposed) return;
        levels = result;
        update();
      });
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      motion.removeEventListener("change", update);
    };
  }, [audio, playing, recordingId]);

  return (
    <canvas aria-hidden="true" className="recording-waveform" ref={canvas} />
  );
}

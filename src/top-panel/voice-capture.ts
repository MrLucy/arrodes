export type VoiceCapture = {
  context: AudioContext;
  stream?: MediaStream;
  processor?: AudioWorkletNode;
  chunks: ArrayBuffer[];
  stopWaveform?: () => void;
  stopTimer?: number;
};

export function releaseCapture(capture: VoiceCapture) {
  window.clearTimeout(capture.stopTimer);
  capture.processor?.port.close();
  capture.stream?.getTracks().forEach((track) => track.stop());
  capture.stopWaveform?.();
  void capture.context.close().catch(() => {});
}

export function microphoneError(reason: unknown) {
  if (reason instanceof DOMException) {
    if (reason.name === "NotAllowedError") {
      return "请在系统设置中允许 Arrodes 使用麦克风。";
    }
    if (reason.name === "NotFoundError") return "未找到可用的麦克风。";
  }
  return "无法开始录音，请重试。";
}

export function captureBody({ chunks, context }: VoiceCapture) {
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

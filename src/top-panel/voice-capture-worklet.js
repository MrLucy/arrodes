/* global AudioWorkletProcessor, registerProcessor, sampleRate */

class VoiceCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    // Send a batch every 100 ms to limit IPC between audio and renderer threads.
    this.batchBytes = Math.round(sampleRate / 10) * 2;
    this.samples = new DataView(new ArrayBuffer(this.batchBytes));
    this.offset = 0;
    this.recording = true;
    this.port.onmessage = () => {
      this.recording = false;
      this.flush();
      this.port.postMessage("stopped");
    };
  }

  flush() {
    if (!this.offset) return;
    const buffer = this.samples.buffer.slice(0, this.offset);
    this.port.postMessage(buffer, [buffer]);
    this.offset = 0;
  }

  process(inputs) {
    if (!this.recording) return false;
    const channel = inputs[0]?.[0];
    if (!channel) return true;

    for (const sample of channel) {
      const level = Math.max(-1, Math.min(1, sample));
      this.samples.setInt16(
        this.offset,
        level * (level < 0 ? 32768 : 32767),
        true,
      );
      this.offset += 2;
      if (this.offset === this.batchBytes) this.flush();
    }
    return true;
  }
}

registerProcessor("voice-capture", VoiceCaptureProcessor);

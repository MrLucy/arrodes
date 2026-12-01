const colors = [
  [0, "#ff36b6"],
  [0.16, "#ff4d42"],
  [0.31, "#ffae47"],
  [0.46, "#82ede8"],
  [0.56, "#4d99ff"],
  [0.66, "#af81ff"],
  [0.8, "#51ebbd"],
  [0.92, "#47bcff"],
  [1, "#fa4e7a"],
] as const;

const noiseFloorDb = -54;
const fullHeightDb = -14;

function hill(position: number, center: number, width: number) {
  return Math.exp(-(((position - center) / width) ** 2));
}

export function voiceEnergy(rms: number) {
  const loudness =
    (20 * Math.log10(rms) - noiseFloorDb) / (fullHeightDb - noiseFloorDb);
  return Math.min(1, Math.max(0, loudness)) ** 0.75;
}

export function paintVoiceWaveform(
  context: CanvasRenderingContext2D,
  {
    time = 0,
    energy,
    bands,
    card = false,
  }: {
    time?: number;
    energy: number;
    bands?: Float32Array;
    card?: boolean;
  },
) {
  const { canvas } = context;
  const { clientWidth: width, clientHeight: height } = canvas;
  const scale = window.devicePixelRatio || 1;
  const pixelWidth = Math.round(width * scale);
  const pixelHeight = Math.round(height * scale);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, width, height);

  const phase = time / 1_000;
  const drift = Math.sin(phase * 2.8);
  const spread = width * (card ? 0.98 : 0.45 + 0.53 * energy);
  const left = (width - spread) / 2;
  const baseline = height - (card ? 4 : 2);
  const rise = Math.min(height * 0.72, card ? 64 : 25);
  const rowGap = card ? 3.6 : 2.9;
  const columns = Math.max(1, Math.floor(spread / 4.5));
  const primaryPeak = 0.38 + 0.08 * drift;
  const secondaryPeak = 0.72 + 0.06 * Math.sin(phase * 5.1);
  const rows = Math.ceil((rise * energy) / rowGap);

  for (let row = 0; row <= rows; row++) {
    const rowShift = row * 0.014;
    const shift = (drift * 0.06 + rowShift) * energy * spread;
    const palette = context.createLinearGradient(
      left + shift,
      0,
      left + spread + shift,
      0,
    );
    for (const [offset, color] of colors) palette.addColorStop(offset, color);
    context.fillStyle = palette;

    for (let column = 0; column < columns; column++) {
      const position = (column + (row % 2 ? 0.75 : 0.25)) / columns;
      const band = bands ? bands[Math.round(position * (bands.length - 1))] : 0;
      const grain = ((column * 73 + row * 37 + column * row * 17) % 101) / 100;
      const primary = hill(position, primaryPeak, 0.22);
      const secondary = hill(position, secondaryPeak, 0.17);
      const ripple = 0.88 + 0.12 * Math.sin(position * 22 - phase * 12);
      const crest =
        rise *
        energy *
        (0.12 + primary * 0.66 + secondary * 0.33 + band * 0.19) *
        ripple;
      const opacity =
        row === 0
          ? 0.5 + grain * 0.42
          : Math.min(
              1,
              (crest - row * rowGap) / rowGap + grain * (0.8 + energy * 0.55),
            );
      if (opacity <= 0) continue;

      const x = left + position * spread;
      const y = baseline - row * rowGap;
      const size = (card ? 1.4 : 1.05) + grain * 0.67 + energy * 0.28;
      context.globalAlpha = opacity * (0.64 + grain * 0.36);
      context.fillRect(x - size / 2, y - size / 2, size, size);
    }
  }
}

export function drawVoiceWaveform(
  canvas: HTMLCanvasElement,
  analyser: AnalyserNode,
  { card = false } = {},
) {
  const context = canvas.getContext("2d");
  if (!context) return () => {};

  const samples = new Float32Array(analyser.fftSize);
  const frequencies = new Uint8Array(analyser.frequencyBinCount);
  const bands = new Float32Array(20);
  const binWidth = analyser.context.sampleRate / analyser.fftSize;
  const upperFrequency = Math.min(4320, analyser.context.sampleRate / 2);
  const bandEdges = Array.from({ length: bands.length + 1 }, (_, index) =>
    Math.floor(
      (90 * (upperFrequency / 90) ** (index / bands.length)) / binWidth,
    ),
  );
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let level = 0;
  let frame = 0;

  function paint(time: number) {
    if (!context) return;
    if (!motion.matches) {
      analyser.getFloatTimeDomainData(samples);
      analyser.getByteFrequencyData(frequencies);

      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      const target = voiceEnergy(Math.sqrt(sum / samples.length));
      level += (target - level) * (target > level ? 0.36 : 0.15);

      for (let band = 0; band < bands.length; band++) {
        const start = bandEdges[band];
        const end = Math.max(start + 1, bandEdges[band + 1]);
        let peak = 0;
        for (let bin = start; bin < end; bin++) {
          peak = Math.max(peak, frequencies[bin]);
        }
        bands[band] += (peak / 255 - bands[band]) * 0.22;
      }
    }

    const energy = motion.matches || level < 0.01 ? 0 : level;
    paintVoiceWaveform(context, { time, energy, bands, card });
    frame = requestAnimationFrame(paint);
  }

  paint(performance.now());
  return () => {
    cancelAnimationFrame(frame);
    context.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
  };
}

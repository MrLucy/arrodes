import { useEffect, useRef, useState } from "react";

import { formatFileSize } from "@/lib/file-size";

import {
  loadPhotoCaptureMetadata,
  loadPhotoHistogram,
  type PhotoCaptureMetadata,
} from "./library";
import { PhotoTags } from "./photo-tags";
import {
  formatMediaDuration,
  type GalleryPhoto,
  type PhotoTag,
} from "./photos";

const channelColors = ["#f5495a", "#29c375", "#397ef5"];
const intensityLevels = 256;
const histogramWidth = intensityLevels * 2;
const histogramHeight = 192;

function drawHistogram(
  canvas: HTMLCanvasElement,
  channels: ArrayLike<number>[],
) {
  const chart = canvas.getContext("2d");
  if (!chart) return false;

  let peak = 0;
  for (const channel of channels) {
    for (let intensity = 0; intensity < channel.length; intensity++) {
      peak = Math.max(peak, channel[intensity]);
    }
  }
  chart.clearRect(0, 0, canvas.width, canvas.height);
  if (peak === 0) return false;

  // Share one scale so overlapping channels remain comparable.
  const heightScale = (canvas.height - 8) / peak;
  chart.globalCompositeOperation = "lighter";
  chart.globalAlpha = 0.78;
  channels.forEach((counts, channel) => {
    chart.fillStyle = channelColors[channel];
    for (let intensity = 0; intensity < counts.length; intensity++) {
      const height = counts[intensity] * heightScale;
      chart.fillRect(intensity * 2, canvas.height - height, 2, height);
    }
  });
  return true;
}

function formatExposure(seconds: number) {
  const reciprocal = 1 / seconds;
  const denominator = Math.round(reciprocal);
  if (
    denominator > 1 &&
    Number.isSafeInteger(denominator) &&
    Math.abs(reciprocal - denominator) < 0.001
  ) {
    return `1/${denominator} 秒`;
  }
  return `${Number(seconds.toPrecision(4))} 秒`;
}

function captureRows(capture: PhotoCaptureMetadata) {
  const { make, model, capturedAt, utcOffset, latitude, longitude } = capture;
  const device =
    make && model && !model.toLowerCase().startsWith(make.toLowerCase())
      ? `${make} ${model}`
      : (model ?? make);
  const date = capturedAt?.replace(/^(\d{4}):(\d{2}):(\d{2}) /, "$1-$2-$3 ");
  const coordinates =
    latitude !== null && longitude !== null
      ? `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`
      : null;
  return [
    ["拍摄设备", device],
    ["镜头", capture.lens],
    ["拍摄时间", date && (utcOffset ? `${date} ${utcOffset}` : date)],
    ["拍摄地点", capture.location ?? coordinates],
    ["GPS 坐标", capture.location ? coordinates : null],
    ["光圈", capture.aperture === null ? null : `ƒ/${capture.aperture}`],
    [
      "快门",
      capture.exposureSeconds === null
        ? null
        : formatExposure(capture.exposureSeconds),
    ],
    ["ISO", capture.iso?.toString()],
    [
      "焦距",
      capture.focalLengthMm === null ? null : `${capture.focalLengthMm} mm`,
    ],
  ].filter(([, value]) => value);
}

export function PhotoDetails({
  onTagsChange,
  photo,
  tagsReadOnly,
}: {
  onTagsChange: (photo: GalleryPhoto, tags: PhotoTag[]) => void;
  photo: GalleryPhoto;
  tagsReadOnly: boolean;
}) {
  const histogram = useRef<HTMLCanvasElement>(null);
  const [histogramState, setHistogramState] = useState<
    "loading" | "ready" | "unavailable"
  >("loading");
  const [capture, setCapture] = useState<PhotoCaptureMetadata | null>(null);
  const { path } = photo;
  const video = photo.kind === "video";
  const format =
    /\.([^./\\]+)$/.exec(photo.filename)?.[1]?.toUpperCase() ?? "—";

  useEffect(() => {
    if (video) return;
    let active = true;
    void loadPhotoHistogram(path)
      .then((channels) => {
        if (!active) return;
        setHistogramState(
          channels &&
            histogram.current &&
            drawHistogram(histogram.current, channels)
            ? "ready"
            : "unavailable",
        );
      })
      .catch(() => {
        if (active) setHistogramState("unavailable");
      });
    return () => {
      active = false;
    };
  }, [path, video]);

  useEffect(() => {
    if (video) return;
    let active = true;
    void loadPhotoCaptureMetadata(path)
      .then((metadata) => {
        if (active) setCapture(metadata);
      })
      .catch(() => {
        if (active) setCapture(null);
      });
    return () => {
      active = false;
    };
  }, [path, video]);

  const metadata = [
    ["宽度", `${photo.width} px`],
    ["高度", `${photo.height} px`],
    ["分辨率", `${photo.resolution} px`],
    ...(video && !photo.isLivePhoto
      ? [["时长", formatMediaDuration(photo.durationSeconds) || "—"]]
      : []),
    ["大小", formatFileSize(photo.bytes)],
    ["格式", format],
  ];
  const extended = capture ? captureRows(capture) : [];

  return (
    <aside
      aria-label="媒体属性"
      className="min-h-0 min-w-0 space-y-4 overflow-y-auto border-t border-border p-3 @xl/gallery:border-t-0 @xl/gallery:border-l @xl/gallery:p-4"
    >
      <div>
        {!video || photo.posterSrc ? (
          <img
            alt=""
            className="hidden aspect-8/5 w-full rounded-lg bg-muted object-cover @xl/gallery:block"
            decoding="async"
            src={video ? (photo.posterSrc ?? photo.src) : photo.src}
            style={{ objectPosition: photo.position }}
          />
        ) : null}
        <p className="text-xs font-medium wrap-anywhere @xl/gallery:mt-3 @xl/gallery:text-sm">
          {photo.filename}
        </p>
      </div>

      {!video && (
        <section aria-labelledby="photo-histogram-heading">
          <h3 className="mb-2 text-xs font-medium" id="photo-histogram-heading">
            RGB 直方图
          </h3>
          <div
            aria-busy={histogramState === "loading"}
            className="relative overflow-hidden rounded-md border border-border bg-background bg-[linear-gradient(to_right,var(--color-border)_1px,transparent_1px)] bg-size-[25%_100%]"
          >
            <canvas
              ref={histogram}
              aria-hidden={histogramState !== "ready"}
              aria-label="RGB 像素分布，从暗部到亮部"
              className="block w-full"
              height={histogramHeight}
              role="img"
              width={histogramWidth}
            />
            {histogramState !== "ready" && (
              <span
                className="absolute inset-0 grid place-items-center px-1 text-center text-[11px] text-muted-foreground"
                role="status"
              >
                {histogramState === "loading" ? "分析中…" : "暂无色彩数据"}
              </span>
            )}
          </div>
        </section>
      )}

      <section aria-labelledby="photo-metadata-heading">
        <h3
          className="mb-2 border-t border-border pt-3 text-xs font-medium"
          id="photo-metadata-heading"
        >
          基础信息
        </h3>
        <dl className="space-y-1.5 text-[11px]/4 tabular-nums @md/gallery:text-xs/5">
          {metadata.map(([label, value]) => (
            <div
              className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-1.5 @md/gallery:gap-x-3"
              key={label}
            >
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-right wrap-anywhere">{value}</dd>
            </div>
          ))}
          <div className="pt-1">
            <dt className="text-muted-foreground">路径</dt>
            <dd className="mt-0.5 wrap-anywhere select-text" title={path}>
              {path}
            </dd>
          </div>
        </dl>
      </section>
      <PhotoTags
        onTagsChange={onTagsChange}
        photo={photo}
        readOnly={tagsReadOnly}
      />
      {extended.length > 0 && (
        <section aria-labelledby="photo-capture-heading">
          <h3
            className="mb-2 border-t border-border pt-3 text-xs font-medium"
            id="photo-capture-heading"
          >
            扩展信息
          </h3>
          <dl className="space-y-1.5 text-[11px]/4 tabular-nums @md/gallery:text-xs/5">
            {extended.map(([label, value]) => (
              <div
                className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-1.5 @md/gallery:gap-x-3"
                key={label}
              >
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-right wrap-anywhere select-text">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </aside>
  );
}

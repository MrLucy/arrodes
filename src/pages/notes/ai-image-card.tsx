import "./ai-image-card.css";

import { Image, ImageOff, Square } from "lucide-react";
import { useState } from "react";

import type { NoteChatImage } from "./use-note-chat";

export function NoteAiImageCard({ image }: { image: NoteChatImage }) {
  const [preview, setPreview] = useState<"waiting" | "loaded" | "failed">(
    "waiting",
  );
  const decoded = image.status === "ready" && preview === "loaded";
  const error =
    image.status === "failed"
      ? image.error
      : preview === "failed"
        ? "无法显示模型返回的图片。"
        : undefined;
  const stopped = image.status === "stopped";
  const waiting = !decoded && error === undefined && !stopped;
  const Icon = error !== undefined ? ImageOff : stopped ? Square : Image;
  const label =
    error !== undefined
      ? image.status === "failed"
        ? "图片生成失败"
        : "无法预览图片"
      : stopped
        ? "已停止生成图片"
        : image.status === "ready"
          ? "正在载入图片"
          : "正在生成图片";

  return (
    <figure
      className="notes-image-card"
      data-state={decoded ? "ready" : waiting ? "waiting" : "ended"}
    >
      <div aria-hidden="true" className="notes-image-card-wash" />
      {image.status === "ready" && preview !== "failed" && (
        <img
          alt="AI 生成的图片"
          className="notes-image-card-result"
          decoding="async"
          onError={() => setPreview("failed")}
          onLoad={() => setPreview("loaded")}
          src={`data:image/png;base64,${image.data}`}
        />
      )}
      {!decoded && (
        <figcaption
          className="notes-image-card-caption"
          role={error !== undefined ? "alert" : "status"}
        >
          <span className="notes-image-card-label">
            <Icon aria-hidden="true" size={13} strokeWidth={1.65} />
            {label}
          </span>
          {error && <span className="notes-image-card-detail">{error}</span>}
        </figcaption>
      )}
      {waiting && <div aria-hidden="true" className="notes-image-card-track" />}
    </figure>
  );
}

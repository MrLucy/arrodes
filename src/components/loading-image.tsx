import "./loading-image.css";

import { ImageOff } from "lucide-react";
import { useState } from "react";

type LoadingImageProps = {
  src: string;
  alt: string;
  title?: string;
  previewSrc?: string;
  objectPosition?: string;
};

export function LoadingImage(props: LoadingImageProps) {
  return <ImageWithLoadState key={props.src} {...props} />;
}

function ImageWithLoadState({
  src,
  alt,
  title,
  previewSrc,
  objectPosition,
}: LoadingImageProps) {
  const [state, setState] = useState<"loading" | "loaded" | "error">("loading");
  const loading = state === "loading";
  const failed = state === "error";
  const position = { objectPosition };

  async function reveal(image: HTMLImageElement) {
    try {
      await image.decode();
      setState("loaded");
    } catch {
      setState(image.naturalWidth > 0 ? "loaded" : "error");
    }
  }

  return (
    <div
      aria-busy={loading}
      className="relative h-full w-full overflow-hidden bg-muted"
      data-image-state={state}
    >
      {failed ? null : (
        <img
          alt={alt}
          className="block h-full w-full object-cover"
          decoding="async"
          onError={() => setState("error")}
          onLoad={(event) => void reveal(event.currentTarget)}
          src={src}
          style={position}
          title={title}
        />
      )}

      <div
        aria-hidden={failed ? undefined : true}
        className="loading-image-overlay pointer-events-none absolute inset-0 grid place-items-center overflow-hidden bg-muted px-2"
      >
        {!failed && previewSrc && (
          <img
            alt=""
            className="absolute inset-0 h-full w-full scale-105 object-cover opacity-55 blur-md"
            src={previewSrc}
            style={position}
          />
        )}
        {(loading || failed) && (
          <span className="relative flex min-w-0 max-w-full items-center gap-2 rounded-md bg-background/90 px-2 py-1 text-xs/4 text-muted-foreground">
            {failed && (
              <ImageOff
                aria-hidden="true"
                className="size-4 shrink-0 stroke-[1.5]"
              />
            )}
            <span className="truncate">
              {failed ? "图片加载失败" : "加载中"}
            </span>
            {failed && alt && <span className="sr-only">，{alt}</span>}
          </span>
        )}
      </div>
    </div>
  );
}

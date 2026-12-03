import "./folder-icon.css";

import { type CSSProperties } from "react";

import { defaultGalleryColor } from "./library";

type FolderIconProps = {
  color?: string | null;
};

export function FolderIcon({ color }: FolderIconProps) {
  return (
    <span
      aria-hidden="true"
      className="gallery-folder-icon relative inline-block size-4 shrink-0"
      style={
        { "--folder-color": color ?? defaultGalleryColor } as CSSProperties
      }
    />
  );
}

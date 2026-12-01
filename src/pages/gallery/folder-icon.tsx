import "./folder-icon.css";

import { Images } from "lucide-react";
import { type CSSProperties } from "react";

import { defaultGalleryColor } from "./library";

type FolderIconProps = {
  color?: string | null;
  root?: boolean;
};

export function FolderIcon({ color, root }: FolderIconProps) {
  if (root) {
    return (
      <Images aria-hidden="true" className="size-4 shrink-0 stroke-[1.5]" />
    );
  }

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

import { type GalleryImage } from "@/components/ui/image-gallery";

export type PhotoTag = {
  name: string;
  color: string;
};

export type GalleryMediaKind = "image" | "video";

export type GalleryImageFile = {
  filename: string;
  path: string;
  directory: string;
  width: number;
  height: number;
  bytes: number;
  resolution: string;
  kind: GalleryMediaKind;
  durationSeconds: number | null;
  uploaded: boolean;
  tags: readonly PhotoTag[];
  capturedAt: string | null;
  importedAt: string | null;
};

export type GalleryPhoto = GalleryImageFile &
  GalleryImage & {
    isLivePhoto: boolean;
    removedKey: string;
    /** Cached still frame for a clip, served from the app data directory. */
    posterSrc: string | null;
  };

export { formatMediaDuration } from "@/lib/duration";

import { type GalleryImage } from "@/components/ui/image-gallery";

export type PhotoTag = {
  name: string;
  color: string;
};

export type GalleryImageFile = {
  filename: string;
  path: string;
  directory: string;
  width: number;
  height: number;
  bytes: number;
  resolution: string;
  uploaded: boolean;
  tags: readonly PhotoTag[];
  capturedAt: string | null;
  importedAt: string | null;
};

export type GalleryPhoto = GalleryImageFile &
  GalleryImage & { removedKey: string };

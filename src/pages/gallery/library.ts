import { Channel, convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";

import {
  type GalleryImageFile,
  type GalleryPhoto,
  type PhotoTag,
} from "./photos";

export const defaultGalleryColor = "#418fbd";

const removedPhotosKey = "arrodes.gallery.removed";

export type GalleryFolder = {
  name: string;
  color: string | null;
  directory: string;
};

export type PhotoCaptureMetadata = {
  make: string | null;
  model: string | null;
  lens: string | null;
  capturedAt: string | null;
  utcOffset: string | null;
  location: string | null;
  latitude: number | null;
  longitude: number | null;
  aperture: number | null;
  exposureSeconds: number | null;
  iso: number | null;
  focalLengthMm: number | null;
};

type DirectoryListing = {
  directory: string;
  rootDirectory: string;
  isDefault: boolean;
  folders: GalleryFolder[];
  folder: string | null;
  files: GalleryImageFile[];
};

export type GalleryLibrary = {
  photos: readonly GalleryPhoto[];
  folders: readonly GalleryFolder[];
  folder: string | null;
  directory: string;
  rootDirectory: string;
};

export type GalleryAnalysisProgress = {
  done: number;
  total: number;
};

export type GalleryAnalysisFailure = {
  path: string;
  message: string;
};

type ImageRevision = { bytes: number; stamp: string };

export type GalleryAnalysisSuggestion = {
  path: string;
  revision: ImageRevision;
  tags: string[];
  existingTags: PhotoTag[];
  folder: string | null;
};

export type GalleryAnalysisPreview = {
  rootDirectory: string;
  suggestions: GalleryAnalysisSuggestion[];
  failures: GalleryAnalysisFailure[];
};

export type GalleryAnalysisDestination =
  { kind: "keep" } | { kind: "root" } | { kind: "folder"; name: string };

export type GalleryAnalysisChange = Pick<
  GalleryAnalysisSuggestion,
  "path" | "revision" | "tags"
> & {
  destination: GalleryAnalysisDestination;
};

type GalleryAnalysisReport = {
  succeeded: number;
  moved: number;
  failures: GalleryAnalysisFailure[];
};

export const isBrowserGallery = !isTauri();
export const supportsGalleryWallpaper =
  !isBrowserGallery && navigator.userAgent.includes("Macintosh");

export async function loadGalleryLibrary(
  requestedFolder: string | null,
  photoPath?: string,
): Promise<GalleryLibrary> {
  const { directory, rootDirectory, isDefault, files, folders, folder } =
    await invoke<DirectoryListing>("list_gallery_images", {
      folder: requestedFolder,
      photoPath,
    });
  const photos: GalleryPhoto[] = files.map((file) => ({
    ...file,
    title: file.filename,
    aspectRatio: file.width / file.height,
    src: convertFileSrc(file.path),
    isLivePhoto: file.kind === "video" && /\.mov$/i.test(file.filename),
    posterSrc: null,
    removedKey:
      isDefault && file.directory === rootDirectory
        ? removedPhotosKey
        : `${removedPhotosKey}:${file.directory}`,
  }));
  await resolveVideoPosters(photos);
  return {
    photos,
    folders,
    folder,
    directory,
    rootDirectory,
  };
}

const posterCache = new Map<string, Promise<string | null>>();

function loadVideoPoster(path: string): Promise<string | null> {
  const cached = posterCache.get(path);
  if (cached) return cached;

  const poster = invoke<string | null>("get_gallery_video_poster", { path })
    .then((posterPath) => (posterPath ? convertFileSrc(posterPath) : null))
    .catch(() => null);
  posterCache.set(path, poster);
  return poster;
}

/** Fills in cached still frames so clips render like photos across the gallery. */
async function resolveVideoPosters(photos: GalleryPhoto[]) {
  if (isBrowserGallery) return;
  await Promise.all(
    photos
      .filter((photo) => photo.kind === "video")
      .map(async (photo) => {
        photo.posterSrc = await loadVideoPoster(photo.path);
      }),
  );
}

export function createGalleryFolder(
  name: string,
  color: string,
): Promise<string> {
  return invoke("create_gallery_folder", { name, color });
}

export function moveGalleryImage(
  path: string,
  folder: string | null,
): Promise<void> {
  return invoke("move_gallery_image", { path, folder });
}

type GalleryDeleteReport = {
  deleted: string[];
  hideOnly: string[];
  failures: { path: string; message: string }[];
};

export function deleteGalleryImages(
  rootDirectory: string,
  photos: readonly GalleryPhoto[],
): Promise<GalleryDeleteReport> {
  return invoke("delete_gallery_images", {
    rootDirectory,
    paths: photos.map(({ path }) => path),
  });
}

export type GalleryScanPhoto = {
  id: number;
  path: string;
  filename: string;
  imported: boolean;
};

export type GalleryScanPage = {
  pageSize: number;
  total: number;
  skipped: number;
  done: boolean;
  photos: GalleryScanPhoto[];
};

export type GalleryImportMode = "copy" | "move";

type GalleryImportReport = {
  imported: number[];
  failures: GalleryAnalysisFailure[];
};

export function startGalleryScan(): Promise<number> {
  return invoke("start_gallery_scan");
}

export function getGalleryScan(
  scanId: number,
  page: number,
): Promise<GalleryScanPage> {
  return invoke("get_gallery_scan", { scanId, page });
}

export function stopGalleryScan(
  scanId: number,
  discard: boolean,
): Promise<void> {
  return invoke("stop_gallery_scan", { scanId, discard });
}

export function getGalleryScanThumbnail(
  scanId: number,
  photoId: number,
): Promise<string | null> {
  return invoke("get_gallery_scan_thumbnail", { scanId, photoId });
}

export function importGalleryScan(
  scanId: number,
  photoIds: number[],
  mode: GalleryImportMode,
  { folder, rootDirectory }: GalleryLibrary,
): Promise<GalleryImportReport> {
  return invoke("import_gallery_scan", {
    scanId,
    photoIds,
    mode,
    folder,
    rootDirectory,
  });
}

export function analyzeGalleryFolder(
  library: GalleryLibrary,
  photos: readonly GalleryPhoto[],
  modelId: number,
  selectedOnly: boolean,
  onProgress: (progress: GalleryAnalysisProgress) => void,
): Promise<GalleryAnalysisPreview> {
  const progress = new Channel<GalleryAnalysisProgress>(onProgress);
  return invoke("analyze_gallery_folder", {
    request: {
      directory: library.directory,
      folder: library.folder,
      paths: photos.map(({ path }) => path),
      modelId,
      selectedOnly,
    },
    progress,
  });
}

export function applyGalleryAnalysis(
  rootDirectory: string,
  changes: GalleryAnalysisChange[],
): Promise<GalleryAnalysisReport> {
  return invoke("apply_gallery_analysis", {
    request: { rootDirectory, changes },
  });
}

export function readRemovedPhotos(key: string): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(saved)
      ? saved.filter((value): value is string => typeof value === "string")
      : [];
  } catch {
    return [];
  }
}

export function readGalleryRemovals(photos: readonly GalleryPhoto[]) {
  const keys = new Set(photos.map(({ removedKey }) => removedKey));
  const removals = new Map<string, string[]>();
  for (const key of keys) {
    removals.set(key, readRemovedPhotos(key));
  }
  return removals;
}

export function savePhotoTags(
  photo: GalleryPhoto,
  tags: PhotoTag[],
  previousTags: readonly PhotoTag[],
): Promise<PhotoTag[]> {
  return invoke("set_gallery_photo_tags", {
    path: photo.path,
    tags,
    previousTags,
  });
}

export function loadPhotoHistogram(path: string): Promise<number[][] | null> {
  return invoke("get_gallery_photo_histogram", { path });
}

export function loadPhotoCaptureMetadata(
  path: string,
): Promise<PhotoCaptureMetadata | null> {
  return invoke("get_gallery_photo_capture_metadata", { path });
}

export type WallpaperDisplay = {
  id: number;
  name: string;
  isPrimary: boolean;
};

type WallpaperTarget = { kind: "display"; id: number } | { kind: "all" };

export function listGalleryWallpaperDisplays(): Promise<WallpaperDisplay[]> {
  return invoke("list_gallery_wallpaper_displays");
}

export function setGalleryWallpaper(
  path: string,
  target: WallpaperTarget,
): Promise<void> {
  return invoke("set_gallery_wallpaper", { path, target });
}

/** 显示器可能重名或缺名字，统一在这里生成可读标签。 */
export function wallpaperDisplayLabel(
  displays: readonly WallpaperDisplay[],
  display: WallpaperDisplay,
) {
  const index = displays.findIndex((item) => item.id === display.id);
  const duplicate = displays.some(
    (item) => item.id !== display.id && item.name === display.name,
  );
  if (!display.name) return `显示器 ${index + 1}`;
  return duplicate ? `${display.name}（显示器 ${index + 1}）` : display.name;
}

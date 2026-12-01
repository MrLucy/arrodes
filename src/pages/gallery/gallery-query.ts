import type { GalleryPhoto } from "./photos";

export type GalleryFilters = {
  tags: readonly string[];
  orientation: "any" | "landscape" | "portrait" | "square";
  from: string;
  to: string;
};

export type GallerySort =
  | "default"
  | "capture-newest"
  | "capture-oldest"
  | "import-newest"
  | "import-oldest";

export const defaultGalleryFilters: GalleryFilters = {
  tags: [],
  orientation: "any",
  from: "",
  to: "",
};

export function galleryFilterCount({
  tags,
  orientation,
  from,
  to,
}: GalleryFilters) {
  return (
    tags.length + Number(orientation !== "any") + Number(Boolean(from || to))
  );
}

export function galleryTagOptions(photos: readonly GalleryPhoto[]) {
  const tags = new Map<string, string>();
  for (const photo of photos) {
    for (const { name, color } of photo.tags ?? []) {
      if (!tags.has(name)) tags.set(name, color);
    }
  }
  return [...tags].sort(([first], [second]) =>
    first.localeCompare(second, "zh-CN"),
  );
}

function normalizeCaptureTime(value?: string | null) {
  const date =
    /^(?!0000)(\d{4})[:-](0[1-9]|1[0-2])[:-](0[1-9]|[12]\d|3[01])(?=$|[ T])/.exec(
      value ?? "",
    );
  return date && value
    ? `${date[1]}-${date[2]}-${date[3]}${value.slice(10).replace(/^T/, " ")}`
    : null;
}

export function queryGalleryPhotos(
  photos: readonly GalleryPhoto[],
  query: string,
  filters: GalleryFilters,
  sort: GallerySort,
) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const captureSort = sort.startsWith("capture-");
  const matches: { photo: GalleryPhoto; time: string | null }[] = [];

  for (const photo of photos) {
    const tags = photo.tags ?? [];
    if (!filters.tags.every((name) => tags.some((tag) => tag.name === name)))
      continue;

    if (words.length) {
      const fields = [
        photo.title,
        photo.filename,
        ...tags.map(({ name }) => name),
      ].map((field) => field.toLowerCase());
      if (!words.every((word) => fields.some((field) => field.includes(word))))
        continue;
    }

    const orientation =
      photo.width === photo.height
        ? "square"
        : photo.width > photo.height
          ? "landscape"
          : "portrait";
    if (filters.orientation !== "any" && filters.orientation !== orientation)
      continue;

    const capture =
      captureSort || filters.from || filters.to
        ? normalizeCaptureTime(photo.capturedAt)
        : null;
    if (filters.from || filters.to) {
      const day = capture?.slice(0, 10);
      if (
        !day ||
        (filters.from && day < filters.from) ||
        (filters.to && day > filters.to)
      )
        continue;
    }

    matches.push({
      photo,
      time: captureSort ? capture : (photo.importedAt ?? null),
    });
  }

  if (sort !== "default") {
    const direction = sort.endsWith("newest") ? -1 : 1;
    matches.sort((first, second) => {
      if (first.time === second.time) return 0;
      if (first.time === null) return 1;
      if (second.time === null) return -1;
      return first.time < second.time ? -direction : direction;
    });
  }
  return matches.map(({ photo }) => photo);
}

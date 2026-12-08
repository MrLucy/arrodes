import "./upload-file.css";

import { FileUp, Image, LoaderCircle, Trash2 } from "lucide-react";
import {
  type DragEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import csvIcon from "@/assets/images/csv.png";
import docIcon from "@/assets/images/doc.png";
import markdownIcon from "@/assets/images/md.png";
import mp3Icon from "@/assets/images/mp3.png";
import mp4Icon from "@/assets/images/mp4.png";
import pdfIcon from "@/assets/images/pdf.png";
import pptIcon from "@/assets/images/ppt.png";
import tarIcon from "@/assets/images/tar.png";
import txtIcon from "@/assets/images/txt.png";
import unknownIcon from "@/assets/images/unknown.png";
import zipIcon from "@/assets/images/zip.png";
import { formatFileSize } from "@/lib/file-size";
import {
  type NotchDroppedFile,
  pickNotchUpload,
  supportsNotchPanel,
  useNotchPanelDrop,
} from "@/lib/notch-panel";

type TopUploadFilePanelProps = {
  onUpload?: (file: File) => void | Promise<void>;
  nativeDrop?: boolean;
};

type UploadedFile = {
  id: number;
  file: File | NotchDroppedFile;
  preview: string | null;
};

const focusOutline =
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";
const effectLayer =
  "pointer-events-none absolute inset-0 -z-1 rounded-[inherit]";
const fileTypeIcons = new Map([
  ["csv", csvIcon],
  ["doc", docIcon],
  ["docx", docIcon],
  ["md", markdownIcon],
  ["markdown", markdownIcon],
  ["m4v", mp4Icon],
  ["mov", mp4Icon],
  ["mp3", mp3Icon],
  ["mp4", mp4Icon],
  ["pdf", pdfIcon],
  ["ppt", pptIcon],
  ["pptx", pptIcon],
  ["tar", tarIcon],
  ["tgz", tarIcon],
  ["tbz", tarIcon],
  ["tbz2", tarIcon],
  ["txz", tarIcon],
  ["tzst", tarIcon],
  ["txt", txtIcon],
  ["zip", zipIcon],
]);

function hasFiles(dataTransfer: DataTransfer | null) {
  return dataTransfer?.types.includes("Files");
}

function updateDragPosition(target: HTMLElement, x: number, y: number) {
  const { left, top } = target.getBoundingClientRect();
  target.style.setProperty("--upload-x", `${x - left}px`);
  target.style.setProperty("--upload-y", `${y - top}px`);
}

function isImageFile(name: string) {
  return /\.(avif|bmp|gif|heic|heif|ico|jpe?g|png|svg|tiff?|webp)$/i.test(name);
}

function fileIcon(name: string) {
  const normalizedName = name.toLowerCase();
  if (/\.tar\.(gz|bz2|xz|zst)$/.test(normalizedName)) return tarIcon;
  const extension = /\.([^.]+)$/.exec(normalizedName)?.[1] ?? "";
  return fileTypeIcons.get(extension) ?? unknownIcon;
}

function TopUploadFilePanel({
  onUpload,
  nativeDrop = false,
}: TopUploadFilePanelProps) {
  const nativeUpload = nativeDrop && supportsNotchPanel;
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLElement>(null);
  const strip = useRef<HTMLUListElement>(null);
  const dragDepth = useRef(0);
  const busy = useRef(false);
  const mounted = useRef(false);
  const nextId = useRef(0);
  const previewUrls = useRef(new Set<string>());
  const [localDrag, setLocalDrag] = useState(false);
  const [pending, setPending] = useState(false);
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const titleId = useId();
  const hintId = useId();

  useEffect(() => {
    mounted.current = true;
    const urls = previewUrls.current;
    function preventFileNavigation(event: globalThis.DragEvent) {
      if (hasFiles(event.dataTransfer)) event.preventDefault();
    }

    window.addEventListener("dragover", preventFileNavigation);
    window.addEventListener("drop", preventFileNavigation);
    return () => {
      mounted.current = false;
      window.removeEventListener("dragover", preventFileNavigation);
      window.removeEventListener("drop", preventFileNavigation);
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  useEffect(() => {
    const list = strip.current;
    if (!list) return;

    const scrollWithWheel = (event: WheelEvent) => {
      if (
        event.shiftKey ||
        event.ctrlKey ||
        Math.abs(event.deltaX) >= Math.abs(event.deltaY)
      ) {
        return;
      }

      const multiplier =
        event.deltaMode === 1
          ? 16
          : event.deltaMode === 2
            ? list.clientWidth
            : 1;
      const previous = list.scrollLeft;
      list.scrollLeft += event.deltaY * multiplier;
      if (list.scrollLeft !== previous) event.preventDefault();
    };

    list.addEventListener("wheel", scrollWithWheel, { passive: false });
    return () => list.removeEventListener("wheel", scrollWithWheel);
  }, []);

  useLayoutEffect(() => {
    if (strip.current && revision) {
      strip.current.scrollLeft = strip.current.scrollWidth;
    }
  }, [revision]);

  function addFiles(selection: UploadedFile["file"][], uploaded = false) {
    if (!mounted.current || !selection.length) return;

    const entries = selection.map((file) => {
      let preview = null;
      if ("thumbnail" in file) {
        if (file.thumbnail) preview = `data:image/png;base64,${file.thumbnail}`;
      } else if (file.type.startsWith("image/") || isImageFile(file.name)) {
        preview = URL.createObjectURL(file);
        previewUrls.current.add(preview);
      }
      return { id: ++nextId.current, file, preview };
    });

    setFiles((previous) => [...previous, ...entries]);
    setRevision(nextId.current);
    setError("");
    setMessage(
      selection.length === 1
        ? `${uploaded ? "上传成功" : "文件已就绪"}。${selection[0].name}`
        : `${selection.length} 个文件${uploaded ? "上传成功" : "已就绪"}。`,
    );
  }

  function removeFile(entry: UploadedFile) {
    if (entry.preview && previewUrls.current.delete(entry.preview)) {
      URL.revokeObjectURL(entry.preview);
    }
    setFiles((previous) => previous.filter(({ id }) => id !== entry.id));
    setMessage(`已移除。${entry.file.name}`);
  }

  async function upload(selection: FileList, directory = false) {
    if (busy.current || (!selection.length && !directory)) return;
    if (directory) {
      setError("请选择文件。");
      return;
    }

    const selected = Array.from(selection);
    if (!onUpload) {
      addFiles(selected);
      return;
    }

    busy.current = true;
    setError("");
    setPending(true);
    const uploaded: File[] = [];
    try {
      for (const file of selected) {
        try {
          await onUpload(file);
          uploaded.push(file);
        } catch {
          // Continue with the other files in this drop.
        }
      }
      addFiles(uploaded, true);
      const failed = selected.length - uploaded.length;
      if (failed) setError(`${failed} 个文件上传失败，请重试。`);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const externalDrag = useNotchPanelDrop(nativeUpload, (drops) => {
    const uploaded: NotchDroppedFile[] = [];
    const errors: string[] = [];
    for (const drop of drops) {
      if ("Err" in drop) errors.push(drop.Err);
      else uploaded.push(drop.Ok);
    }
    const last = uploaded.at(-1);
    if (panel.current && last) updateDragPosition(panel.current, ...last.point);
    addFiles(uploaded, true);
    if (errors.length) {
      setError(
        errors.length === 1
          ? errors[0]
          : `${errors.length} 个文件上传失败。${errors.join(" ")}`,
      );
    }
  });
  const dragging = !pending && (localDrag || Boolean(externalDrag));
  let title = "拖拽文件到此处，或点击上传";
  if (dragging) title = "松开即可上传";
  if (pending) title = "正在上传…";

  useLayoutEffect(() => {
    if (panel.current && externalDrag && !pending) {
      updateDragPosition(panel.current, ...externalDrag);
    }
  }, [externalDrag, pending]);

  async function openPicker() {
    if (busy.current) return;
    panel.current?.style.removeProperty("--upload-x");
    panel.current?.style.removeProperty("--upload-y");
    if (!nativeUpload) {
      input.current?.click();
      return;
    }

    busy.current = true;
    setError("");
    setPending(true);
    try {
      const file = await pickNotchUpload();
      if (file) addFiles([file], true);
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "上传文件失败，请重试。");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  function handleDragEnter(event: DragEvent<HTMLElement>) {
    if (!hasFiles(event.dataTransfer)) return;
    event.preventDefault();
    if (busy.current) return;
    dragDepth.current += 1;
    updateDragPosition(event.currentTarget, event.clientX, event.clientY);
    setLocalDrag(true);
  }

  function handleDragOver(event: DragEvent<HTMLElement>) {
    if (!hasFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = busy.current ? "none" : "copy";
    if (!busy.current) {
      updateDragPosition(event.currentTarget, event.clientX, event.clientY);
    }
  }

  function handleDragLeave() {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setLocalDrag(false);
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    if (!hasFiles(event.dataTransfer)) return;
    event.preventDefault();
    dragDepth.current = 0;
    setLocalDrag(false);
    updateDragPosition(event.currentTarget, event.clientX, event.clientY);

    if (nativeUpload) return;
    const { files, items } = event.dataTransfer;
    const directory = Array.from(items).some(
      (item) => item.webkitGetAsEntry?.()?.isDirectory,
    );
    void upload(files, directory);
  }

  return (
    <>
      <section
        ref={panel}
        aria-label="文件上传"
        className="group/upload-panel relative isolate mx-auto grid min-h-[88px] w-full max-w-[520px] grid-cols-1 rounded-lg border border-dashed border-border-strong bg-card text-center text-foreground transition-[border-color] duration-180 ease-[ease] data-[dragging=true]:border-ring motion-reduce:transition-none"
        data-dragging={dragging}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <span aria-hidden="true" className={`top-upload-dots ${effectLayer}`} />
        <input
          ref={input}
          type="file"
          hidden
          onChange={(event) => {
            const selection = event.currentTarget.files;
            if (selection) void upload(selection);
            event.currentTarget.value = "";
          }}
        />
        {revision > 0 && (
          <span
            key={revision}
            aria-hidden="true"
            className={`top-upload-wave opacity-0 motion-safe:animate-[top-upload-wave_5.5s_cubic-bezier(0.17,0.72,0.25,1)] ${effectLayer}`}
          />
        )}
        <button
          type="button"
          className={`group/upload-target flex w-full min-w-0 cursor-pointer flex-col items-center justify-center rounded-[inherit] px-2.5 py-2 disabled:cursor-wait *:pointer-events-none ${focusOutline}`}
          aria-labelledby={titleId}
          aria-describedby={hintId}
          disabled={pending}
          onClick={() => void openPicker()}
        >
          <span
            className="mb-1 grid size-[27px] place-items-center rounded-md border border-border bg-muted text-secondary-ink transition-[border-color,color,translate] duration-180 ease-[ease] group-[:hover]/upload-target:-translate-y-px group-[:hover]/upload-target:border-border-tertiary group-[:hover]/upload-target:text-foreground group-data-[dragging=true]/upload-panel:-translate-y-px group-data-[dragging=true]/upload-panel:border-border-tertiary group-data-[dragging=true]/upload-panel:text-foreground motion-reduce:transition-none"
            aria-hidden="true"
          >
            {pending ? (
              <LoaderCircle className="motion-safe:animate-spin" size={15} />
            ) : (
              <FileUp size={15} />
            )}
          </span>
          <span id={titleId} className="text-[13px]/[18px] font-semibold">
            {title}
          </span>
          <span
            id={hintId}
            className="mt-0.5 max-w-full truncate text-[10px]/[14px] text-muted-foreground data-[error=true]:text-destructive"
            data-error={Boolean(error)}
            role={error ? "alert" : undefined}
            title={error || undefined}
          >
            {error || "支持批量拖入图片、文档、媒体和压缩包"}
          </span>
        </button>
        <span className="sr-only" role="status">
          {pending ? "正在上传…" : message}
        </span>
        <span
          aria-hidden="true"
          className={`top-upload-drag-highlight opacity-0 transition-opacity duration-180 ease-[ease] group-data-[dragging=true]/upload-panel:opacity-100 motion-reduce:transition-none ${effectLayer}`}
        />
      </section>
      <ul
        ref={strip}
        className={`mx-auto mt-2 flex min-h-[62px] w-full max-w-[520px] gap-[7px] overflow-x-auto overscroll-x-contain p-px scrollbar-none [&::-webkit-scrollbar]:hidden ${focusOutline}`}
        role="list"
        aria-label="已上传文件"
        tabIndex={files.length ? 0 : undefined}
      >
        {files.length === 0 && (
          <li className="grid w-full place-items-center text-[11px] text-muted-foreground">
            暂无文件
          </li>
        )}
        {files.map((entry) => {
          const { name, size } = entry.file;
          return (
            <li
              key={entry.id}
              className="group/file-card relative flex h-[60px] w-[62px] flex-none flex-col items-center justify-center gap-1 rounded-md border border-border bg-card px-[5px] text-foreground"
              title={`${name} · ${formatFileSize(size)}`}
            >
              <span
                className="relative grid size-9 flex-none place-items-center rounded-xs text-secondary-ink"
                aria-hidden="true"
              >
                {entry.preview || isImageFile(name) ? (
                  <Image size={18} />
                ) : (
                  <img
                    src={fileIcon(name)}
                    alt=""
                    className="size-full object-contain"
                    loading="lazy"
                    draggable={false}
                  />
                )}
                {entry.preview && (
                  <img
                    src={entry.preview}
                    alt=""
                    className="absolute inset-0 m-auto size-[27px] rounded-[inherit] bg-card object-cover"
                    loading="lazy"
                    draggable={false}
                    onError={(event) => {
                      event.currentTarget.hidden = true;
                    }}
                  />
                )}
              </span>
              <span className="w-full truncate text-center text-[10px]/[13px]">
                {name}
              </span>
              <button
                type="button"
                className={`absolute top-0.5 right-0.5 grid size-5 cursor-pointer place-items-center rounded-xs bg-accent text-foreground opacity-0 hover:bg-surface-high group-[:hover]/file-card:opacity-100 group-focus-within/file-card:opacity-100 ${focusOutline}`}
                aria-label={`移除 ${name}`}
                title={`移除 ${name}`}
                onClick={() => removeFile(entry)}
              >
                <Trash2 aria-hidden="true" size={12} />
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export default TopUploadFilePanel;

import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";

type GalleryStorage = {
  appDataDir: string;
  configFile: string;
  defaultDirectory: string;
  directory: string;
};

type StorageAction =
  | "choose_gallery_directory"
  | "reset_gallery_directory"
  | "open_gallery_directory";

const rowDescription = "mt-0.5 text-xs/4 text-muted-foreground";
const pathStyle = "min-w-0 font-mono text-xs/5 wrap-anywhere select-text";

function pathName(path: string) {
  return (
    path
      .split(/[/\\]+/)
      .filter(Boolean)
      .at(-1) ?? path
  );
}

export function GalleryStorageSettings() {
  const desktop = isTauri();
  const [storage, setStorage] = useState<GalleryStorage>();
  const [loading, setLoading] = useState(desktop);
  const [pending, setPending] = useState<StorageAction>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    void invoke<GalleryStorage>("get_gallery_storage")
      .then((result) => {
        if (active) setStorage(result);
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(typeof reason === "string" ? reason : "无法读取画廊设置。");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [desktop]);

  async function run(action: StorageAction) {
    setPending(action);
    setError("");
    setNotice("");
    try {
      const updated = await invoke<GalleryStorage | null | void>(action);
      if (updated) {
        setStorage(updated);
        setNotice(
          action === "reset_gallery_directory"
            ? "已恢复默认画廊目录。"
            : "已更新画廊目录。",
        );
      }
    } catch (reason) {
      setError(
        typeof reason === "string" ? reason : "画廊目录操作失败，请重试。",
      );
    } finally {
      setPending(undefined);
    }
  }

  const isDefault = storage?.directory === storage?.defaultDirectory;
  const busy = loading || pending !== undefined;

  return (
    <section aria-labelledby="gallery-storage-heading" className="space-y-2">
      <h2 className="text-sm font-medium" id="gallery-storage-heading">
        画廊存储
      </h2>
      <div className="settings-card">
        <div className="settings-card-row">
          <div>
            <p className="text-sm/5 font-medium">存储目录</p>
            <p className={rowDescription} id="gallery-directory-help">
              选择 <code>image-gallery</code>{" "}
              或其上级文件夹。刘海上传的图片会保存在应用数据目录下的{" "}
              <code>image-gallery</code>。
            </p>
          </div>
          <div className="min-w-0 space-y-2 @min-[32rem]/settings:text-right">
            {storage ? (
              <div className="space-y-1">
                <p className="text-xs/4 text-muted-foreground">
                  当前目录{isDefault ? " · 默认" : " · 自定义"}
                </p>
                <p className={pathStyle}>{pathName(storage.directory)}</p>
              </div>
            ) : (
              <p className="text-sm/5 text-muted-foreground">
                {loading
                  ? "正在读取目录…"
                  : desktop
                    ? "当前目录不可用"
                    : "请在桌面应用中管理存储目录"}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-x-1 gap-y-1 @min-[32rem]/settings:justify-end">
              <Button
                className="px-2 transition-colors"
                disabled={!storage || busy}
                onClick={() => void run("open_gallery_directory")}
                size="sm"
                variant="ghost"
              >
                打开目录
              </Button>
              <Button
                className="px-2 transition-colors"
                disabled={
                  !desktop || busy || (storage !== undefined && isDefault)
                }
                onClick={() => void run("reset_gallery_directory")}
                size="sm"
                variant="ghost"
              >
                {pending === "reset_gallery_directory"
                  ? "正在恢复…"
                  : "恢复默认"}
              </Button>
              <Button
                aria-describedby="gallery-directory-help"
                className="bg-transparent px-2 transition-colors dark:bg-transparent"
                disabled={!desktop || busy}
                onClick={() => void run("choose_gallery_directory")}
                size="sm"
                variant="outline"
              >
                {pending === "choose_gallery_directory"
                  ? "正在选择…"
                  : "更改目录"}
              </Button>
            </div>
            {error && (
              <p
                className="text-sm/5 wrap-anywhere text-destructive"
                role="alert"
              >
                {error}
              </p>
            )}
            {notice && (
              <p className="text-sm/5" role="status">
                {notice}
              </p>
            )}
          </div>
        </div>

        {storage && (
          <dl className="border-t border-border">
            <StoragePath
              description="Arrodes 存放本机数据的位置"
              label="应用数据目录"
              path={storage.appDataDir}
            />
            <StoragePath
              description="记录当前画廊存储目录"
              label="配置文件"
              path={storage.configFile}
            />
          </dl>
        )}
      </div>
    </section>
  );
}

function StoragePath({
  description,
  label,
  path,
}: {
  description: string;
  label: string;
  path: string;
}) {
  return (
    <div className="settings-card-row">
      <dt>
        <span className="block text-sm/5 font-medium">{label}</span>
        <span className={`block ${rowDescription}`}>{description}</span>
      </dt>
      <dd
        className={`${pathStyle} text-muted-foreground @min-[32rem]/settings:text-right`}
      >
        {pathName(path)}
      </dd>
    </div>
  );
}

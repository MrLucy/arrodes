import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { type FormEvent, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";

import { SettingsPage } from "../settings-page";

type LanSettings = {
  enabled: boolean;
  active: boolean;
  name: string;
  defaultName: string;
  directory: string;
  defaultDirectory: string;
};

type SettingsAction = "search" | "name" | "choose" | "reset";

const descriptionClassName = "mt-0.5 text-xs/4 text-muted-foreground";
const controlsClassName = "min-w-0 @min-[32rem]/settings:justify-self-end";

export function LanSettingsPage() {
  const desktop = isTauri();
  const [settings, setSettings] = useState<LanSettings>();
  const [nameDraft, setNameDraft] = useState<string>();
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [pending, setPending] = useState<SettingsAction>();
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    function refresh() {
      if (!active) return;
      void invoke<LanSettings>("get_lan_settings")
        .then((updated) => {
          if (active) {
            setSettings(updated);
            setLoadError("");
          }
        })
        .catch((error: unknown) => {
          if (active) {
            setLoadError(
              typeof error === "string" ? error : "无法读取设备互传设置。",
            );
          }
        });
    }
    const subscription = listen("lan-discovery:initialized", refresh, {
      target: "main",
    });
    void subscription.then(refresh, refresh);
    return () => {
      active = false;
      void subscription.then((unlisten) => unlisten()).catch(console.error);
    };
  }, [desktop, loadAttempt]);

  async function run(
    action: SettingsAction,
    request: () => Promise<LanSettings | null>,
    success: string,
  ) {
    if (!settings || pending) return;
    setPending(action);
    setFeedback(undefined);
    try {
      const updated = await request();
      if (updated) {
        setSettings(updated);
        if (action === "name") setNameDraft(undefined);
        setFeedback({ text: success });
      }
    } catch (error) {
      setFeedback({
        error: true,
        text:
          typeof error === "string" ? error : "无法保存设备互传设置，请重试。",
      });
    } finally {
      setPending(undefined);
    }
  }

  function toggleSearch() {
    const enabled = !settings?.enabled;
    void run(
      "search",
      () =>
        invoke("update_lan_discovery", {
          update: { action: "setEnabled", enabled },
        }),
      enabled ? "已允许其他设备发现这台电脑。" : "已停止被发现。",
    );
  }

  const name = nameDraft ?? settings?.name ?? "";
  const busy = !settings || pending !== undefined;
  const isDefaultDirectory = settings?.directory === settings?.defaultDirectory;

  function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (name.trim() === settings?.name) return;
    void run(
      "name",
      () =>
        invoke("update_lan_discovery", { update: { action: "setName", name } }),
      "已保存本机显示名称。",
    );
  }

  return (
    <SettingsPage
      title="设备互传"
      description="管理设备发现、文件接收和保存位置。"
    >
      <section aria-labelledby="lan-settings-heading" className="space-y-2">
        <h2 className="text-sm font-medium" id="lan-settings-heading">
          设备发现与接收
        </h2>
        <div className="settings-card">
          <div className="settings-card-row">
            <div>
              <p className="text-sm/5 font-medium" id="lan-search-label">
                允许被发现
              </p>
              <p className={descriptionClassName} id="lan-search-help">
                开启后，同一局域网里的其他 Arrodes
                设备可以看到这台电脑并发起传输。
              </p>
            </div>
            <button
              aria-checked={settings?.enabled ?? false}
              aria-describedby="lan-search-help"
              aria-labelledby="lan-search-label"
              className={`${controlsClassName} group flex min-h-8 w-fit cursor-pointer items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-default disabled:opacity-50`}
              disabled={busy}
              onClick={toggleSearch}
              role="switch"
              type="button"
            >
              <span
                aria-hidden="true"
                className="flex h-5 w-9 items-center rounded-full border border-input bg-surface-raised p-0.5 transition-colors group-aria-checked:border-primary group-aria-checked:bg-primary motion-reduce:transition-none"
              >
                <span className="size-3.5 rounded-full bg-muted-foreground transition-transform group-aria-checked:translate-x-4 group-aria-checked:bg-primary-foreground motion-reduce:transition-none" />
              </span>
            </button>
          </div>

          <form className="settings-card-row" onSubmit={saveName}>
            <div>
              <label
                className="block text-sm/5 font-medium"
                htmlFor="lan-device-name"
              >
                本机显示名称
              </label>
              <p className={descriptionClassName} id="lan-name-help">
                其他设备发现这台电脑时会看到此名称。留空保存可恢复电脑名称。
              </p>
            </div>
            <div className="flex min-w-0 items-center gap-2">
              <input
                aria-describedby="lan-name-help"
                autoComplete="off"
                className="form-control w-full text-sm/5"
                disabled={busy}
                id="lan-device-name"
                onChange={(event) => setNameDraft(event.target.value)}
                placeholder={settings?.defaultName}
                spellCheck={false}
                value={name}
              />
              <Button
                disabled={busy || name.trim() === settings?.name}
                size="sm"
                type="submit"
                variant="outline"
              >
                {pending === "name" ? "保存中…" : "保存"}
              </Button>
            </div>
          </form>

          <div className="settings-card-row">
            <div>
              <p className="text-sm/5 font-medium">接收文件保存位置</p>
              <p className={descriptionClassName} id="lan-directory-help">
                用于保存收到的文件。默认是应用数据目录下的 <code>lan</code>{" "}
                文件夹。
              </p>
            </div>
            <div
              className={`${controlsClassName} space-y-2 @min-[32rem]/settings:text-right`}
            >
              <p className="font-mono text-xs/5 wrap-anywhere select-text">
                {settings?.directory ?? "appDataDir/lan"}
              </p>
              <div className="flex flex-wrap items-center gap-1 @min-[32rem]/settings:justify-end">
                <Button
                  disabled={busy || isDefaultDirectory}
                  onClick={() =>
                    void run(
                      "reset",
                      () => invoke("reset_lan_directory"),
                      "已恢复默认保存位置。",
                    )
                  }
                  size="sm"
                  variant="ghost"
                >
                  {pending === "reset" ? "正在恢复…" : "恢复默认"}
                </Button>
                <Button
                  aria-describedby="lan-directory-help"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      "choose",
                      () => invoke("choose_lan_directory"),
                      "已更新保存位置。",
                    )
                  }
                  size="sm"
                  variant="outline"
                >
                  {pending === "choose" ? "正在选择…" : "更改目录"}
                </Button>
              </div>
            </div>
          </div>
        </div>

        {loadError ? (
          <div className="flex flex-wrap items-center gap-2" role="alert">
            <p className="text-sm text-destructive">{loadError}</p>
            <Button
              onClick={() => {
                setLoadError("");
                setLoadAttempt((attempt) => attempt + 1);
              }}
              size="sm"
              variant="outline"
            >
              重新加载
            </Button>
          </div>
        ) : !settings ? (
          <p className="text-sm text-muted-foreground" role="status">
            {desktop
              ? "正在读取设备互传设置…"
              : "请在 Arrodes 桌面应用中管理设备互传设置。"}
          </p>
        ) : null}
        {settings?.enabled && !settings.active && (
          <p className="text-sm text-destructive" role="alert">
            设备发现未能启动。请检查网络和访问权限，关闭开关后重新开启。
          </p>
        )}
        {feedback && (
          <p
            className={
              feedback.error
                ? "text-sm text-destructive"
                : "text-sm text-muted-foreground"
            }
            role={feedback.error ? "alert" : "status"}
          >
            {feedback.text}
          </p>
        )}
      </section>
    </SettingsPage>
  );
}

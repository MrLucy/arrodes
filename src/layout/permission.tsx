import { invoke, isTauri } from "@tauri-apps/api/core";
import { ArrowRight, Check, Keyboard, Mic, Network } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { Button } from "@/components/ui/button";

import { AppLayout } from "./index";

const permissions = [
  {
    id: "microphone",
    label: "麦克风",
    description: "录制音频，以及在笔记中使用语音听写。",
    icon: Mic,
  },
  {
    id: "inputMonitoring",
    label: "输入监控",
    description: "让 Option 加字母等需要输入监控的录音快捷键在其他应用中生效。",
    icon: Keyboard,
  },
  {
    id: "localNetwork",
    label: "局域网",
    description: "发现同一局域网内的设备，并在设备间收发文件。",
    icon: Network,
  },
] as const;

type Permission = (typeof permissions)[number]["id"];
type PermissionStatus =
  "pending" | "granted" | "settings" | "notRequired" | "unverified";
type Permissions = Record<Permission, PermissionStatus>;

function PermissionGuide({ onEnter }: { onEnter: () => void }) {
  const [snapshot, setSnapshot] = useState<Permissions | null>(null);
  const [busy, setBusy] = useState<Permission | null>(null);
  const [error, setError] = useState("");
  const action = useRef(false);
  const actionVersion = useRef(0);
  const refreshing = useRef(false);
  const networkRequested = useRef(false);
  const inputRequested = useRef(false);

  async function refresh(reportError = false) {
    if (action.current || refreshing.current) return;
    refreshing.current = true;
    const version = actionVersion.current;
    try {
      const next = await invoke<Permissions>("get_app_permissions", {
        checkLocalNetwork: networkRequested.current,
      });
      if (version !== actionVersion.current) return;
      if (next.inputMonitoring === "pending" && inputRequested.current) {
        next.inputMonitoring = "settings";
      }
      if (reportError || snapshot === null) setError("");
      setSnapshot(next);
    } catch (failure) {
      if (version !== actionVersion.current || (!reportError && snapshot))
        return;
      setError(
        typeof failure === "string" ? failure : "无法检查系统权限，请重试。",
      );
    } finally {
      refreshing.current = false;
    }
  }

  const onRefresh = useEffectEvent(refresh);

  useEffect(() => {
    const onFocus = () => void onRefresh();
    const initialCheck = window.setTimeout(() => void onRefresh(true), 0);
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearTimeout(initialCheck);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  // Bonjour may report a denial while the first system prompt is still open.
  useEffect(() => {
    if (
      !networkRequested.current ||
      (snapshot?.localNetwork !== "settings" &&
        snapshot?.localNetwork !== "unverified")
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void onRefresh();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [snapshot?.localNetwork]);

  async function runAction(
    task: NonNullable<typeof busy>,
    operation: () => Promise<void>,
  ) {
    if (action.current) return;
    action.current = true;
    actionVersion.current += 1;
    setBusy(task);
    setError("");
    try {
      await operation();
    } catch (failure) {
      setError(typeof failure === "string" ? failure : "操作失败，请重试。");
    } finally {
      action.current = false;
      setBusy(null);
    }
  }

  function authorize(id: Permission) {
    void runAction(id, async () => {
      if (id === "localNetwork") networkRequested.current = true;
      if (snapshot?.[id] === "settings") {
        await invoke("open_app_permission_settings", { permission: id });
        return;
      }

      const status = await invoke<PermissionStatus>("request_app_permission", {
        permission: id,
      });
      if (id === "inputMonitoring") inputRequested.current = true;
      setSnapshot((previous) => previous && { ...previous, [id]: status });
    });
  }

  const required = permissions.filter(
    ({ id }) => snapshot?.[id] !== "notRequired",
  );
  const granted = required.filter(
    ({ id }) => snapshot?.[id] === "granted",
  ).length;

  return (
    <div className="flex h-dvh flex-col bg-background">
      <div className="h-11 shrink-0" data-tauri-drag-region />
      <main className="flex min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-8">
        <section
          className="m-auto w-full max-w-136"
          aria-labelledby="permissions-title"
        >
          <header className="mb-6">
            <h1 id="permissions-title" className="text-headline">
              设置系统权限
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              可按需授权，也可直接进入主界面。相关功能会在获得权限后可用。
            </p>
          </header>

          <div className="mb-3 flex items-center justify-between gap-4">
            <p
              className="text-xs font-medium text-secondary-ink"
              aria-live="polite"
            >
              {snapshot
                ? `已授权 ${granted} / ${required.length}`
                : error
                  ? "权限检查失败"
                  : "正在检查系统权限…"}
            </p>
            <div className="flex gap-1" aria-hidden="true">
              {required.map(({ id }) => (
                <span
                  key={id}
                  data-granted={snapshot?.[id] === "granted"}
                  className="h-1 w-6 rounded-full bg-border-strong motion-safe:transition-colors data-[granted=true]:bg-primary"
                />
              ))}
            </div>
          </div>

          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {required.map(({ id, label, description, icon: Icon }) => {
              const status = snapshot?.[id];
              const buttonLabel =
                status === "settings"
                  ? "打开设置"
                  : status === "unverified"
                    ? "重新检测"
                    : "授权";
              return (
                <li
                  key={id}
                  className="flex min-h-19 items-center gap-3 px-3.5 py-3 sm:px-4"
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-md border border-border bg-background text-secondary-ink">
                    <Icon className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="text-sm font-semibold">{label}</h2>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      {description}
                    </p>
                  </div>
                  {status === "granted" ? (
                    <span className="inline-flex min-w-24 items-center justify-center gap-1.5 px-2 text-xs font-medium text-success">
                      <Check className="size-4" aria-hidden="true" />
                      已授权
                    </span>
                  ) : (
                    <Button
                      className="min-h-8 min-w-24"
                      variant="outline"
                      size="sm"
                      aria-label={`${label}：${buttonLabel}`}
                      disabled={snapshot === null || busy !== null}
                      onClick={() => authorize(id)}
                    >
                      <span
                        className="size-3.5 rounded-[3px] border border-border-tertiary"
                        aria-hidden="true"
                      />
                      {busy === id ? "处理中…" : buttonLabel}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="mt-4 min-h-10 text-xs leading-relaxed text-muted-foreground">
            {error ? (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            ) : snapshot &&
              required.some(({ id }) => snapshot[id] === "settings") ? (
              <div className="space-y-1">
                <p>
                  请在「系统设置 → 隐私与安全性」中为 Arrodes 开启对应权限。
                  如果 macOS 提示退出并重新打开，请按提示操作。
                </p>
                {snapshot.inputMonitoring === "settings" && (
                  <p>
                    如果输入监控列表里没有 Arrodes，请点按「+」并选择
                    Arrodes.app。
                  </p>
                )}
              </div>
            ) : snapshot?.localNetwork === "unverified" ? (
              <p>请确认网络已连接，再重新检测局域网权限。</p>
            ) : null}
          </div>

          <footer className="flex items-center justify-between gap-3">
            <Button
              variant="ghost"
              disabled={busy !== null}
              onClick={() => void refresh(true)}
            >
              重新检查
            </Button>
            <Button onClick={onEnter}>
              进入主界面
              <ArrowRight aria-hidden="true" />
            </Button>
          </footer>
        </section>
      </main>
    </div>
  );
}

function DesktopPermissionLayout() {
  const [showGuide, setShowGuide] = useState<boolean | null>(null);
  const guideRequest = useRef<Promise<boolean> | null>(null);

  useEffect(() => {
    let active = true;
    guideRequest.current ??= invoke<boolean>("take_permission_guide");
    void guideRequest.current
      .then((show) => {
        if (active) setShowGuide(show);
      })
      .catch((error: unknown) => {
        console.error(error);
        if (active) setShowGuide(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (showGuide === null) return <div className="h-dvh bg-background" />;
  return showGuide ? (
    <PermissionGuide onEnter={() => setShowGuide(false)} />
  ) : (
    <AppLayout />
  );
}

export default function PermissionLayout() {
  return isTauri() ? <DesktopPermissionLayout /> : <AppLayout />;
}

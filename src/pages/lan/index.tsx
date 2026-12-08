import { LoaderCircle, Network, Unplug } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";

import computerIcon from "@/assets/images/computer.png";
import { Button, buttonVariants } from "@/components/ui/button";

import { LanSendPanel } from "./send";
import { type LanDevice, useLanDiscovery } from "./use-lan-discovery";

export function LanPage() {
  const location = useLocation();
  const [params] = useSearchParams();
  const linkedDevice = params.get("device");
  const handledLocation = useRef<string>(undefined);
  const {
    desktop,
    discovery,
    readFailed,
    setVirtualDevice,
    updatingVirtualDevice,
  } = useLanDiscovery();
  const [actionError, setActionError] = useState("");
  const [recipient, setRecipient] = useState<LanDevice>();
  const [sending, setSending] = useState(false);
  const enabled = discovery?.enabled ?? false;
  const loading = desktop && discovery === null;
  const devices = [...(discovery?.devices ?? [])].sort((first, second) =>
    first.name.localeCompare(second.name, "zh-CN", { numeric: true }),
  );
  const virtualDevice = discovery?.virtualDevice;
  if (virtualDevice) devices.unshift(virtualDevice);

  function openSendPanel(device: LanDevice) {
    setActionError("");
    if (!sending) setRecipient(device);
  }

  const openLinkedDevice = useEffectEvent((id: string) => {
    const device = devices.find((device) => device.id === id);
    if (device) openSendPanel(device);
    else setActionError("找不到这台设备，请确认设备仍在同一局域网。");
  });

  useEffect(() => {
    if (
      !linkedDevice ||
      loading ||
      sending ||
      handledLocation.current === location.key
    )
      return;
    const task = window.setTimeout(() => {
      handledLocation.current = location.key;
      openLinkedDevice(linkedDevice);
    }, 0);
    return () => window.clearTimeout(task);
  }, [linkedDevice, loading, location.key, sending]);

  function closeSendPanel() {
    if (!recipient) return;
    const id = recipient.id;
    setRecipient(undefined);
    requestAnimationFrame(() =>
      document.getElementById(`lan-device-${id}`)?.focus(),
    );
  }

  async function toggleVirtualDevice() {
    setActionError("");
    try {
      await setVirtualDevice(!virtualDevice);
    } catch (error) {
      setActionError(
        typeof error === "string" ? error : "无法切换本机虚拟设备。",
      );
    }
  }

  let statusTitle = "设备发现未开启";
  let statusMessage = "开启后，同一局域网里的 Arrodes 设备可以互相发现。";
  let StatusIcon = Unplug;

  if (!desktop) {
    statusMessage =
      "请在 Arrodes 桌面应用中开启设备发现，查看同一局域网里的其他设备。";
  } else if (loading) {
    statusTitle = "正在读取搜索状态…";
    statusMessage = "";
    StatusIcon = LoaderCircle;
  } else if (enabled) {
    statusTitle = "正在搜索附近设备";
    statusMessage = "同一局域网里的其他 Arrodes 设备开启发现后，会出现在这里。";
    StatusIcon = Network;
  }

  return (
    <main
      aria-labelledby="lan-title"
      className="flex h-full min-w-0 flex-col bg-background"
    >
      <header className="media-page-header shrink-0" data-tauri-drag-region>
        <h1 id="lan-title">设备互传</h1>
        {virtualDevice !== undefined && (
          <Button
            aria-pressed={Boolean(virtualDevice)}
            disabled={updatingVirtualDevice}
            size="sm"
            type="button"
            variant="outline"
            className="aria-pressed:border-primary aria-pressed:text-link"
            onClick={() => void toggleVirtualDevice()}
          >
            虚拟设备
          </Button>
        )}
      </header>

      {(readFailed || actionError) && (
        <p
          className="border-b border-border px-4 py-2 text-sm text-destructive"
          role="alert"
        >
          {actionError || "无法读取设备发现状态，正在重试。"}
        </p>
      )}

      <div className="relative flex min-h-0 flex-1">
        {devices.length > 0 ? (
          <section
            aria-labelledby="lan-devices-title"
            className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-6"
          >
            <div className="mx-auto max-w-5xl">
              <div className="mb-5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 className="text-sm font-semibold" id="lan-devices-title">
                  {enabled ? "附近设备" : "本机测试设备"}
                </h2>
                <p className="text-xs text-muted-foreground">
                  双击设备发送文件
                </p>
              </div>
              <ul
                className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,8.5rem),1fr))] gap-x-3 gap-y-7"
                role="list"
              >
                {devices.map((device) => (
                  <li className="min-w-0" key={device.id}>
                    <button
                      aria-label={`向 ${device.name} 发送文件`}
                      id={`lan-device-${device.id}`}
                      className="group flex w-full min-w-0 cursor-pointer flex-col items-center gap-2 rounded-md px-2 text-center outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      disabled={sending}
                      onClick={(event) => {
                        if (event.detail === 0) openSendPanel(device);
                      }}
                      onDoubleClick={() => openSendPanel(device)}
                      title={device.name}
                      type="button"
                    >
                      <img
                        alt=""
                        className="h-14 w-20 object-contain"
                        draggable={false}
                        height={56}
                        src={computerIcon}
                        width={80}
                      />
                      <span
                        className="w-full truncate text-sm font-medium group-hover:text-link"
                        dir="auto"
                      >
                        {device.name}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        ) : (
          <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto p-6">
            <div className="flex max-w-sm flex-col items-center text-center">
              <div className="mb-4 grid size-11 place-items-center rounded-lg bg-muted text-muted-foreground">
                <StatusIcon
                  aria-hidden="true"
                  className={`size-5 stroke-[1.65] ${loading ? "motion-safe:animate-spin" : ""}`}
                />
              </div>
              <div role="status">
                <h2 className="text-base font-semibold">{statusTitle}</h2>
                {statusMessage && (
                  <p className="mt-1.5 text-sm leading-relaxed text-balance text-muted-foreground">
                    {statusMessage}
                  </p>
                )}
              </div>
              {desktop && discovery && !enabled && (
                <Link
                  className={buttonVariants({
                    className: "mt-4",
                    size: "sm",
                    variant: "outline",
                  })}
                  to="/settings/lan"
                >
                  前往设备互传设置
                </Link>
              )}
            </div>
          </div>
        )}
        {recipient && (
          <LanSendPanel
            key={recipient.id}
            recipient={recipient}
            onClose={closeSendPanel}
            onSendingChange={setSending}
          />
        )}
      </div>
    </main>
  );
}

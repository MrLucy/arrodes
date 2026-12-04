import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

export type LanDevice = {
  id: string;
  name: string;
  platform: "linux" | "macos" | "other" | "windows";
  simulated?: boolean;
};

type DiscoverySnapshot = {
  enabled: boolean;
  devices: LanDevice[];
  virtualDevice?: LanDevice | null;
};

export function useLanDiscovery() {
  const desktop = isTauri();
  const [discovery, setDiscovery] = useState<DiscoverySnapshot | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [updatingVirtualDevice, setUpdatingVirtualDevice] = useState(false);

  useEffect(() => {
    if (!desktop || updatingVirtualDevice) return;

    let active = true;
    let timer: number | undefined;

    async function refresh() {
      try {
        const updated = await invoke<DiscoverySnapshot>("get_lan_discovery");
        if (!active) return;
        setDiscovery(updated);
        setReadFailed(false);
      } catch {
        if (!active) return;
        setReadFailed(true);
      }
      timer = window.setTimeout(() => void refresh(), 1500);
    }

    void refresh();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [desktop, updatingVirtualDevice]);

  async function setVirtualDevice(enabled: boolean) {
    setUpdatingVirtualDevice(true);
    try {
      setDiscovery(
        await invoke<DiscoverySnapshot>("set_lan_virtual_device", { enabled }),
      );
      setReadFailed(false);
    } finally {
      setUpdatingVirtualDevice(false);
    }
  }

  return {
    desktop,
    discovery,
    readFailed,
    setVirtualDevice,
    updatingVirtualDevice,
  };
}

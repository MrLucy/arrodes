import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";

import { SettingsPage } from "../settings-page";
import { type DailyUsage, UsageChart } from "./usage-chart";

type UsageResult = { days: DailyUsage[] } | { error: true };

export function UsagePage() {
  const desktop = isTauri();
  const [result, setResult] = useState<UsageResult>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    let pending = false;
    async function refresh() {
      if (pending) return;
      pending = true;
      try {
        const days = await invoke<DailyUsage[]>("list_daily_model_usage");
        if (active) setResult({ days });
      } catch {
        if (active) setResult({ error: true });
      } finally {
        pending = false;
      }
    }
    void refresh();
    const interval = window.setInterval(() => void refresh(), 30_000);
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
    };
  }, [desktop, attempt]);

  return (
    <SettingsPage
      description="按本地日期汇总模型调用。Token 取自服务商返回的用量。"
      title="用量统计"
    >
      {!desktop ? (
        <p className="rounded-xl border bg-card px-3 py-2.5 text-sm text-muted-foreground">
          请在 Arrodes 桌面应用中查看用量统计。
        </p>
      ) : !result ? (
        <p
          className="rounded-xl border bg-card px-3 py-2.5 text-sm text-muted-foreground"
          role="status"
        >
          正在读取用量统计…
        </p>
      ) : "error" in result ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card px-3 py-2.5 text-sm">
          <p className="text-destructive" role="alert">
            无法读取用量统计。
          </p>
          <Button
            onClick={() => {
              setResult(undefined);
              setAttempt((value) => value + 1);
            }}
            size="sm"
            variant="outline"
          >
            重试
          </Button>
        </div>
      ) : (
        <UsageChart days={result.days} />
      )}
    </SettingsPage>
  );
}

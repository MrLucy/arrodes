import "./usage.css";

import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";

type DailyUsage = { day: string; tokens: number };
type UsageResult = { days: DailyUsage[] } | { error: true };

const rows = Array.from({ length: 16 }, (_, index) => 16 - index);
const dateTicks = [0, 7, 14, 21, 29];
const tokenFormat = new Intl.NumberFormat("zh-CN");
const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  month: "long",
  day: "numeric",
});
const fullDateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "long" });

function parseDay(day: string) {
  return new Date(`${day}T00:00:00`);
}

function UsageChart({ days }: { days: DailyUsage[] }) {
  const [selectedDay, setSelectedDay] = useState<string>();
  const [hoveredDay, setHoveredDay] = useState<string>();
  const first = days[0];
  const today = days[days.length - 1];
  const selected = days.find(({ day }) => day === selectedDay) ?? today;
  const active = days.find(({ day }) => day === hoveredDay) ?? selected;
  const total = days.reduce((sum, { tokens }) => sum + tokens, 0);
  const peak = Math.max(...days.map(({ tokens }) => tokens));

  return (
    <section
      aria-labelledby="daily-usage-heading"
      className="rounded-xl border bg-card px-3 pt-4 sm:px-5 sm:pt-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="text-sm font-medium" id="daily-usage-heading">
          近 30 天总用量
        </h2>
        <p className="text-xs tabular-nums text-muted-foreground">
          {dateFormat.format(parseDay(first.day))} –{" "}
          {dateFormat.format(parseDay(today.day))}
        </p>
      </div>
      <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
        <span className="text-3xl font-semibold tracking-tight tabular-nums">
          {tokenFormat.format(total)}
        </span>
        <span className="text-xs text-muted-foreground">Token</span>
      </p>

      <div className="mt-5">
        <div
          aria-label="每日 Token 用量"
          className="usage-dot-chart"
          onPointerLeave={() => setHoveredDay(undefined)}
          role="radiogroup"
        >
          {days.map(({ day, tokens }) => {
            const height =
              tokens > 0 ? Math.ceil((tokens / peak) * rows.length) : 0;
            return (
              <label
                className="usage-dot-column"
                data-active={active.day === day}
                key={day}
                onPointerEnter={(event) => {
                  if (event.pointerType === "mouse") setHoveredDay(day);
                }}
              >
                <input
                  aria-label={`${fullDateFormat.format(parseDay(day))}，${tokenFormat.format(tokens)} Token`}
                  checked={selected.day === day}
                  className="sr-only"
                  name="daily-token-usage"
                  onChange={() => {
                    setHoveredDay(undefined);
                    setSelectedDay(day);
                  }}
                  type="radio"
                />
                {rows.map((level) => (
                  <span
                    aria-hidden="true"
                    className="usage-dot"
                    data-filled={level <= height}
                    key={level}
                  />
                ))}
              </label>
            );
          })}
        </div>
        <div
          aria-hidden="true"
          className="usage-dot-axis mt-1.5 text-[0.6875rem] tabular-nums text-muted-foreground"
        >
          {dateTicks.map((index) => {
            const { day } = days[index];
            const date = parseDay(day);
            return (
              <span key={day} style={{ gridColumn: index + 1 }}>
                {date.getMonth() + 1}/{date.getDate()}
              </span>
            );
          })}
        </div>
      </div>

      <dl className="mt-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-t py-3 text-sm">
        <dt className="text-muted-foreground">
          {active.day === today.day ? "今天 · " : ""}
          <time dateTime={active.day}>
            {dateFormat.format(parseDay(active.day))}
          </time>
        </dt>
        <dd className="font-medium tabular-nums">
          {tokenFormat.format(active.tokens)}{" "}
          <span className="text-xs font-normal text-muted-foreground">
            Token
          </span>
        </dd>
      </dl>
    </section>
  );
}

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
        const days = await invoke<DailyUsage[]>("list_daily_token_usage");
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
    <div className="mx-auto max-w-3xl space-y-5">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">用量统计</h1>
        <p className="text-sm/5 text-muted-foreground">
          Arrodes 内发起的模型请求，按本地日期汇总。
        </p>
      </header>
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
        <div className="space-y-2">
          <UsageChart days={result.days} />
          {result.days.every(({ tokens }) => tokens === 0) && (
            <p className="text-xs/5 text-muted-foreground">
              暂无用量记录。模型服务返回的 Token 用量会自动计入。
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// Adapted from TUFFUI Agent Status (https://tuffui.com/components/agent-status), MIT.
import { ChevronRight, Grid3X3 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { cn } from "@/lib/utils";

export function AgentStatus({
  status,
  startedAt,
  endedAt,
  children,
}: {
  status: "working" | "done" | "stopped" | "error";
  startedAt: string;
  endedAt?: number;
  children: ReactNode;
}) {
  const start = Date.parse(startedAt);
  const [now, setNow] = useState(start);

  useEffect(() => {
    if (endedAt !== undefined) return;
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [endedAt]);

  const seconds = Math.max(0, Math.floor(((endedAt ?? now) - start) / 1000));
  const duration =
    seconds === 0
      ? "不到 1 秒"
      : seconds < 60
        ? `${seconds} 秒`
        : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
  const label = {
    working: "思考中",
    done: "思考用时",
    stopped: "思考已停止",
    error: "思考中断",
  }[status];

  return (
    <details className="group/thinking min-w-0">
      <summary className="flex w-fit max-w-full cursor-pointer list-none items-center gap-2 rounded-md px-1.5 py-1 text-[0.8125rem] text-muted-foreground hover:bg-muted/45 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <Grid3X3
          aria-hidden="true"
          className={cn(
            "size-3.5 shrink-0 text-primary",
            status === "working" && "motion-safe:animate-pulse",
          )}
        />
        <span className="font-medium text-foreground">{label}</span>
        <time dateTime={`PT${seconds}S`} className="shrink-0 tabular-nums">
          {status === "working" && seconds === 0 ? "0 秒" : duration}
        </time>
        <ChevronRight
          aria-hidden="true"
          className="size-3.5 shrink-0 transition-transform group-open/thinking:rotate-90 motion-reduce:transition-none"
        />
      </summary>
      <ol
        role="list"
        aria-label="思考时间线"
        className="relative ms-1.5 flex flex-col gap-2 pt-2 pb-1 before:absolute before:inset-y-4 before:start-[6px] before:w-px before:bg-border"
      >
        {children}
      </ol>
    </details>
  );
}

export function AgentStatusStep({
  icon,
  children,
}: {
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="relative grid grid-cols-[14px_minmax(0,1fr)] gap-x-2 text-[0.8125rem]">
      <span
        aria-hidden="true"
        className="grid size-3.5 place-items-center self-start bg-background text-muted-foreground [&>svg]:size-3.5"
      >
        {icon}
      </span>
      <div className="-mt-0.5 min-w-0">{children}</div>
    </li>
  );
}

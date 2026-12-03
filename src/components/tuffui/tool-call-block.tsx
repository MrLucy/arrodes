// Adapted from TUFFUI Tool Call Block (https://tuffui.com/components/tool-call-block), MIT.
import { type LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

export function ToolCallBlock({
  name,
  status,
  sources,
  sourceIcon: SourceIcon,
  error,
}: {
  name: string;
  status: "running" | "success" | "stopped" | "error";
  sources: { title: string }[];
  sourceIcon: LucideIcon;
  error?: string | null;
}) {
  const label = {
    running: "查询中",
    success: sources.length ? `${sources.length} 条结果` : "未找到匹配资料",
    stopped: "已中断",
    error: "查询失败",
  }[status];

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-medium text-foreground">{name}</span>
        <span
          className={cn(
            "text-xs tabular-nums",
            status === "error" ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {label}
        </span>
      </div>
      {status === "error" && error && (
        <p className="text-xs wrap-anywhere text-destructive">{error}</p>
      )}
      {sources.length > 0 && (
        <ul
          role="list"
          aria-label={`${name}的结果`}
          className="flex min-w-0 flex-wrap gap-1.5"
        >
          {sources.map(({ title }, index) => (
            <li
              key={index}
              className="inline-flex min-w-0 max-w-full items-start gap-1.5 rounded-md bg-surface px-2 py-0.5 text-xs leading-5 wrap-anywhere"
            >
              <SourceIcon
                aria-hidden="true"
                className="mt-1 size-3 shrink-0 text-muted-foreground"
              />
              <span className="min-w-0">{title}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

import { formatFileSize } from "@/lib/file-size";

export function TransferMeter({
  moved,
  total,
  label,
}: {
  moved: number;
  total: number;
  label: string;
}) {
  const percent =
    total > 0 ? Math.min(100, Math.floor((moved / total) * 100)) : undefined;

  return (
    <div className="space-y-1.5">
      <progress
        aria-label={label}
        className="block h-1.5 w-full overflow-hidden rounded-full border-0 bg-muted accent-primary [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-primary"
        max={100}
        value={percent}
      />
      <p className="flex justify-between gap-2 text-xs text-muted-foreground tabular-nums">
        <span>
          {formatFileSize(moved)} / {formatFileSize(total)}
        </span>
        {percent !== undefined && <span>{percent}%</span>}
      </p>
    </div>
  );
}

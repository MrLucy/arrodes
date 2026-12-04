import "./usage.css";

import { useState } from "react";

import {
  DivergingBars,
  type DivergingBarsLabels,
} from "@/components/ui/diverging-bars";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type UsageEntry = {
  scene: string;
  kind: string;
  model: string;
  tokens: number;
  requests: number;
  images?: number;
};

export type DailyUsage = {
  day: string;
  legacyTokens: number;
  entries: UsageEntry[];
};

const seriesByDimension = {
  kind: [
    { id: "chat", label: "对话" },
    { id: "imageGeneration", label: "文生图" },
    { id: "speechSynthesis", label: "语音合成" },
    { id: "speechRecognition", label: "语音识别" },
  ],
  scene: [
    { id: "workspace", label: "AI 助手" },
    { id: "whiteboard", label: "白板绘图" },
    { id: "notes", label: "文档" },
    { id: "gallery", label: "画廊分析" },
    { id: "podcast", label: "播客" },
    { id: "recordings", label: "录音转写" },
    { id: "connectionTest", label: "连接测试" },
  ],
};

const dimensions = [
  { value: "kind", label: "模型类型" },
  { value: "scene", label: "使用场景" },
] as const;
const metrics = [
  { value: "tokens", label: "Token" },
  { value: "requests", label: "调用次数" },
  { value: "images", label: "生成图片" },
] as const;
const allModelsOption = { value: null, label: "全部模型" };

type Dimension = (typeof dimensions)[number]["value"];
type Metric = (typeof metrics)[number]["value"];

const numberFormat = new Intl.NumberFormat("zh-CN");
const axisFormat = new Intl.NumberFormat("zh-CN", { notation: "compact" });
const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric",
  day: "numeric",
});

const chartStrings: DivergingBarsLabels = {
  series: "颜色图例",
  label: "日期",
  total: "合计",
  instructions: (title) => `${title}。使用左右方向键查看每日用量。`,
  summary: (series, _below, from, to, total) =>
    `${from} 至 ${to}，${series.join("、")}的用量合计 ${total}。`,
  columnTotal: (total) => `合计 ${total}`,
};

function UsageSwitch<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div aria-label={label} className="usage-switch" role="group">
      {options.map((option) => (
        <button
          aria-pressed={value === option.value}
          key={option.value}
          onClick={() => onChange(option.value)}
          type="button"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function UsageChart({ days }: { days: DailyUsage[] }) {
  const [dimension, setDimension] = useState<Dimension>("kind");
  const [selectedMetric, setSelectedMetric] = useState<Metric>();
  const [selectedModel, setSelectedModel] = useState<string | null>(null);

  const models = [
    ...new Set(days.flatMap((day) => day.entries.map(({ model }) => model))),
  ].sort();
  const model =
    selectedModel !== null && models.includes(selectedModel)
      ? selectedModel
      : null;
  const modelOptions = [
    allModelsOption,
    ...models.map((name) => ({ value: name, label: name })),
  ];
  const filtered = days.map((day) => ({
    ...day,
    entries: model
      ? day.entries.filter((entry) => entry.model === model)
      : day.entries,
    legacyTokens: model ? 0 : day.legacyTokens,
  }));

  let tokenTotal = 0;
  let requestTotal = 0;
  let imageTotal = 0;
  let hasImageCalls = false;
  for (const { entries, legacyTokens } of filtered) {
    tokenTotal += legacyTokens;
    for (const entry of entries) {
      tokenTotal += entry.tokens;
      requestTotal += entry.requests;
      imageTotal += entry.images ?? 0;
      if (entry.kind === "imageGeneration") hasImageCalls = true;
    }
  }

  let defaultMetric: Metric = "tokens";
  if (tokenTotal === 0) {
    if (imageTotal > 0) defaultMetric = "images";
    else if (requestTotal > 0) defaultMetric = "requests";
  }
  const metric = selectedMetric ?? defaultMetric;
  const isToken = metric === "tokens";
  const isImages = metric === "images";
  const total = {
    tokens: tokenTotal,
    requests: requestTotal,
    images: imageTotal,
  }[metric];
  const caption = {
    tokens: "Token 总计",
    requests: "次调用",
    images: "张生成图片",
  }[metric];
  const labels = days.map(({ day }) =>
    dateFormat.format(new Date(`${day}T00:00:00`)),
  );
  const groups =
    isImages && dimension === "kind"
      ? seriesByDimension.kind.filter(({ id }) => id === "imageGeneration")
      : seriesByDimension[dimension];
  const series = groups.map(({ id, label }) => ({
    id: `${metric}-${id}`,
    label,
    values: filtered.map(({ entries }) =>
      entries.reduce(
        (sum, entry) =>
          sum + (entry[dimension] === id ? (entry[metric] ?? 0) : 0),
        0,
      ),
    ),
  }));
  const legacyTokens = filtered.map((day) => day.legacyTokens);
  const chartSeries =
    isToken && legacyTokens.some((value) => value > 0)
      ? [
          ...series,
          {
            id: "legacy",
            label: "历史用量",
            values: legacyTokens,
            color: "var(--muted-foreground)",
          },
        ]
      : series;
  const emptyMessage = {
    tokens: requestTotal > 0 ? "暂无已报告的 Token" : "暂无用量记录",
    requests: "暂无用量记录",
    images: "暂无已记录的生成张数",
  }[metric];

  return (
    <div className="flex flex-col gap-2">
      <DivergingBars
        aside={
          <div className="flex flex-wrap items-center gap-2">
            <UsageSwitch
              label="统计指标"
              onChange={setSelectedMetric}
              options={metrics}
              value={metric}
            />
            <UsageSwitch
              label="分组维度"
              onChange={setDimension}
              options={dimensions}
              value={dimension}
            />
            {models.length > 0 && (
              <Select
                items={modelOptions}
                onValueChange={setSelectedModel}
                value={model}
              >
                <SelectTrigger
                  aria-label="筛选模型"
                  className="usage-model-select w-32 max-w-full"
                  size="sm"
                >
                  <SelectValue className="min-w-0">
                    <span className="truncate" title={model ?? undefined}>
                      {model ?? allModelsOption.label}
                    </span>
                  </SelectValue>
                </SelectTrigger>
                <SelectContent
                  align="start"
                  alignItemWithTrigger={false}
                  className="w-max min-w-(--anchor-width) max-w-(--available-width)"
                >
                  <SelectGroup>
                    {modelOptions.map(({ value, label }) => (
                      <SelectItem
                        className="[&>span:first-child]:min-w-0 [&>span:first-child]:shrink"
                        key={value === null ? "all-models" : `model:${value}`}
                        value={value}
                      >
                        <span className="truncate" title={label}>
                          {label}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )}
          </div>
        }
        className="max-w-none"
        emptyMessage={total === 0 ? emptyMessage : undefined}
        format={numberFormat.format}
        formatAxis={axisFormat.format}
        headline={{
          value: numberFormat.format(total),
          caption,
        }}
        labels={labels}
        series={chartSeries}
        strings={chartStrings}
        subtitle={`${labels[0]} – ${labels.at(-1)}`}
        title="近 30 天模型用量"
      />
      {isImages && hasImageCalls && (
        <p className="text-xs/5 text-muted-foreground">
          生成张数从本次更新起记录。
        </p>
      )}
    </div>
  );
}

import { Menu } from "@base-ui/react/menu";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { cn } from "cn";
import { format, parseISO } from "date-fns";
import { ArrowDownUp, CalendarIcon, Check, ListFilter } from "lucide-react";
import { useId, useState } from "react";
import { zhCN } from "react-day-picker/locale";

import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

import {
  defaultGalleryFilters,
  galleryFilterCount,
  type GalleryFilters,
  type GallerySort,
} from "./gallery-query";

const orientations = [
  ["any", "全部"],
  ["landscape", "横图"],
  ["portrait", "竖图"],
  ["square", "方图"],
] as const;

const sortOptions: Record<GallerySort, string> = {
  default: "默认排序",
  "capture-newest": "拍摄时间从新到旧",
  "capture-oldest": "拍摄时间从旧到新",
  "import-newest": "导入时间从新到旧",
  "import-oldest": "导入时间从旧到新",
};

const fieldClass =
  "h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none focus-visible:border-ring";
const popupClass =
  "max-h-(--available-height) rounded-lg border border-border bg-popover text-popover-foreground shadow-lg outline-none";

function GalleryDateField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: string;
  min?: string;
  max?: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const date = value ? parseISO(value) : undefined;
  const firstDay = min ? parseISO(min) : undefined;
  const lastDay = max ? parseISO(max) : undefined;

  function selectDate(selected?: Date) {
    onChange(selected ? format(selected, "yyyy-MM-dd") : "");
    setOpen(false);
  }

  return (
    <Field className="min-w-0 gap-1">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Popover onOpenChange={setOpen} open={open}>
        <PopoverTrigger
          aria-label={value ? `${label}，${value}` : label}
          id={id}
          render={
            <Button className="min-w-0 justify-start" variant="outline" />
          }
        >
          <CalendarIcon aria-hidden="true" data-icon="inline-start" />
          <span className="truncate">{value || "选择日期"}</span>
        </PopoverTrigger>
        <PopoverContent
          aria-label={label}
          className="max-h-(--available-height) w-auto gap-0 overflow-y-auto overscroll-contain p-0"
          initialFocus={false}
        >
          <Calendar
            autoFocus
            defaultMonth={date ?? firstDay ?? lastDay}
            disabled={[
              ...(firstDay ? [{ before: firstDay }] : []),
              ...(lastDay ? [{ after: lastDay }] : []),
            ]}
            endMonth={lastDay}
            labels={{
              labelDayButton: (day, { today, selected }) =>
                [
                  format(day, "PPPP", { locale: zhCN }),
                  today && "今天",
                  selected && "已选",
                ]
                  .filter(Boolean)
                  .join("，"),
              labelNext: () => "下个月",
              labelPrevious: () => "上个月",
            }}
            locale={zhCN}
            mode="single"
            onSelect={selectDate}
            selected={date}
            startMonth={firstDay}
          />
          {date && (
            <div className="flex justify-end px-2 pb-2">
              <Button onClick={() => selectDate()} size="xs" variant="ghost">
                清除日期
              </Button>
            </div>
          )}
        </PopoverContent>
      </Popover>
    </Field>
  );
}

export function GalleryFilterButton({
  className,
  filters,
  onChange,
  tags,
}: {
  className: string;
  filters: GalleryFilters;
  onChange: (filters: GalleryFilters) => void;
  tags: readonly (readonly [string, string])[];
}) {
  const orientationId = useId();
  const [tagQuery, setTagQuery] = useState("");
  const count = galleryFilterCount(filters);
  const options = new Map<string, string | undefined>(tags);
  for (const name of filters.tags) {
    if (!options.has(name)) options.set(name, undefined);
  }
  const visibleTags = [...options].filter(([name]) =>
    name.toLowerCase().includes(tagQuery.trim().toLowerCase()),
  );
  return (
    <PopoverPrimitive.Root
      onOpenChange={(open) => {
        if (!open) setTagQuery("");
      }}
    >
      <PopoverPrimitive.Trigger
        aria-label={count ? `筛选，已选 ${count} 项` : "筛选"}
        render={
          <Button
            className={cn(
              className,
              "relative @min-[40rem]/gallery:w-auto @min-[40rem]/gallery:gap-2 @min-[40rem]/gallery:px-2",
              count > 0 && "text-primary",
            )}
            size="icon-sm"
            title="筛选"
            variant="ghost"
          />
        }
      >
        <ListFilter aria-hidden="true" />
        <span className="hidden @min-[40rem]/gallery:inline">筛选</span>
        {count > 0 && (
          <>
            <span
              aria-hidden="true"
              className="absolute top-1 right-1 size-1 rounded-full bg-primary @min-[40rem]/gallery:hidden"
            />
            <span
              aria-hidden="true"
              className="hidden text-xs tabular-nums @min-[40rem]/gallery:inline"
            >
              {count}
            </span>
          </>
        )}
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner
          align="end"
          className="z-30"
          sideOffset={6}
        >
          <PopoverPrimitive.Popup
            className={`${popupClass} flex w-[min(20rem,var(--available-width))] flex-col overflow-hidden`}
          >
            <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-3 pb-2">
              <PopoverPrimitive.Title className="text-sm font-medium">
                筛选图片
              </PopoverPrimitive.Title>
              <Button
                disabled={!count}
                onClick={() => {
                  onChange(defaultGalleryFilters);
                  setTagQuery("");
                }}
                size="xs"
                variant="ghost"
              >
                清除筛选
              </Button>
            </div>

            <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain px-3 pt-1 pb-3">
              <fieldset className="min-w-0 space-y-1.5">
                <legend className="pb-1.5 text-xs font-medium">标签</legend>
                {options.size ? (
                  <>
                    <input
                      aria-label="查找标签"
                      className={fieldClass}
                      onChange={(event) => setTagQuery(event.target.value)}
                      placeholder="查找标签"
                      type="search"
                      value={tagQuery}
                    />
                    <div className="max-h-28 space-y-0.5 overflow-y-auto overscroll-contain">
                      {visibleTags.map(([name, color]) => {
                        const checked = filters.tags.includes(name);
                        return (
                          <label
                            className="flex min-h-7 cursor-pointer items-center gap-2 rounded-md px-1.5 text-xs hover:bg-muted"
                            key={name}
                          >
                            <input
                              checked={checked}
                              className="size-3.5 shrink-0 accent-foreground"
                              onChange={() =>
                                onChange({
                                  ...filters,
                                  tags: checked
                                    ? filters.tags.filter((tag) => tag !== name)
                                    : [...filters.tags, name],
                                })
                              }
                              type="checkbox"
                            />
                            <span
                              aria-hidden="true"
                              className="size-2 shrink-0 rounded-full bg-muted-foreground"
                              style={{ backgroundColor: color }}
                            />
                            <span className="min-w-0 wrap-anywhere">
                              {name}
                            </span>
                          </label>
                        );
                      })}
                      {!visibleTags.length && (
                        <p className="px-1.5 py-1 text-xs text-muted-foreground">
                          没有匹配的标签
                        </p>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    当前目录暂无标签
                  </p>
                )}
              </fieldset>

              <fieldset className="min-w-0">
                <legend className="pb-1.5 text-xs font-medium">图片方向</legend>
                <div className="grid grid-cols-4 gap-1 rounded-md bg-muted/55 p-0.5">
                  {orientations.map(([value, label]) => (
                    <label className="min-w-0 cursor-pointer" key={value}>
                      <input
                        checked={filters.orientation === value}
                        className="peer sr-only"
                        name={orientationId}
                        onChange={() =>
                          onChange({ ...filters, orientation: value })
                        }
                        type="radio"
                      />
                      <span className="block rounded-sm py-1.5 text-center text-xs text-muted-foreground peer-checked:bg-accent peer-checked:text-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-ring">
                        {label}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <FieldSet className="min-w-0">
                <FieldLegend variant="label">拍摄日期</FieldLegend>
                <FieldGroup className="grid grid-cols-2 gap-2">
                  <GalleryDateField
                    label="开始日期"
                    max={filters.to}
                    onChange={(from) => onChange({ ...filters, from })}
                    value={filters.from}
                  />
                  <GalleryDateField
                    label="结束日期"
                    min={filters.from}
                    onChange={(to) => onChange({ ...filters, to })}
                    value={filters.to}
                  />
                </FieldGroup>
              </FieldSet>
            </div>
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export function GallerySortButton({
  className,
  onChange,
  value,
}: {
  className: string;
  onChange: (value: GallerySort) => void;
  value: GallerySort;
}) {
  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={`排序，${sortOptions[value]}`}
        render={
          <Button
            className={cn(className, value !== "default" && "text-primary")}
            size="icon-sm"
            title={sortOptions[value]}
            variant="ghost"
          />
        }
      >
        <ArrowDownUp aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" className="z-30" sideOffset={6}>
          <Menu.Popup
            className={`${popupClass} min-w-40 overflow-y-auto overscroll-contain p-1`}
          >
            <Menu.RadioGroup onValueChange={onChange} value={value}>
              {(Object.keys(sortOptions) as GallerySort[]).map((option) => (
                <Menu.RadioItem
                  className="relative flex min-h-8 cursor-default items-center rounded-md pr-2 pl-7 text-xs outline-none data-highlighted:bg-accent"
                  closeOnClick
                  key={option}
                  value={option}
                >
                  <Menu.RadioItemIndicator className="absolute left-2 text-foreground">
                    <Check aria-hidden="true" className="size-3.5" />
                  </Menu.RadioItemIndicator>
                  {sortOptions[option]}
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

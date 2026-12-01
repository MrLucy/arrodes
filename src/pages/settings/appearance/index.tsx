import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { Check } from "lucide-react";
import { useState } from "react";

import { FieldDescription, FieldLegend, FieldSet } from "@/components/ui/field";
import { getTheme, setTheme, type Theme } from "@/lib/theme";

const themes = [
  { value: "light", label: "明亮" },
  { value: "dark", label: "黑暗" },
] as const;

export function AppearancePage() {
  const [theme, setSelectedTheme] = useState(getTheme);

  return (
    <>
      <h1 className="mb-5 text-2xl font-semibold">主题设置</h1>
      <FieldSet className="max-w-md min-w-0 border-t pt-5">
        <FieldLegend className="sr-only">主题模式</FieldLegend>
        <FieldDescription id="theme-description">
          选择应用的外观主题。
        </FieldDescription>
        <ToggleGroup
          aria-describedby="theme-description"
          aria-label="主题模式"
          className="grid grid-cols-2 gap-3 @md/settings:gap-5"
          value={[theme]}
          onValueChange={([nextTheme]) => {
            if (!nextTheme) return;
            setTheme(nextTheme);
            setSelectedTheme(nextTheme);
          }}
        >
          {themes.map(({ value, label }) => (
            <Toggle
              className="group/theme flex min-w-0 cursor-pointer flex-col gap-2.5 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
              key={value}
              value={value}
            >
              <span className="w-full rounded-xl border bg-card p-1 transition-colors group-hover/theme:border-ring group-data-pressed/theme:border-primary group-data-pressed/theme:ring-1 group-data-pressed/theme:ring-primary">
                <ThemePreview theme={value} />
              </span>
              <span className="flex items-center gap-2 text-sm font-medium">
                <span
                  aria-hidden="true"
                  className="grid size-4 place-items-center rounded-full border border-input bg-muted group-data-pressed/theme:border-primary group-data-pressed/theme:bg-primary group-data-pressed/theme:text-primary-foreground"
                >
                  <Check className="invisible size-3 group-data-pressed/theme:visible" />
                </span>
                {label}
              </span>
            </Toggle>
          ))}
        </ToggleGroup>
      </FieldSet>
    </>
  );
}

function ThemePreview({ theme }: { theme: Theme }) {
  return (
    <span
      aria-hidden="true"
      data-theme-preview={theme}
      className="grid aspect-3/2 grid-cols-[1fr_3fr] gap-1.5 rounded-lg border bg-background p-1.5"
    >
      <span className="flex flex-col justify-evenly rounded-sm border border-sidebar-border bg-sidebar px-[18%]">
        {Array.from({ length: 6 }, (_, index) => (
          <span
            key={index}
            className="h-[4%] rounded-full bg-sidebar-foreground/20 first:bg-sidebar-foreground/50"
          />
        ))}
      </span>
      <span className="grid grid-rows-[1fr_4fr] gap-1.5">
        <span className="grid grid-cols-3 gap-1">
          {Array.from({ length: 3 }, (_, index) => (
            <span
              key={index}
              className="grid place-items-center rounded-sm bg-muted first:bg-accent"
            >
              <span className="h-[14%] w-1/2 rounded-full bg-muted-foreground/40" />
            </span>
          ))}
        </span>
        <span className="flex flex-col justify-evenly rounded-sm border bg-card px-[10%]">
          {Array.from({ length: 5 }, (_, index) => (
            <span
              key={index}
              className="h-[4%] rounded-full bg-muted-foreground/25 first:w-3/5 first:bg-foreground/45 last:w-4/5"
            />
          ))}
        </span>
      </span>
    </span>
  );
}

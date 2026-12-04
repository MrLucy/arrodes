// Adapted from TUFFUI Prompt Suggestions (https://tuffui.com/components/prompt-suggestions), MIT.
import { ArrowUpRight, type LucideIcon } from "lucide-react";

import { IconTile } from "@/components/ui/surface";

export type PromptSuggestion = {
  id: string;
  title: string;
  hint: string;
  icon: LucideIcon;
  prompt: string;
};

export function PromptSuggestions({
  data,
  disabled,
  onSelect,
}: {
  data: PromptSuggestion[];
  disabled: boolean;
  onSelect: (prompt: string) => void;
}) {
  return (
    <ul
      aria-label="示例问题"
      role="list"
      className="grid w-full grid-cols-1 gap-2 @md:grid-cols-2 @3xl:grid-cols-3"
    >
      {data.map((suggestion) => (
        <li key={suggestion.id}>
          <button
            type="button"
            onClick={() => onSelect(suggestion.prompt)}
            disabled={disabled}
            className="group flex h-full w-full items-center gap-3 rounded-lg border border-border bg-card p-3 text-start transition-colors enabled:cursor-pointer enabled:hover:border-border-strong enabled:hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
          >
            <IconTile icon={suggestion.icon} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">
                {suggestion.title}
              </span>
              <span className="block text-xs leading-5 text-muted-foreground">
                {suggestion.hint}
              </span>
            </span>
            <ArrowUpRight
              aria-hidden="true"
              className="size-3.5 shrink-0 text-muted-foreground"
            />
          </button>
        </li>
      ))}
    </ul>
  );
}

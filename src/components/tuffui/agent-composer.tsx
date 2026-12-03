// Adapted from TUFFUI Agent Composer (https://tuffui.com/components/agent-composer), MIT.
import { ArrowUp, Square } from "lucide-react";
import { useId } from "react";

import { Button } from "@/components/ui/button";
import { Panel, Shell } from "@/components/ui/surface";

const workspaceMessageLimit = 12_000;

export function AgentComposer({
  value,
  placeholder,
  working,
  disabled,
  onValueChange,
  onSubmit,
  onStop,
  context,
}: {
  value: string;
  placeholder: string;
  working: boolean;
  disabled: boolean;
  onValueChange: (next: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  context: React.ReactNode;
}) {
  const fieldId = useId();
  const canSend = Boolean(value.trim()) && !disabled && !working;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (canSend) onSubmit();
      }}
    >
      <Shell className="rounded-2xl p-1 focus-within:ring-1 focus-within:ring-ring/45">
        <Panel className="rounded-xl">
          <label htmlFor={fieldId} className="sr-only">
            消息
          </label>
          <textarea
            id={fieldId}
            dir="auto"
            rows={1}
            value={value}
            maxLength={workspaceMessageLimit}
            placeholder={placeholder}
            disabled={disabled}
            onChange={(event) => onValueChange(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing &&
                event.keyCode !== 229
              ) {
                event.preventDefault();
                if (canSend) onSubmit();
              }
            }}
            className="block min-h-14 max-h-36 [field-sizing:content] w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-sm leading-6 outline-none placeholder:text-muted-foreground"
          />
          <div className="flex min-h-10 items-center justify-between gap-2 ps-3.5 pe-2 pb-2">
            <div className="min-w-0 text-xs text-muted-foreground">
              {context}
            </div>
            {working ? (
              <Button
                type="button"
                size="icon-sm"
                variant="secondary"
                aria-label="停止生成"
                title="停止生成"
                onClick={onStop}
              >
                <Square aria-hidden="true" />
              </Button>
            ) : (
              <Button
                type="submit"
                size="icon-sm"
                aria-label="发送消息"
                title="发送消息"
                disabled={!canSend}
              >
                <ArrowUp aria-hidden="true" />
              </Button>
            )}
          </div>
        </Panel>
      </Shell>
    </form>
  );
}

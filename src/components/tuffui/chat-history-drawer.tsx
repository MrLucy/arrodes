import { Drawer } from "@base-ui/react/drawer";
import { Check, History, MessageSquareText, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type ChatHistory = {
  conversations: { id: string; title: string; updatedAt: string }[];
  loading: boolean;
  error: string;
  openingId: string | null;
};

const formatDate = new Intl.DateTimeFormat("zh-CN", {
  month: "long",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function ChatHistoryDrawer({
  history,
  activeId,
  onRefresh,
  onSelect,
}: {
  history: ChatHistory;
  activeId: string;
  onRefresh: () => void;
  onSelect: (id: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Drawer.Root
      open={open}
      swipeDirection="right"
      onOpenChange={(next) => {
        setOpen(next);
        if (next) onRefresh();
      }}
    >
      <Drawer.Trigger
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label="历史对话"
            title="历史对话"
            className="px-2"
          />
        }
      >
        <History aria-hidden="true" data-icon="inline-start" />
        <span className="hidden @md:inline">历史对话</span>
      </Drawer.Trigger>
      <Drawer.Portal>
        <Drawer.Backdrop className="fixed inset-0 z-50 bg-black/35 transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0 motion-reduce:transition-none" />
        <Drawer.Viewport className="pointer-events-none fixed inset-0 z-50 flex justify-end">
          <Drawer.Popup className="pointer-events-auto flex h-full w-full max-w-88 flex-col border-s border-border bg-background text-foreground shadow-xl outline-none [translate:var(--drawer-swipe-movement-x,0px)] transition-[translate] duration-200 ease-out data-swiping:transition-none data-starting-style:translate-x-full data-ending-style:translate-x-full motion-reduce:transition-none">
            <Drawer.Content className="flex min-h-0 flex-1 flex-col">
              <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-4">
                <Drawer.Title className="text-base font-semibold">
                  历史对话
                </Drawer.Title>
                <Drawer.Close
                  render={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="关闭历史对话"
                      title="关闭历史对话"
                    />
                  }
                >
                  <X aria-hidden="true" />
                </Drawer.Close>
              </header>
              <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain px-3 py-3">
                {history.error && (
                  <div className="flex flex-col items-start gap-2 px-2 py-1">
                    <p
                      role="alert"
                      className="text-sm wrap-anywhere text-destructive"
                    >
                      {history.error}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={onRefresh}
                      disabled={history.loading}
                    >
                      重新加载
                    </Button>
                  </div>
                )}
                {history.loading && (
                  <p
                    role="status"
                    className="px-2 py-2 text-sm text-muted-foreground"
                  >
                    正在加载历史对话…
                  </p>
                )}
                {!history.loading &&
                  !history.error &&
                  history.conversations.length === 0 && (
                    <p className="px-2 py-2 text-sm text-muted-foreground">
                      暂无历史对话
                    </p>
                  )}
                <ul
                  role="list"
                  aria-label="历史对话列表"
                  className="flex flex-col gap-0.5"
                >
                  {history.conversations.map((conversation) => {
                    const selected = conversation.id === activeId;
                    return (
                      <li key={conversation.id}>
                        <button
                          type="button"
                          aria-current={selected || undefined}
                          disabled={history.openingId !== null}
                          title={conversation.title}
                          className={cn(
                            "flex w-full items-start gap-2.5 rounded-lg px-2 py-2.5 text-start hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring enabled:cursor-pointer disabled:opacity-70",
                            selected && "bg-muted/60",
                          )}
                          onClick={async () => {
                            if (await onSelect(conversation.id)) setOpen(false);
                          }}
                        >
                          <MessageSquareText
                            aria-hidden="true"
                            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                          />
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="truncate text-sm font-medium">
                              {conversation.title}
                            </span>
                            <time
                              dateTime={conversation.updatedAt}
                              className="text-xs text-muted-foreground"
                            >
                              {formatDate.format(
                                new Date(conversation.updatedAt),
                              )}
                            </time>
                          </span>
                          {selected && (
                            <Check
                              aria-hidden="true"
                              className="mt-0.5 size-4 shrink-0 text-primary"
                            />
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {history.openingId && (
                  <p
                    role="status"
                    className="px-2 py-2 text-sm text-muted-foreground"
                  >
                    正在打开对话…
                  </p>
                )}
              </div>
            </Drawer.Content>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

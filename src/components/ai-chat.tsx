// Adapted from TUFFUI AI Chat (https://tuffui.com/components/ai-chat), MIT. See tuffui/LICENSE.
import { SquarePen } from "lucide-react";
import { useState } from "react";

import { AgentComposer } from "@/components/tuffui/agent-composer";
import {
  type ChatHistory,
  ChatHistoryDrawer,
} from "@/components/tuffui/chat-history-drawer";
import {
  ChatThread,
  type ThreadMessage,
} from "@/components/tuffui/chat-thread";
import {
  type PromptSuggestion,
  PromptSuggestions,
} from "@/components/tuffui/prompt-suggestions";
import { Button } from "@/components/ui/button";

export function AIChat({
  data,
  context,
  history,
  headerAction,
  working,
  canSend,
  onSend,
  onStop,
  onNewChat,
  onOpenHistory,
  onSelectConversation,
}: {
  data: {
    activeId: string;
    title: string;
    messages: ThreadMessage[];
    starters: PromptSuggestion[];
  };
  context: React.ReactNode;
  history: ChatHistory;
  headerAction: React.ReactNode;
  working: boolean;
  canSend: boolean;
  onSend: (text: string) => boolean;
  onStop: () => void;
  onNewChat: () => void;
  onOpenHistory: () => void;
  onSelectConversation: (id: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState("");
  const { activeId, title, messages, starters } = data;
  const empty = messages.length === 0;

  function send(text: string) {
    if (canSend && !working && onSend(text.trim())) setDraft("");
  }

  return (
    <div className="@container flex h-full min-w-0 flex-col overflow-hidden rounded-lg bg-background text-foreground">
      <header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-border px-2 @md:gap-2 @md:px-4">
        <h1
          title={title}
          className="min-w-0 flex-1 truncate text-sm font-medium"
        >
          {title}
        </h1>
        {headerAction}
        <ChatHistoryDrawer
          history={history}
          activeId={activeId}
          onRefresh={onOpenHistory}
          onSelect={async (id) => {
            const opened = await onSelectConversation(id);
            if (opened && id !== activeId) setDraft("");
            return opened;
          }}
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="新对话"
          title="新对话"
          className="px-2"
          onClick={() => {
            setDraft("");
            onNewChat();
          }}
        >
          <SquarePen aria-hidden="true" data-icon="inline-start" />
          <span className="hidden @md:inline">新对话</span>
        </Button>
      </header>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1">
          {empty ? (
            <div className="h-full overflow-y-auto overscroll-contain">
              <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center gap-6 px-4 py-6 @md:px-6">
                <div className="flex flex-col gap-1.5">
                  <h2 className="text-2xl font-semibold tracking-tight">
                    想查些什么？
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    从笔记、录音转写和画廊里找答案。
                  </p>
                </div>
                <PromptSuggestions
                  data={starters}
                  disabled={!canSend}
                  onSelect={send}
                />
              </div>
            </div>
          ) : (
            <ChatThread key={activeId} messages={messages} />
          )}
        </div>

        <div className="mx-auto w-full max-w-3xl shrink-0 px-4 pb-4 @md:px-6">
          <AgentComposer
            value={draft}
            onValueChange={setDraft}
            working={working}
            disabled={!canSend}
            placeholder={empty ? "输入你的问题" : "继续追问"}
            context={context}
            onSubmit={() => send(draft)}
            onStop={onStop}
          />
        </div>
      </div>
    </div>
  );
}

// Adapted from TUFFUI User Message (https://tuffui.com/components/user-message), MIT.
import { ChatMarkdown } from "./chat-markdown";
import { MessageCopy } from "./message-copy";

export function UserMessage({ content }: { content: string }) {
  return (
    <div className="group/user-message flex min-w-0 max-w-full flex-col items-end gap-0.5">
      <div
        dir="auto"
        className="max-w-full rounded-lg rounded-ee-sm border border-border bg-card px-3.5 py-2 text-sm leading-relaxed"
      >
        <ChatMarkdown content={content} preserveLineBreaks />
      </div>
      <div className="opacity-0 transition-opacity group-focus-within/user-message:opacity-100 group-hover/user-message:opacity-100 [@media(hover:none)]:opacity-100">
        <MessageCopy text={content} label="复制提问" />
      </div>
    </div>
  );
}

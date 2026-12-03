// Adapted from TUFFUI Streaming Message (https://tuffui.com/components/streaming-message), MIT.
import { CircleAlert, Square } from "lucide-react";
import { memo } from "react";

import { ChatMarkdown } from "./chat-markdown";
import { MessageCopy } from "./message-copy";

export const StreamingMessage = memo(function StreamingMessage({
  content,
  status,
  error,
}: {
  content: string;
  status: "streaming" | "waiting" | "done" | "stopped" | "error";
  error?: string;
}) {
  return (
    <div className="group/streaming-message flex min-w-0 flex-col gap-2.5">
      {content && (
        <ChatMarkdown content={content} streaming={status === "streaming"} />
      )}
      {status === "error" && (
        <p
          role="alert"
          className="flex w-fit max-w-full items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{error || "回复中断，请重试。"}</span>
        </p>
      )}
      {status === "stopped" && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Square aria-hidden="true" className="size-3 shrink-0" />
          已停止生成
        </p>
      )}
      {content && status !== "streaming" && status !== "waiting" && (
        <div className="-ms-1 w-fit opacity-0 transition-opacity group-focus-within/streaming-message:opacity-100 group-hover/streaming-message:opacity-100 [@media(hover:none)]:opacity-100">
          <MessageCopy text={content} label="复制回复" />
        </div>
      )}
    </div>
  );
});

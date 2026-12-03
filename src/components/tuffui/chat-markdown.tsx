import { memo } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { cn } from "@/lib/utils";

const markdownComponents: Components = {
  table: ({ children }) => (
    <div
      role="region"
      aria-label="表格"
      tabIndex={0}
      className="min-w-0 max-w-full overflow-x-auto overscroll-x-contain rounded-lg border border-border focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
    >
      <table className="w-full border-collapse text-sm [&_td]:min-w-28 [&_td]:border-t [&_td]:border-border [&_td]:px-3 [&_td]:py-2 [&_td]:align-top [&_th]:min-w-28 [&_th]:bg-muted/60 [&_th]:px-3 [&_th]:py-2 [&_th]:text-start [&_th]:font-semibold">
        {children}
      </table>
    </div>
  ),
  th: ({ children, style }) => (
    <th scope="col" style={style}>
      {children}
    </th>
  ),
};

export const ChatMarkdown = memo(function ChatMarkdown({
  content,
  streaming = false,
  preserveLineBreaks = false,
}: {
  content: string;
  streaming?: boolean;
  preserveLineBreaks?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-2.5 wrap-anywhere",
        "[&_blockquote]:border-s-2 [&_blockquote]:border-border [&_blockquote]:ps-3",
        "[&_h1]:text-xl [&_h1]:font-semibold [&_h2]:text-lg [&_h2]:font-semibold [&_:is(h3,h4,h5,h6)]:font-semibold",
        "[&_ol]:list-decimal [&_ol]:ps-5 [&_ul]:list-disc [&_ul]:ps-5",
        "[&_pre]:overflow-auto [&_pre]:rounded-md [&_pre]:bg-surface [&_pre]:p-2",
        "[&_:not(pre)>code]:rounded [&_:not(pre)>code]:bg-muted [&_:not(pre)>code]:px-1",
        preserveLineBreaks && "[&_p]:whitespace-pre-wrap",
        streaming &&
          "[&>p:nth-last-child(2)]:after:ms-0.5 [&>p:nth-last-child(2)]:after:inline-block [&>p:nth-last-child(2)]:after:h-[0.9em] [&>p:nth-last-child(2)]:after:w-0.5 [&>p:nth-last-child(2)]:after:rounded-full [&>p:nth-last-child(2)]:after:bg-primary [&>p:nth-last-child(2)]:after:align-text-bottom [&>p:nth-last-child(2)]:after:content-[''] motion-safe:[&>p:nth-last-child(2)]:after:animate-pulse",
      )}
    >
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={markdownComponents}
        skipHtml
        disallowedElements={["img", "a"]}
        unwrapDisallowed
      >
        {content}
      </Markdown>
      {streaming && (
        <span
          aria-hidden="true"
          className="h-3 w-0.5 rounded-full bg-primary motion-safe:animate-pulse [p+&]:hidden"
        />
      )}
    </div>
  );
});

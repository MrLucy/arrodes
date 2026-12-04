// Adapted from TUFFUI Chat Thread (https://tuffui.com/components/chat-thread), MIT.
import { ArrowDown, Sparkles, UserRound } from "lucide-react";
import {
  AnimatePresence,
  motion,
  MotionConfig,
  useReducedMotion,
} from "motion/react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";

import { enter, exit } from "@/lib/motion-tokens";
import { cn } from "@/lib/utils";

import { UserMessage } from "./user-message";

export type ThreadMessage = {
  id: string;
  at: string;
} & (
  | { role: "user"; content: string }
  | {
      role: "assistant";
      content: React.ReactNode;
      author?: string;
      streaming?: boolean;
    }
);

/** Turns from the same side within this window share one header. */
const GROUP_MS = 5 * 60_000;
/** How close to the bottom still counts as "following" the conversation. */
const STICK_PX = 48;

const time = (iso: string, locale: string) =>
  new Date(iso).toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
  });

function dayLabel(iso: string, locale: string) {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "今天";
  if (date.toDateString() === yesterday.toDateString()) return "昨天";
  return date.toLocaleDateString(locale, { month: "long", day: "numeric" });
}

export function ChatThread({ messages }: { messages: ThreadMessage[] }) {
  const locale = "zh-CN";
  const dayKey = (iso: string) => new Date(iso).toDateString();
  const reduce = useReducedMotion();
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [away, setAway] = useState(false);
  // Message count when the reader scrolled away; anything after is "new".
  const [seen, setSeen] = useState(messages.length);
  const fresh = away ? Math.max(messages.length - seen, 0) : 0;
  const streaming = messages.some(
    (message) => message.role === "assistant" && message.streaming,
  );

  const toBottom = (smooth: boolean) => {
    const el = scroller.current;
    if (el)
      el.scrollTo({
        top: el.scrollHeight,
        behavior: smooth && !reduce ? "smooth" : "auto",
      });
  };

  // Stick to the bottom while following, including as a streamed answer grows.
  useLayoutEffect(() => {
    if (following.current) toBottom(false);
  });
  useEffect(() => {
    const node = content.current;
    if (!node) return;
    const observer = new ResizeObserver(
      () => following.current && toBottom(false),
    );
    observer.observe(node);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const atBottom =
      el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX;
    following.current = atBottom;
    if (atBottom !== !away) {
      setAway(!atBottom);
      if (!atBottom) setSeen(messages.length);
    }
  };

  const avatar = (user: boolean) => (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-full",
        user
          ? "bg-surface-raised text-muted-foreground"
          : "border border-border bg-card text-secondary-ink",
      )}
    >
      {user ? (
        <UserRound className="size-3.5" />
      ) : (
        <Sparkles className="size-3.5" />
      )}
    </span>
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative h-full w-full">
        <div
          ref={scroller}
          onScroll={onScroll}
          role="log"
          aria-label="对话消息"
          aria-busy={streaming || undefined}
          tabIndex={0}
          className="h-full overflow-x-hidden overflow-y-auto overscroll-contain focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          <div
            ref={content}
            className="mx-auto flex w-full max-w-3xl flex-col gap-1.5 px-4 py-5 @md:px-6"
          >
            <AnimatePresence initial={false}>
              {messages.map((message, i) => {
                const prev = messages[i - 1];
                const newDay = !prev || dayKey(prev.at) !== dayKey(message.at);
                const grouped =
                  !newDay &&
                  prev?.role === message.role &&
                  new Date(message.at).getTime() - new Date(prev.at).getTime() <
                    GROUP_MS;
                const user = message.role === "user";
                const name = user ? "你" : (message.author ?? "AI 助手");

                return (
                  <Fragment key={message.id}>
                    {newDay && <Divider label={dayLabel(message.at, locale)} />}
                    <motion.article
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0, transition: enter }}
                      exit={{ opacity: 0, transition: exit }}
                      aria-label={`${name}, ${time(message.at, locale)}`}
                      // Times are formatted in the viewer's time zone, which can differ from the server's.
                      suppressHydrationWarning
                      className={cn(
                        "group flex gap-2.5",
                        user && "flex-row-reverse",
                        !grouped && i > 0 && "mt-4",
                      )}
                    >
                      {grouped ? (
                        <span aria-hidden="true" className="w-7 shrink-0" />
                      ) : (
                        avatar(user)
                      )}
                      <div
                        className={cn(
                          "flex min-w-0 flex-col gap-1",
                          // Assistant turns stretch so rich content (cards, carousels) gets the
                          // full column instead of the width of the text beside it.
                          user ? "items-end" : "items-stretch",
                          user ? "max-w-[80%]" : "max-w-[92%] flex-1",
                        )}
                      >
                        {!grouped && (
                          <p
                            className={cn(
                              "flex items-baseline gap-2 text-[0.8125rem]",
                              user && "flex-row-reverse",
                            )}
                          >
                            <span className="font-medium">{name}</span>
                            <time
                              dateTime={message.at}
                              suppressHydrationWarning
                              className="text-xs text-muted-foreground tabular-nums opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
                            >
                              {time(message.at, locale)}
                            </time>
                          </p>
                        )}
                        {message.role === "user" ? (
                          <UserMessage content={message.content} />
                        ) : (
                          <div className="min-w-0 text-sm leading-relaxed wrap-anywhere">
                            {message.content}
                          </div>
                        )}
                      </div>
                    </motion.article>
                  </Fragment>
                );
              })}
            </AnimatePresence>
          </div>
        </div>

        <AnimatePresence>
          {away && (
            <motion.button
              type="button"
              onClick={() => {
                following.current = true;
                setAway(false);
                toBottom(true);
              }}
              initial={{ opacity: 0, y: 8, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1, transition: enter }}
              exit={{ opacity: 0, y: 4, transition: exit }}
              className="absolute bottom-3 left-1/2 flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full bg-surface-raised px-3.5 text-[0.8125rem] font-medium transition-[background-color,scale] duration-150 ease-out hover:bg-[color-mix(in_oklab,var(--surface-raised),var(--foreground)_7%)] active:scale-[0.97]"
            >
              <ArrowDown className="size-3.5" aria-hidden="true" />
              跳到最新消息
              {fresh > 0 && (
                <span className="text-muted-foreground tabular-nums">
                  · {fresh} 条新消息
                </span>
              )}
            </motion.button>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}

function Divider({ label }: { label: string }) {
  return (
    <div
      role="separator"
      aria-label={label}
      className="my-3 flex justify-center"
    >
      <span className="rounded-full bg-foreground/5 px-2.5 py-0.5 text-xs text-muted-foreground">
        {label}
      </span>
    </div>
  );
}

import { ChevronDown, Grip } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export function NoteAiReasoning({
  text,
  startedAt,
  endedAt,
}: {
  text: string;
  startedAt: number;
  endedAt: number | null;
}) {
  const [liveElapsed, setLiveElapsed] = useState(0);
  const timeline = useRef<HTMLOListElement>(null);
  const follow = useRef(true);
  const working = endedAt === null;
  const seconds = working
    ? liveElapsed
    : Math.max(0, Math.floor((endedAt - startedAt) / 1000));

  useEffect(() => {
    if (!working) return;
    const timer = window.setInterval(() => {
      setLiveElapsed(
        Math.max(0, Math.floor((performance.now() - startedAt) / 1000)),
      );
    }, 250);
    return () => window.clearInterval(timer);
  }, [startedAt, working]);

  useEffect(() => {
    if (working && follow.current && timeline.current) {
      timeline.current.scrollTop = timeline.current.scrollHeight;
    }
  }, [text, working]);

  const steps = text
    .trim()
    .split(/\n\s*\n|\n(?=\s*(?:[-*•]\s|\d+[.)]\s))/)
    .map((part) => part.trim().replace(/^(?:[-*•]|\d+[.)])\s+/, ""))
    .filter(Boolean);

  return (
    <details className="notes-ai-reasoning" open={working}>
      <summary className="notes-ai-reasoning-summary">
        <Grip
          aria-hidden="true"
          className="notes-ai-reasoning-icon"
          size={17}
        />
        <span>{working ? "正在思考" : "思考过程"}</span>
        <span className="notes-ai-reasoning-time">
          {seconds > 0 ? `${seconds} 秒` : working ? "" : "不足 1 秒"}
        </span>
        <ChevronDown
          aria-hidden="true"
          className="notes-ai-reasoning-chevron"
          size={15}
        />
      </summary>
      <ol
        aria-label="模型返回的思考内容"
        className="notes-ai-reasoning-steps"
        onScroll={(event) => {
          const { scrollHeight, clientHeight, scrollTop } = event.currentTarget;
          follow.current = scrollHeight - clientHeight - scrollTop < 24;
        }}
        ref={timeline}
      >
        {steps.map((step, index) => (
          <li className="notes-ai-reasoning-step" key={index}>
            {step}
          </li>
        ))}
      </ol>
    </details>
  );
}

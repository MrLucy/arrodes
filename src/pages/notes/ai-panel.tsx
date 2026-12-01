import { ArrowUp, Sparkles } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";

const suggestions = ["总结这篇笔记", "提取待办事项", "润色当前段落"];

export function NoteAiPanel() {
  const [draft, setDraft] = useState("");

  return (
    <div className="notes-panel-body notes-ai">
      <div className="notes-ai-intro">
        <p>基于当前笔记提问，或让 AI 帮你总结、续写与整理结构。</p>
      </div>

      <div aria-hidden="true" className="notes-ai-thread">
        <div className="notes-ai-bubble" data-role="assistant">
          <span className="notes-placeholder-block h-2.5 w-11/12" />
          <span className="notes-placeholder-block h-2.5 w-8/12" />
        </div>
        <div className="notes-ai-bubble" data-role="user">
          <span className="notes-placeholder-block h-2.5 w-9/12" />
        </div>
        <div className="notes-ai-bubble" data-role="assistant">
          <span className="notes-placeholder-block h-2.5 w-full" />
          <span className="notes-placeholder-block h-2.5 w-10/12" />
          <span className="notes-placeholder-block h-2.5 w-6/12" />
        </div>
      </div>

      <ul aria-label="快捷提问" className="notes-ai-suggestions" role="list">
        {suggestions.map((item) => (
          <li key={item}>
            <button
              className="notes-ai-chip"
              onClick={() => setDraft(item)}
              type="button"
            >
              <Sparkles aria-hidden="true" className="size-3 stroke-[1.5]" />
              {item}
            </button>
          </li>
        ))}
      </ul>

      <div className="notes-ai-composer">
        <input
          aria-label="向 AI 提问"
          className="notes-ai-input"
          onChange={(event) => setDraft(event.target.value)}
          placeholder="向 AI 提问…"
          type="text"
          value={draft}
        />
        <Button
          aria-label="发送"
          className="notes-ai-send"
          disabled={!draft.trim()}
          size="icon-xs"
          title="发送"
          variant="default"
        >
          <ArrowUp aria-hidden="true" className="size-4" />
        </Button>
      </div>
    </div>
  );
}

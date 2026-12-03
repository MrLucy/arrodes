import {
  Circle,
  CircleAlert,
  CircleCheck,
  LoaderCircle,
  Search,
  Square,
} from "lucide-react";
import { memo } from "react";

import { AgentStatus, AgentStatusStep } from "@/components/tuffui/agent-status";
import { StreamingMessage } from "@/components/tuffui/streaming-message";
import { ToolCallBlock } from "@/components/tuffui/tool-call-block";

import { agentStatusLabel, describeTool } from "./agent-status-label";
import type { WorkspaceTurn } from "./use-workspace-chat";

const finalSteps = {
  done: { label: "思考完成", icon: CircleCheck },
  stopped: { label: "思考已停止", icon: Square },
  error: { label: "思考中断", icon: CircleAlert },
};

export const AssistantReply = memo(function AssistantReply({
  turn,
}: {
  turn: WorkspaceTurn;
}) {
  const thinkingStatus =
    turn.phase === "answering" || turn.status === "complete"
      ? "done"
      : turn.status;
  const replyStatus =
    turn.status === "working"
      ? turn.phase === "answering"
        ? "streaming"
        : "waiting"
      : turn.status === "complete"
        ? "done"
        : turn.status;
  const final =
    thinkingStatus === "working" ? null : finalSteps[thinkingStatus];

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <AgentStatus
        status={thinkingStatus}
        startedAt={turn.at}
        endedAt={turn.thinkingEndedAt}
      >
        {turn.activities.map((activity, index) => {
          if (activity.type === "reasoning") {
            return (
              activity.text.trim() && (
                <AgentStatusStep
                  key={`reasoning-${index}`}
                  icon={<Circle className="fill-current [&&]:size-1.5" />}
                >
                  <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground">
                    {activity.text}
                  </p>
                </AgentStatusStep>
              )
            );
          }
          const status = activity.pending
            ? thinkingStatus === "working"
              ? "running"
              : "stopped"
            : activity.error
              ? "error"
              : "success";
          const { label, icon } = describeTool(activity.name);
          return (
            <AgentStatusStep
              key={activity.id}
              icon={
                status === "running" ? (
                  <LoaderCircle className="text-primary motion-safe:animate-spin" />
                ) : (
                  <Search />
                )
              }
            >
              <ToolCallBlock
                name={label}
                status={status}
                sourceIcon={icon}
                sources={activity.sources}
                error={activity.error}
              />
            </AgentStatusStep>
          );
        })}
        {final ? (
          <AgentStatusStep
            icon={
              <final.icon
                className={
                  thinkingStatus === "done" ? "text-primary" : undefined
                }
              />
            }
          >
            <span className="font-medium text-foreground">{final.label}</span>
          </AgentStatusStep>
        ) : (
          turn.phase === "waiting" &&
          !turn.activities.some(
            (activity) => activity.type === "tool" && activity.pending,
          ) && (
            <AgentStatusStep
              icon={
                <Circle className="fill-current text-primary [&&]:size-1.5" />
              }
            >
              <span className="text-muted-foreground">
                {agentStatusLabel(turn)}
              </span>
            </AgentStatusStep>
          )
        )}
      </AgentStatus>
      <StreamingMessage
        content={turn.answer}
        status={replyStatus}
        error={turn.error}
      />
    </div>
  );
});

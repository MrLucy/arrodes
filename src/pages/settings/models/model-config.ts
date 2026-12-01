import anthropicIcon from "@/assets/images/model/anthropic.png";
import openaiIcon from "@/assets/images/model/openai.png";

export const modelInputClassName =
  "h-8 w-full min-w-0 rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground outline-none placeholder:font-sans placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/35 disabled:opacity-50";

export const protocols = {
  openai: {
    label: "OpenAI 兼容",
    endpoint: "/chat/completions",
    baseUrl: "https://api.openai.com/v1",
    icon: openaiIcon,
  },
  anthropic: {
    label: "Anthropic",
    endpoint: "/messages",
    baseUrl: "https://api.anthropic.com/v1",
    icon: anthropicIcon,
  },
  bailianImage: {
    label: "阿里云百炼 · 文生图",
    endpoint: "/images/generations",
    baseUrl:
      "https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
    icon: null,
  },
} as const;

export type ModelOption = keyof typeof protocols;

export const bailianImageModel = "qwen-image-3.0";

export type ModelSummary = {
  id: number;
  protocol: "openai" | "anthropic";
  kind: "chat" | "imageGeneration";
  baseUrl: string;
  modelName: string;
  hasApiKey: boolean;
};

export function modelOption(model: ModelSummary): ModelOption {
  return model.kind === "imageGeneration" ? "bailianImage" : model.protocol;
}

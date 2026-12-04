import anthropicIcon from "@/assets/images/model/anthropic.png";
import openaiIcon from "@/assets/images/model/openai.png";

export const modelInputClassName =
  "form-control min-h-10 w-full font-mono text-sm placeholder:font-sans pointer-coarse:min-h-11";

export const protocols = {
  openai: {
    label: "OpenAI 兼容",
    kind: "chat",
    protocol: "openai",
    endpoint: "/chat/completions",
    baseUrl: "https://api.openai.com/v1",
    icon: openaiIcon,
  },
  anthropic: {
    label: "Anthropic",
    kind: "chat",
    protocol: "anthropic",
    endpoint: "/messages",
    baseUrl: "https://api.anthropic.com/v1",
    icon: anthropicIcon,
  },
  bailianImage: {
    label: "阿里云百炼 · 文生图",
    kind: "imageGeneration",
    protocol: "openai",
    endpoint: "/images/generations",
    baseUrl:
      "https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
    icon: null,
  },
  dashscope: {
    label: "阿里云百炼 · 语音合成",
    kind: "speechSynthesis",
    protocol: "dashscope",
    endpoint: "/api/v1/services/audio/tts/SpeechSynthesizer",
    baseUrl: "https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/api/v1",
    icon: null,
  },
} as const;

export type ModelOption = keyof typeof protocols;

export const bailianImageModel = "qwen-image-3.0";
export const bailianSpeechModel = "qwen-audio-3.1-tts-flash";

export type ModelSummary = {
  id: number;
  protocol: (typeof protocols)[ModelOption]["protocol"];
  kind: (typeof protocols)[ModelOption]["kind"];
  baseUrl: string;
  modelName: string;
  hasApiKey: boolean;
};

export function modelOption(model: ModelSummary): ModelOption {
  return model.kind === "imageGeneration" ? "bailianImage" : model.protocol;
}

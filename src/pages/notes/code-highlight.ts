import dockerfile from "highlight.js/lib/languages/dockerfile";
import nginx from "highlight.js/lib/languages/nginx";
import powershell from "highlight.js/lib/languages/powershell";
import { common, createLowlight, type LanguageFn } from "lowlight";

/**
 * 笔记代码块支持的语言表：highlight.js 常用语言集，
 * 外加常用集里没有、但笔记里会出现的几种。
 * 编辑器（CodeBlockLowlight）与只读渲染（rehype-highlight）共用这一份。
 */
export const noteLanguages: Record<string, LanguageFn> = {
  ...common,
  dockerfile,
  nginx,
  powershell,
};

export const noteLowlight = createLowlight(noteLanguages);

/**
 * 编辑器用的高亮器：未标注语言的代码块保持原样，
 * 避免把笔记里的普通文本、示意图误猜成某种语言而染色。
 */
export const noteEditorHighlighter: typeof noteLowlight = {
  ...noteLowlight,
  highlightAuto(value: string) {
    return {
      type: "root",
      children: [{ type: "text", value }],
    } as ReturnType<typeof noteLowlight.highlightAuto>;
  },
};

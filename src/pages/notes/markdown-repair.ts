import { Extension, type JSONContent } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";

const LIST_ITEM = /^([ \t]*)([-+*]|\d{1,9}[.)])([ \t]+)(.*)$/;
const FENCE = /^([ \t]*)(`{3,}|~{3,})(.*)$/;

type Frame = {
  /** 源文件里这一层列表项的标记缩进。 */
  markerIndent: number;
  /** 源文件里这一层内容的缩进（即第一行子内容的缩进）。 */
  childIndent: number;
  /** 这一层内容累计要平移的列数。 */
  shift: number;
};

function leadingSpaces(line: string) {
  return line.match(/^[ \t]*/)?.[0].length ?? 0;
}

function shiftLine(line: string, shift: number) {
  if (shift === 0) return line;
  if (shift > 0) return `${" ".repeat(shift)}${line}`;

  let index = 0;
  const limit = Math.min(-shift, line.length);
  while (index < limit && (line[index] === " " || line[index] === "\t")) {
    index += 1;
  }
  return line.slice(index);
}

/**
 * 把 CommonMark 的列表缩进（内容对齐到标记宽度，例如 `1. ` 对应 3 个空格）
 * 转换成本项目里 TipTap 解析器实际认的缩进（内容缩进 = 标记行缩进 + 2）。
 *
 * TipTap 的列表解析器反缩进时固定减 2，序列化时却按标记宽度缩进，两者不一致，
 * 有序列表里的代码块和段落每读写一次就往右偏一格，最后围栏都变成正文。
 * 这里只在解析前统一成解析器的口径；保存时仍按 CommonMark 写回，其它 Markdown 阅读器才正常。
 *
 * 平移量按内容自身的缩进推导，重复执行结果不变（幂等）。
 */
export function normalizeListIndentationForEditor(markdown: string): string {
  const lines = markdown.split("\n");
  const output: string[] = [];
  const stack: Frame[] = [];

  let fence: { shift: number; marker: string } | null = null;

  const currentShift = () =>
    stack.length > 0 ? stack[stack.length - 1].shift : 0;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];

    if (fence) {
      output.push(shiftLine(line, fence.shift));
      if (line.trimStart().startsWith(fence.marker)) fence = null;
      continue;
    }

    const item = line.match(LIST_ITEM);

    if (item) {
      const markerIndent = leadingSpaces(line);

      while (
        stack.length > 0 &&
        markerIndent <= stack[stack.length - 1].markerIndent
      ) {
        stack.pop();
      }

      const parentShift = currentShift();
      const newIndent = Math.max(0, markerIndent + parentShift);

      // 该列表项第一行子内容的缩进，决定这一层现在实际缩进了多少。
      let childIndent: number | null = null;
      for (let next = index + 1; next < lines.length; next += 1) {
        if (lines[next].trim() === "") continue;
        const indent = leadingSpaces(lines[next]);
        if (indent > markerIndent) childIndent = indent;
        break;
      }

      stack.push({
        markerIndent,
        childIndent: childIndent ?? markerIndent + 1,
        shift:
          parentShift +
          (childIndent === null ? 0 : newIndent + 2 - childIndent),
      });

      output.push(`${" ".repeat(newIndent)}${line.trimStart()}`);
      continue;
    }

    if (line.trim() === "") {
      output.push("");
      continue;
    }

    const indent = leadingSpaces(line);

    while (stack.length > 0 && indent < stack[stack.length - 1].childIndent) {
      stack.pop();
    }

    const shift = currentShift();
    const shifted = shiftLine(line, shift);
    output.push(shifted);

    const fenceMatch = shifted.match(FENCE);
    if (fenceMatch) fence = { shift, marker: fenceMatch[2] };
  }

  return output.join("\n");
}

const FENCE_OPEN = /^(`{3,}|~{3,})\s*([^\s`]*)\s*$/;
const FENCE_CLOSE = /^(`{3,}|~{3,})$/;

function dedent(text: string) {
  const lines = text.split("\n");
  const indents = lines
    .filter((line) => line.trim() !== "")
    .map((line) => leadingSpaces(line));
  if (indents.length === 0) return text;

  const common = Math.min(...indents);
  if (common === 0) return text;

  return lines.map((line) => line.slice(common)).join("\n");
}

/** 段落文本；含图片等行内节点时返回 undefined，避免误判。 */
function paragraphText(node: JSONContent): string | undefined {
  if (node.type !== "paragraph") return undefined;
  if (!node.content) return "";
  if (!node.content.every((child) => child.type === "text")) return undefined;
  return node.content.map((child) => child.text ?? "").join("");
}

/** 围栏段落里可能残留缩进（旧数据每读写一次就往右偏一格），匹配前先去掉首尾空白。 */
function fenceText(node: JSONContent): string | undefined {
  return paragraphText(node)?.trim();
}

/**
 * 修复被写坏成正文的代码块：连续的「```lang … ```」段落合并回 codeBlock。
 *
 * 旧序列化会把围栏写在列表标记同一行，重新打开时整段就变成普通段落，
 * 反斜杠转义还会把反引号固定成文本，只能在这里还原。
 *
 * 顺带保证列表项以段落开头 —— 这是 TipTap 列表序列化的前提。
 */
export function repairMarkdownDocument(doc: JSONContent): {
  doc: JSONContent;
  changed: boolean;
} {
  const repairNode = (node: JSONContent): JSONContent => {
    if (!node.content) return node;

    const blocks: JSONContent[] = [];
    let modified = false;

    for (let index = 0; index < node.content.length; index += 1) {
      const original = node.content[index];
      const block = repairNode(original);
      if (block !== original) modified = true;

      const text = fenceText(block);
      const opening = text ? text.match(FENCE_OPEN)?.[1] : undefined;

      if (!text || !opening) {
        blocks.push(block);
        continue;
      }

      // 找同长度的闭合围栏，中间的内容段落就是原本的代码。
      const body: string[] = [];
      let closing = -1;
      for (let next = index + 1; next < node.content.length; next += 1) {
        const candidate = fenceText(node.content[next]);
        if (candidate === undefined) break;
        if (candidate.match(FENCE_CLOSE)?.[1].startsWith(opening)) {
          closing = next;
          break;
        }
        body.push(candidate);
      }

      if (closing === -1) {
        blocks.push(block);
        continue;
      }

      const language = text.slice(opening.length).trim();
      const code = dedent(body.join("\n"));

      blocks.push({
        type: "codeBlock",
        attrs: { language: language || null },
        content: code ? [{ type: "text", text: code }] : [],
      });
      index = closing;
      modified = true;
    }

    if (node.type === "listItem" && blocks[0]?.type !== "paragraph") {
      blocks.unshift({ type: "paragraph" });
      modified = true;
    }

    return modified ? { ...node, content: blocks } : node;
  };

  const repaired = repairNode(doc);

  return { doc: repaired, changed: repaired !== doc };
}

/**
 * 保证每个列表项都以段落开头。
 *
 * TipTap 的列表序列化会把第一块内容直接接在 `1. ` 后面，
 * 如果第一块是代码块就会写出 `1. ```java` —— 下次打开这行围栏已经变成正文，
 * 代码内容整段丢失。插入一个空段落既能保住围栏，也符合列表项的结构约定。
 */
export const ListParagraphGuard = Extension.create({
  name: "listParagraphGuard",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("listParagraphGuard"),
        appendTransaction(transactions, _oldState, state) {
          if (!transactions.some((transaction) => transaction.docChanged)) {
            return null;
          }

          const positions: number[] = [];
          state.doc.descendants((node, position) => {
            if (node.type.name !== "listItem") return true;
            if (node.firstChild?.type.name !== "paragraph") {
              positions.push(position + 1);
            }
            return true;
          });

          if (positions.length === 0) return null;

          const paragraph = state.schema.nodes.paragraph;
          const transaction = state.tr;
          for (const position of positions.sort((a, b) => b - a)) {
            transaction.insert(position, paragraph.create());
          }
          return transaction;
        },
      }),
    ];
  },
});

import { closeHistory } from "@tiptap/pm/history";
import { Fragment, type Node, Slice } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";

import { normalizeListIndentationForEditor } from "./markdown-repair";
import type { NoteDraft } from "./note";
import { isNoteImagePath } from "./notes-api";

export type NoteAiMode = "chat" | "polish" | "append" | "selection";
type RelativePosition = "before_text" | "after_text";

export type NoteChatContext = {
  note: { title: string; content: string; selection?: string } | null;
  edit?: Exclude<NoteAiMode, "chat">;
  toolTarget?: NoteToolTarget;
};

type NoteToolTarget = {
  document: Node;
  cursor: number;
  selection?: { from: number; to: number };
};

export type NoteToolImage = {
  image_id: string;
  position: "start" | "end" | "cursor" | RelativePosition;
  anchor?: string | null;
  alt?: string | null;
};

export type NoteToolEdit =
  | {
      operation: "append" | "replace_selection";
      markdown: string;
    }
  | {
      operation: "replace_document";
      markdown: string;
      preserve_images?: boolean | null;
    }
  | {
      operation: "remove_images";
      image_scope: "source" | "all";
      image_src?: string | null;
    }
  | { operation: "replace_text"; original: string; replacement: string }
  | {
      operation: "insert_relative";
      position: RelativePosition;
      anchor: string;
      markdown: string;
    }
  | { operation: "rename"; title: string };

export function selectedNoteText({ state }: Editor) {
  const { doc, selection } = state;
  return selection instanceof TextSelection && !selection.empty
    ? doc.textBetween(selection.from, selection.to, "\n\n").trim()
    : "";
}

export function captureNoteContext(
  note: NoteDraft | null,
  editor: Editor | null,
  mode: NoteAiMode,
): NoteChatContext | null {
  if (!note || !editor || editor.isDestroyed || !editor.isEditable) {
    return mode === "chat" ? { note } : null;
  }

  const { doc, selection } = editor.state;
  const text = selectedNoteText(editor);
  if (mode === "selection" && !text) return null;
  const context: NonNullable<NoteChatContext["note"]> = {
    title: note.title,
    content: editor.getMarkdown(),
  };
  if (text) {
    context.selection =
      editor.markdown
        ?.serialize({
          type: "doc",
          content:
            doc.slice(selection.from, selection.to, true).content.toJSON() ??
            [],
        })
        .trim() || text;
  }

  return {
    note: context,
    edit: mode === "chat" ? undefined : mode,
    toolTarget: {
      document: doc,
      cursor: selection.to,
      selection: text ? { from: selection.from, to: selection.to } : undefined,
    },
  };
}

export function activeNoteToolTarget(
  editor: Editor | null,
  target: NoteToolTarget | undefined,
) {
  if (!target || !editor || editor.isDestroyed || !editor.isEditable) {
    throw new Error("当前笔记未打开或无法编辑。");
  }
  if (!editor.state.doc.eq(target.document)) {
    throw new Error("笔记已变化，请重新提交修改请求。");
  }
  return { editor, target };
}

type TextMatch = {
  from: number;
  to: number;
  blockStart: number;
  blockEnd: number;
  fullBlock: boolean;
};

function findText(doc: Node, original: string) {
  const matches: TextMatch[] = [];
  if (!original) return matches;

  doc.descendants((block, blockStart) => {
    if (!block.isTextblock) return;
    let start = 0;
    let text = "";
    function collect() {
      const fullBlock = text === original && block.content.size === text.length;
      for (
        let index = text.indexOf(original);
        index !== -1;
        index = text.indexOf(original, index + 1)
      ) {
        const from = blockStart + 1 + start + index;
        matches.push({
          from,
          to: from + original.length,
          blockStart,
          blockEnd: blockStart + block.nodeSize,
          fullBlock,
        });
      }
      text = "";
    }
    block.forEach((child, offset) => {
      if (child.isText) {
        if (!text) start = offset;
        text += child.text ?? "";
      } else {
        collect();
      }
    });
    collect();
    return false;
  });
  return matches;
}

function relativePosition(
  doc: Node,
  position: RelativePosition,
  anchor?: string | null,
) {
  const text = anchor?.trim() ?? "";
  let matches = findText(doc, text);
  if (!matches.length) matches = findText(doc, text.replace(/^#{1,6}\s+/, ""));
  const exactBlocks = matches.filter((match) => match.fullBlock);
  const candidates = exactBlocks.length ? exactBlocks : matches;
  const locations = new Set(
    candidates.map((match) =>
      position === "before_text" ? match.blockStart : match.blockEnd,
    ),
  );
  if (locations.size === 0)
    throw new Error("在当前笔记中找不到指定位置，请引用准确的标题或段落。");
  if (locations.size > 1)
    throw new Error("定位文字出现在多个段落，请引用更完整的标题或段落。");
  return locations.values().next().value!;
}

function imageSources(content: Fragment) {
  const sources: string[] = [];
  content.descendants((node) => {
    if (node.type.name === "image") sources.push(node.attrs.src);
  });
  return sources;
}

function removeImageReferences(
  tr: Editor["state"]["tr"],
  edit: Extract<NoteToolEdit, { operation: "remove_images" }>,
) {
  const references: { pos: number; size: number }[] = [];
  tr.doc.descendants((node, pos) => {
    if (
      node.type.name === "image" &&
      (edit.image_scope === "all" || node.attrs.src === edit.image_src)
    ) {
      references.push({ pos, size: node.nodeSize });
    }
  });
  if (!references.length) throw new Error("在当前笔记中找不到要删除的图片。");
  if (edit.image_scope === "source" && references.length > 1)
    throw new Error("同一图片在笔记中引用了多次，请明确要删除的范围。");
  for (const { pos, size } of references.reverse()) {
    const image = tr.doc.resolve(pos);
    if (
      image.parent.type.name === "paragraph" &&
      image.parent.childCount === 1
    ) {
      const block = tr.doc.resolve(image.before());
      const index = block.index();
      if (block.parent.canReplace(index, index + 1)) {
        tr.delete(block.pos, block.pos + image.parent.nodeSize);
        continue;
      }
    }
    tr.delete(pos, pos + size);
  }
}

function mappedTarget(
  editor: Editor,
  target: NoteToolTarget,
  tr: typeof editor.state.tr,
) {
  const { selection, cursor } = target;
  return {
    document: editor.state.doc,
    cursor: tr.mapping.map(cursor),
    selection:
      selection &&
      !tr.mapping.mapResult(selection.from, 1).deleted &&
      !tr.mapping.mapResult(selection.to, -1).deleted
        ? {
            from: tr.mapping.map(selection.from, 1),
            to: tr.mapping.map(selection.to, -1),
          }
        : undefined,
  };
}

function insertBlocks(
  tr: Editor["state"]["tr"],
  pos: number,
  content: Fragment,
) {
  const location = tr.doc.resolve(pos);
  if (
    !location.parent.canReplace(location.index(), location.index(), content)
  ) {
    throw new Error("当前位置无法插入这段内容。");
  }
  tr.insert(pos, content);
}

export function applyNoteToolEdit(
  editor: Editor | null,
  target: NoteChatContext["toolTarget"],
  edit: Exclude<NoteToolEdit, { operation: "rename" }>,
  preserveImages = false,
) {
  const active = activeNoteToolTarget(editor, target);
  const { doc, tr } = active.editor.state;
  if (edit.operation === "remove_images") {
    removeImageReferences(tr, edit);
  } else if (edit.operation === "replace_text") {
    const matches = findText(doc, edit.original);
    if (!matches.length)
      throw new Error("找不到要替换的原文，请核对文字和标点。");
    if (matches.length > 1)
      throw new Error("要替换的原文出现多次，请补充上下文或选中其中一处。");
    const [{ from, to }] = matches;
    tr.insertText(edit.replacement, from, to);
  } else {
    const markdown = edit.markdown.trim();
    if (!markdown || !active.editor.markdown)
      throw new Error("没有可写入的 Markdown 正文。");
    const replacement = active.editor.schema.nodeFromJSON(
      active.editor.markdown.parse(normalizeListIndentationForEditor(markdown)),
    );
    replacement.check();
    if (edit.operation === "replace_selection") {
      if (!active.target.selection)
        throw new Error("发送消息时没有选中要替换的内容。");
      const { from, to } = active.target.selection;
      const start = doc.resolve(from);
      const end = doc.resolve(to);
      const first = replacement.firstChild;
      if (start.sameParent(end) && start.parent.type.spec.code) {
        const code =
          replacement.childCount === 1 && first?.type.spec.code
            ? first.textContent
            : markdown;
        tr.insertText(code, from, to);
      } else if (
        start.sameParent(end) &&
        replacement.childCount === 1 &&
        first?.isTextblock
      ) {
        tr.replaceWith(from, to, first.content);
      } else {
        tr.replaceRange(from, to, Slice.maxOpen(replacement.content, false));
      }
    } else if (edit.operation === "insert_relative") {
      insertBlocks(
        tr,
        relativePosition(doc, edit.position, edit.anchor),
        replacement.content,
      );
    } else if (edit.operation === "append" && !active.editor.isEmpty) {
      tr.insert(doc.content.size, replacement.content);
    } else {
      tr.replaceWith(0, doc.content.size, replacement.content);
    }
  }

  const originalImages = imageSources(doc.content);
  const newImages = imageSources(tr.doc.content);
  if (
    edit.operation === "replace_document" &&
    !preserveImages &&
    edit.preserve_images === false
  ) {
    const knownImages = new Set(originalImages);
    if (newImages.some((source) => !knownImages.has(source))) {
      throw new Error("新正文含有未知的图片引用，请用图片插入工具添加新图。");
    }
  } else if (
    edit.operation !== "remove_images" &&
    (originalImages.length !== newImages.length ||
      originalImages.some((source, index) => source !== newImages[index]))
  ) {
    throw new Error("此操作会改变原有图片引用，请缩小修改范围。");
  }
  tr.doc.check();
  active.editor.view.dispatch(closeHistory(tr));
  return mappedTarget(active.editor, active.target, tr);
}

export function checkNoteImageTarget(
  editor: Editor | null,
  target: NoteToolTarget | undefined,
  image: NoteToolImage,
) {
  const active = activeNoteToolTarget(editor, target);
  const { document, cursor } = active.target;
  switch (image.position) {
    case "cursor": {
      const { parent } = document.resolve(cursor);
      if (parent.type.spec.code) throw new Error("请在代码块外插入图片。");
      if (!parent.inlineContent) throw new Error("请先将光标放在正文段落中。");
      return { ...active, pos: cursor };
    }
    case "before_text":
    case "after_text":
      return {
        ...active,
        pos: relativePosition(document, image.position, image.anchor),
      };
    case "start":
    case "end":
      return {
        ...active,
        pos: image.position === "start" ? 0 : document.content.size,
      };
  }
}

export function applyNoteToolImage(
  editor: Editor | null,
  target: NoteToolTarget | undefined,
  path: string,
  image: NoteToolImage,
) {
  const active = checkNoteImageTarget(editor, target, image);
  if (!isNoteImagePath(path))
    throw new Error("保存服务返回了无效的笔记图片路径。");

  const { doc, tr, schema } = active.editor.state;
  const alt = image.alt?.replace(/[\s[\]\\]+/g, " ").trim() || "AI 生成的图片";
  const node = schema.nodes.image.create({ src: path, alt });
  if (image.position === "cursor") {
    tr.insert(active.pos, node);
  } else {
    const paragraph = schema.nodes.paragraph.create(null, node);
    if (active.editor.isEmpty) tr.replaceWith(0, doc.content.size, paragraph);
    else insertBlocks(tr, active.pos, Fragment.from(paragraph));
  }
  if (!tr.docChanged) throw new Error("无法在当前笔记位置插入图片。");
  tr.doc.check();
  active.editor.view.dispatch(closeHistory(tr));
  return mappedTarget(active.editor, active.target, tr);
}

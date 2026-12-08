import Placeholder from "@tiptap/extension-placeholder";
import { Markdown } from "@tiptap/markdown";
import { type Editor, EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useRef, useState } from "react";

import { matchingTerm } from "@/lib/workspace-navigation";

import { noteImage } from "./note-image";
import { NoteOutline } from "./note-outline";

const NoteStarterKit = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map((extension) => {
      if (extension.name !== "paragraph") return extension;
      return extension.extend({
        parseMarkdown(token, helpers) {
          const tokens = token.tokens ?? [];
          if (tokens.length === 1 && tokens[0].type === "image") {
            // Note images are inline, including images on their own line.
            return helpers.createNode(
              "paragraph",
              undefined,
              helpers.parseInline(tokens),
            );
          }
          return this.parent?.(token, helpers) ?? [];
        },
      });
    });
  },
});

type Props = {
  noteId: number;
  title: string;
  initialContent: string;
  imageDirectory?: string;
  searchTerm: string | null;
  searchRequest: string;
  onChange: (markdown: string) => void;
  onEditorChange: (editor: Editor | null) => void;
};

/**
 * 所见即所得 Markdown 编辑器：编辑区显示排版结果，
 * 对外的 onChange 始终回传 Markdown 文本，与 notes.content 字段一致。
 */
export function MarkdownEditor({
  noteId,
  title,
  initialContent,
  imageDirectory,
  searchTerm,
  searchRequest,
  onChange,
  onEditorChange,
}: Props) {
  const [imageError, setImageError] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const editor = useEditor({
    content: initialContent,
    contentType: "markdown",
    editorProps: {
      attributes: {
        "aria-label": "笔记正文（Markdown）",
        class: "notes-prose",
        spellcheck: "false",
      },
    },
    extensions: [
      NoteStarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: { openOnClick: false },
      }),
      Placeholder.configure({ placeholder: "用 Markdown 记录…" }),
      noteImage({
        noteId,
        imageDirectory,
        onError: setImageError,
      }),
      Markdown.configure({ indentation: { style: "space", size: 2 } }),
    ],
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    onUpdate: ({ editor: instance }) => {
      onChangeRef.current(instance.getMarkdown());
    },
  });

  useEffect(() => {
    onEditorChange(editor);
    return () => onEditorChange(null);
  }, [editor, onEditorChange]);

  useEffect(() => {
    if (!editor || !searchTerm) return;
    const frame = requestAnimationFrame(() => {
      let selection: { from: number; to: number } | undefined;
      editor.state.doc.descendants((node, position) => {
        if (selection) return false;
        if (!node.isTextblock) return true;
        const match = matchingTerm(
          node.textBetween(0, node.content.size, "", "\uFFFC"),
          searchTerm,
        );
        if (match) {
          const from = position + 1 + match.index;
          selection = { from, to: from + match[0].length };
        }
        return false;
      });
      if (selection)
        editor
          .chain()
          .focus()
          .setTextSelection(selection)
          .scrollIntoView()
          .run();
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, searchRequest, searchTerm]);

  useEffect(() => {
    editor?.storage.image.setTitle(title);
  }, [editor, title]);

  if (!editor) {
    return <div className="notes-editor-scroll" />;
  }

  return (
    <>
      <NoteOutline editor={editor} scrollRef={scrollRef} />
      {imageError && (
        <p className="notes-error" role="alert">
          {imageError}
        </p>
      )}
      <EditorContent
        className="notes-editor-scroll"
        editor={editor}
        ref={scrollRef}
      />
    </>
  );
}

import Image, { type ImageOptions } from "@tiptap/extension-image";
import { Plugin } from "@tiptap/pm/state";
import type { EditorEvents } from "@tiptap/react";

import { noteImageSrc, saveNoteImage } from "./notes-api";

type Options = {
  noteId: number;
  imageDirectory?: string;
  onError: (message: string) => void;
};

type NoteImageStorage = {
  getTitle: () => string;
  setTitle: (title: string) => void;
};

declare module "@tiptap/core" {
  interface Storage {
    image: NoteImageStorage;
  }
}

export function noteImage({ noteId, imageDirectory, onError }: Options) {
  return Image.extend<ImageOptions, NoteImageStorage>({
    addStorage() {
      let title = "";
      return {
        getTitle: () => title,
        setTitle: (value) => {
          title = value;
        },
      };
    },
    addNodeView() {
      return ({ node, HTMLAttributes }) => {
        const dom = document.createElement("img");
        for (const [attribute, value] of Object.entries(HTMLAttributes)) {
          if (value != null && attribute !== "src") {
            dom.setAttribute(attribute, String(value));
          }
        }
        if (typeof node.attrs.src === "string") {
          dom.src = noteImageSrc(node.attrs.src, imageDirectory);
        }
        return { dom };
      };
    },
    addProseMirrorPlugins() {
      const editor = this.editor;
      const storage = this.storage;
      let pending = Promise.resolve();

      return [
        new Plugin({
          props: {
            handlePaste(view, event) {
              const clipboard = event.clipboardData;
              if (!clipboard || clipboard.files.length === 0) return false;
              const images = Array.from(clipboard.files).filter((file) =>
                file.type.startsWith("image/"),
              );
              if (images.length === 0) return false;
              if (view.state.selection.$from.parent.type.spec.code) {
                onError("请在代码块外粘贴图片。");
                return true;
              }

              onError("");
              const title = storage.getTitle();
              let { from, to } = view.state.selection;
              const mapSelection = ({
                transaction,
                appendedTransactions,
              }: EditorEvents["transaction"]) => {
                for (const { mapping } of [
                  transaction,
                  ...appendedTransactions,
                ]) {
                  const mappedEnd = from === to ? 1 : -1;
                  from = mapping.map(from, 1);
                  to = Math.max(from, mapping.map(to, mappedEnd));
                }
              };
              editor.on("transaction", mapSelection);
              const saved = Promise.allSettled(
                images.map((file) => saveNoteImage(noteId, title, file)),
              );

              pending = pending.then(async () => {
                try {
                  const results = await saved;
                  if (editor.isDestroyed || view.isDestroyed) return;
                  const nodes = results.flatMap((result) =>
                    result.status === "fulfilled"
                      ? [
                          {
                            type: "image",
                            attrs: { src: result.value, alt: "图片" },
                          },
                        ]
                      : [],
                  );
                  const failure = results.find(
                    (result) => result.status === "rejected",
                  );
                  if (nodes.length > 0) {
                    const selection = view.state.selection;
                    const inserted = editor.commands.insertContentAt(
                      { from, to },
                      nodes,
                      {
                        updateSelection:
                          selection.from === from && selection.to === to,
                      },
                    );
                    if (!inserted) throw new Error("无法在此处插入图片。");
                  }
                  if (failure) onError(String(failure.reason));
                } catch (error) {
                  onError(String(error));
                } finally {
                  editor.off("transaction", mapSelection);
                }
              });
              return true;
            },
          },
        }),
      ];
    },
  }).configure({ inline: true });
}

import { Dialog } from "@base-ui/react/dialog";
import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  exportToCanvas,
  getCommonBounds,
} from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { invoke } from "@tauri-apps/api/core";
import { Sparkles } from "lucide-react";
import { type FormEvent, type RefObject, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";

import { whiteboardError } from "./whiteboard-api";

async function generatePreview(prompt: string) {
  const definition = await invoke<string>("generate_whiteboard_diagram", {
    prompt,
  });
  const { parseMermaidToExcalidraw } =
    await import("@excalidraw/mermaid-to-excalidraw");
  try {
    const diagram = await parseMermaidToExcalidraw(definition);
    if (
      !diagram.elements.length ||
      diagram.elements.some(({ type }) => type === "image")
    ) {
      throw new Error();
    }
    const elements = convertToExcalidrawElements(diagram.elements, {
      regenerateIds: true,
    });
    const canvas = await exportToCanvas({
      elements,
      files: null,
      appState: { exportBackground: false },
      maxWidthOrHeight: 1200,
    });
    return { elements, image: canvas.toDataURL() };
  } catch {
    throw new Error("未能生成可编辑的图形，请简化描述后重试。");
  }
}

export function WhiteboardAIDrawing({
  editor,
}: {
  editor: RefObject<ExcalidrawImperativeAPI | null>;
}) {
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [generating, setGenerating] = useState(false);
  const [preview, setPreview] = useState<Awaited<
    ReturnType<typeof generatePreview>
  > | null>(null);
  const [error, setError] = useState("");
  const promptId = useId();
  const input = useRef<HTMLTextAreaElement>(null);

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (generating || !prompt.trim()) return;
    setError("");
    setPreview(null);
    setGenerating(true);
    try {
      setPreview(await generatePreview(prompt.trim()));
    } catch (reason) {
      setError(whiteboardError(reason));
    } finally {
      setGenerating(false);
    }
  }

  function insert() {
    const api = editor.current;
    if (!preview || !api) return;
    const current = api.getSceneElements();
    let elements = preview.elements;
    if (current.length > 0) {
      const [, top, right] = getCommonBounds(current);
      const [left, diagramTop] = getCommonBounds(elements);
      elements = elements.map((element) => ({
        ...element,
        x: element.x + right - left + 96,
        y: element.y + top - diagramTop,
      }));
    }

    api.updateScene({
      elements: [...api.getSceneElementsIncludingDeleted(), ...elements],
      appState: {
        selectedElementIds: Object.fromEntries(
          elements.map(({ id }) => [id, true]),
        ),
      },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    api.scrollToContent(elements, { fitToContent: true });
    setPreview(null);
    setOpen(false);
  }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger
        aria-label="AI 绘图"
        render={<Button size="icon" variant="ghost" />}
        title="AI 绘图"
      >
        <Sparkles aria-hidden="true" />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/55" />
        <Dialog.Popup
          className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl -translate-1/2 overflow-y-auto rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-xl outline-none"
          initialFocus={input}
        >
          <Dialog.Title className="text-base font-semibold">
            AI 绘图
          </Dialog.Title>
          <Dialog.Description className="mt-1 text-sm text-muted-foreground">
            用自然语言描述流程图、时序图或类图。
          </Dialog.Description>
          <form
            className="mt-4 flex flex-col gap-3"
            onSubmit={(event) => void generate(event)}
          >
            <label className="flex flex-col gap-1.5 text-sm" htmlFor={promptId}>
              图表描述
              <textarea
                className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/35"
                id={promptId}
                maxLength={2000}
                onChange={(event) => {
                  setPrompt(event.target.value);
                  setPreview(null);
                  setError("");
                }}
                placeholder="例如，画一个退款流程，区分自动通过和人工审核。"
                readOnly={generating}
                ref={input}
                required
                rows={3}
                value={prompt}
              />
            </label>
            {preview && (
              <div className="flex flex-col gap-1.5 text-sm">
                <span>预览</span>
                <div className="grid place-items-center rounded-md border border-border bg-white p-2">
                  <img
                    alt="生成的图表预览"
                    className="max-h-64 max-w-full object-contain"
                    src={preview.image}
                  />
                </div>
              </div>
            )}
            {generating && (
              <p className="text-sm text-muted-foreground" role="status">
                正在生成图表…
              </p>
            )}
            {error && (
              <p
                className="text-sm wrap-anywhere text-destructive"
                role="alert"
              >
                {error}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Dialog.Close render={<Button variant="ghost" />}>
                关闭
              </Dialog.Close>
              <Button
                disabled={generating || !prompt.trim()}
                type="submit"
                variant={preview ? "outline" : "default"}
              >
                {preview ? "重新生成" : "生成预览"}
              </Button>
              {preview && (
                <Button onClick={insert} type="button">
                  插入白板
                </Button>
              )}
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

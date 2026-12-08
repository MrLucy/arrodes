import { Dialog } from "@base-ui/react/dialog";
import { invoke } from "@tauri-apps/api/core";
import { LoaderCircle, ScanLine } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  type ModelSummary,
  protocols,
} from "@/pages/settings/models/model-config";

type GalleryAIButtonProps = {
  analyzing: boolean;
  className: string;
  disabled: boolean;
  desktop: boolean;
  onAnalyze: (modelId: number) => void;
  onError: (message: string) => void;
  onRequestHandled?: () => void;
  request?: string;
  selected?: boolean;
};

export function GalleryAIButton({
  analyzing,
  className,
  disabled,
  desktop,
  onAnalyze,
  onError,
  onRequestHandled,
  request,
  selected = false,
}: GalleryAIButtonProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [loading, setLoading] = useState(false);
  const [choices, setChoices] = useState<ModelSummary[]>([]);
  const busy = loading || analyzing;
  const label = analyzing
    ? "正在分析图片"
    : selected
      ? "AI 分析所选图片"
      : "AI 分析当前文件夹";

  async function chooseModel() {
    if (busy || disabled) return;
    setLoading(true);
    try {
      const models = (
        await invoke<ModelSummary[]>("list_model_configs")
      ).filter((model) => model.kind === "chat");
      if (models.length === 1) {
        onAnalyze(models[0].id);
      } else if (models.length > 1) {
        setChoices(models);
      } else {
        onError("请先在「模型配置」中添加支持图片输入的模型。");
      }
    } catch (reason) {
      onError(typeof reason === "string" ? reason : "无法读取模型配置。");
    } finally {
      setLoading(false);
    }
  }

  const runRequest = useEffectEvent(() => {
    onRequestHandled?.();
    if (disabled || busy) onError("当前文件夹暂时无法整理。");
    else void chooseModel();
  });

  useEffect(() => {
    if (!request) return;
    const task = window.setTimeout(() => runRequest(), 0);
    return () => window.clearTimeout(task);
  }, [request]);

  return (
    <>
      <span title={desktop ? label : "请在桌面应用中使用 AI 图片分析"}>
        <Button
          ref={trigger}
          aria-label={label}
          className={className}
          disabled={!desktop || disabled || busy}
          onClick={() => void chooseModel()}
          size={selected ? "sm" : "icon-sm"}
          variant={selected ? "outline" : "ghost"}
        >
          {busy ? (
            <LoaderCircle
              aria-hidden="true"
              className="motion-safe:animate-spin"
            />
          ) : (
            <ScanLine aria-hidden="true" />
          )}
          {selected && <span>{analyzing ? "正在分析" : "分析所选"}</span>}
        </Button>
      </span>
      <Dialog.Root
        onOpenChange={(open) => {
          if (!open) setChoices([]);
        }}
        open={choices.length > 0}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-40 bg-overlay/60" />
          <Dialog.Popup
            className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm -translate-1/2 overflow-y-auto rounded-lg border border-border-strong bg-popover p-5 text-popover-foreground outline-none"
            finalFocus={trigger}
          >
            <Dialog.Title className="text-base font-semibold">
              选择图片分析模型
            </Dialog.Title>
            <Dialog.Description className="mt-1 text-sm text-muted-foreground">
              {selected ? "所选图片" : "当前文件夹的图片"}
              会发给所选模型。请选择支持图片输入的模型。
            </Dialog.Description>
            <ul className="mt-4 grid gap-2">
              {choices.map(({ id, modelName, baseUrl, protocol }) => (
                <li key={id}>
                  <Button
                    className="h-auto w-full min-w-0 flex-col items-start gap-0.5 px-3 py-2 text-left"
                    disabled={disabled}
                    onClick={() => {
                      setChoices([]);
                      onAnalyze(id);
                    }}
                    variant="outline"
                  >
                    <span className="w-full truncate">{modelName}</span>
                    <span className="w-full truncate text-xs font-normal text-muted-foreground">
                      {protocols[protocol].label} · {baseUrl}
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex justify-end">
              <Dialog.Close render={<Button variant="ghost" />}>
                取消
              </Dialog.Close>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

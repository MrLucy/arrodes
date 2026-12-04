import "./model-form.css";

import { invoke } from "@tauri-apps/api/core";
import { AudioLines, Check, FlaskConical, ImagePlus } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";

import { Button } from "@/components/ui/button";

import {
  bailianImageModel,
  bailianSpeechModel,
  modelInputClassName,
  type ModelOption,
  modelOption,
  type ModelSummary,
  protocols,
} from "./model-config";

type ModelConfigFormProps = {
  model?: ModelSummary;
  onCancel?: () => void;
  onFinish: (models: ModelSummary[], message: string) => void;
};

const operations = {
  save: { command: "save_model_config", failure: "无法保存模型配置。" },
  test: { command: "test_model_connection", failure: "连接测试失败。" },
  delete: { command: "delete_model_config", failure: "无法删除模型配置。" },
} as const;

export function ModelConfigForm({
  model,
  onCancel,
  onFinish,
}: ModelConfigFormProps) {
  const form = useRef<HTMLFormElement>(null);
  const [option, setOption] = useState<ModelOption>(
    model ? modelOption(model) : "openai",
  );
  const [removeKey, setRemoveKey] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, setPending] = useState<keyof typeof operations>();
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const busy = pending !== undefined;
  const { kind, protocol, baseUrl } = protocols[option];
  const isImage = kind === "imageGeneration";
  const isSpeech = kind === "speechSynthesis";
  const matchingModel = model?.kind === kind ? model : undefined;

  async function run(operation: keyof typeof operations) {
    const element = form.current;
    if (!element || busy) return;
    if (operation !== "delete" && !element.reportValidity()) return;

    const fields = new FormData(element);
    const key = String(fields.get("apiKey") ?? "").trim();
    const config = {
      protocol,
      kind,
      baseUrl: String(fields.get("baseUrl") ?? ""),
      modelName: String(fields.get("modelName") ?? ""),
      apiKey: removeKey ? "" : key || null,
    };

    setPending(operation);
    setFeedback(undefined);
    try {
      const { command } = operations[operation];
      if (operation === "test") {
        await invoke(command, { id: model?.id, config });
        setFeedback({
          text: isImage
            ? "连接成功，模型已生成测试图片。"
            : isSpeech
              ? "连接成功，模型已合成测试语音。"
              : "连接成功，模型已响应测试请求。",
        });
      } else {
        const updated = await invoke<ModelSummary[]>(command, {
          id: model?.id,
          ...(operation === "save" && { config }),
        });
        onFinish(
          updated,
          operation === "save" ? "模型配置已保存。" : "模型配置已删除。",
        );
      }
    } catch (reason: unknown) {
      setFeedback({
        text:
          typeof reason === "string" ? reason : operations[operation].failure,
        error: true,
      });
    } finally {
      setPending(undefined);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run("save");
  }

  return (
    <section aria-labelledby="model-form-heading" className="space-y-2">
      <h2 className="text-sm font-medium" id="model-form-heading">
        {model ? "编辑模型" : "添加模型"}
      </h2>
      <form
        className="settings-card"
        onChange={() => setFeedback(undefined)}
        onSubmit={save}
        ref={form}
      >
        <fieldset className="model-config-protocols" disabled={busy}>
          <div id="model-protocol-label" className="text-sm/5 font-medium">
            接口格式
          </div>
          <div
            aria-labelledby="model-protocol-label"
            className="model-config-options"
            role="radiogroup"
          >
            {(Object.keys(protocols) as ModelOption[]).map((choice) => {
              const { icon, label, endpoint } = protocols[choice];
              return (
                <label className="model-config-option" key={choice}>
                  <input
                    aria-describedby={`model-protocol-${choice}-endpoint`}
                    aria-labelledby={`model-protocol-${choice}-name`}
                    checked={option === choice}
                    className="sr-only"
                    name="protocol"
                    onChange={() => setOption(choice)}
                    type="radio"
                    value={choice}
                  />
                  {icon ? (
                    <img
                      alt=""
                      className="size-6 shrink-0 rounded-xs bg-white object-contain p-0.5"
                      height={24}
                      src={icon}
                      width={24}
                    />
                  ) : choice === "dashscope" ? (
                    <AudioLines
                      aria-hidden="true"
                      className="size-5 shrink-0"
                    />
                  ) : (
                    <ImagePlus aria-hidden="true" className="size-5 shrink-0" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span
                      className="block text-sm/5 font-medium"
                      id={`model-protocol-${choice}-name`}
                    >
                      {label}
                    </span>
                    <code
                      className="block text-[11px]/4 wrap-anywhere text-muted-foreground"
                      id={`model-protocol-${choice}-endpoint`}
                    >
                      {endpoint}
                    </code>
                  </span>
                  <span className="model-config-indicator">
                    {option === choice && (
                      <Check aria-hidden="true" size={12} strokeWidth={2.5} />
                    )}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="min-w-0" disabled={busy} key={kind}>
          <div className="settings-card-row">
            <div>
              <label
                className="block text-sm/5 font-medium"
                htmlFor="model-url"
              >
                Base URL
              </label>
              <p
                className="text-xs/4 text-muted-foreground"
                id="model-url-help"
              >
                {isImage
                  ? "填写百炼业务空间的 OpenAI 兼容地址，使用 API Key 对应的地域。"
                  : isSpeech
                    ? "将示例中的 {WorkspaceId} 替换为业务空间 ID，使用与 API Key 同地域的地址。"
                    : "填写 API 根地址或完整接口地址。"}
              </p>
            </div>
            <input
              aria-describedby="model-url-help"
              autoCapitalize="none"
              className={modelInputClassName}
              defaultValue={matchingModel?.baseUrl}
              id="model-url"
              name="baseUrl"
              placeholder={baseUrl}
              required
              spellCheck={false}
              type="url"
            />
          </div>
          <div className="settings-card-row">
            <div>
              <label
                className="block text-sm/5 font-medium"
                htmlFor="model-name"
              >
                模型名称
              </label>
              <p
                className="text-xs/4 text-muted-foreground"
                id="model-name-help"
              >
                {isSpeech
                  ? "此接口预设的语音合成模型。"
                  : "填写服务商提供的模型 ID。"}
              </p>
            </div>
            <input
              aria-describedby="model-name-help"
              autoCapitalize="none"
              className={modelInputClassName}
              defaultValue={
                matchingModel?.modelName ??
                (isSpeech
                  ? bailianSpeechModel
                  : isImage
                    ? bailianImageModel
                    : undefined)
              }
              id="model-name"
              name="modelName"
              readOnly={isSpeech}
              required
              spellCheck={false}
            />
          </div>
          <div className="settings-card-row">
            <div>
              <label
                className="block text-sm/5 font-medium"
                htmlFor="model-key"
              >
                API Key
              </label>
              <p
                className="text-xs/4 text-muted-foreground"
                id="model-key-help"
              >
                {model?.hasApiKey
                  ? matchingModel
                    ? "已保存密钥，留空可保留。"
                    : "更改接口类型后，请输入新的 API Key 或移除已保存的密钥。"
                  : kind !== "chat"
                    ? "测试连接需要百炼 API Key。"
                    : "无需认证的服务可留空。"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                aria-describedby="model-key-help"
                autoComplete="new-password"
                className={`${modelInputClassName} flex-1 basis-28`}
                disabled={removeKey}
                id="model-key"
                name="apiKey"
                type="password"
              />
              {model?.hasApiKey && (
                <Button
                  aria-pressed={removeKey}
                  onClick={() => {
                    setRemoveKey(!removeKey);
                    setFeedback(undefined);
                  }}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {removeKey ? "撤销移除" : "移除密钥"}
                </Button>
              )}
            </div>
          </div>
        </fieldset>

        <div className="model-config-actions">
          <p className="text-xs/4 text-muted-foreground">
            {isImage
              ? "连接测试会生成 1 张 512 × 512 的图片，可能产生费用。"
              : isSpeech
                ? "连接测试会合成一句短语音，可能产生少量 API 用量。"
                : "连接测试会发送一条简短消息，可能产生少量 API 用量。"}
          </p>
          <div className="flex flex-wrap justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                disabled={busy || confirmDelete}
                onClick={() => void run("test")}
                size="sm"
                type="button"
                variant="outline"
              >
                <FlaskConical aria-hidden="true" />
                {pending === "test" ? "测试中…" : "测试连接"}
              </Button>
              {model && (
                <Button
                  disabled={busy || confirmDelete}
                  onClick={() => {
                    setConfirmDelete(true);
                    setFeedback(undefined);
                  }}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  删除
                </Button>
              )}
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              {onCancel && (
                <Button
                  disabled={busy}
                  onClick={onCancel}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  取消
                </Button>
              )}
              <Button disabled={busy || confirmDelete} size="sm" type="submit">
                {pending === "save" ? "保存中…" : "保存模型"}
              </Button>
            </div>
          </div>
          {confirmDelete && (
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="mr-auto text-xs/4 text-muted-foreground">
                删除这条模型配置及其密钥？
              </p>
              <Button
                disabled={busy}
                onClick={() => setConfirmDelete(false)}
                size="sm"
                type="button"
                variant="ghost"
              >
                保留
              </Button>
              <Button
                disabled={busy}
                onClick={() => void run("delete")}
                size="sm"
                type="button"
                variant="destructive"
              >
                {pending === "delete" ? "删除中…" : "确认删除"}
              </Button>
            </div>
          )}
          {feedback && (
            <p
              className={`text-xs/5 wrap-anywhere ${feedback.error ? "text-destructive" : "text-foreground"}`}
              role={feedback.error ? "alert" : "status"}
            >
              {feedback.text}
            </p>
          )}
        </div>
      </form>
    </section>
  );
}

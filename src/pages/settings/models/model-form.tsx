import "./model-form.css";

import { invoke } from "@tauri-apps/api/core";
import { Check, FlaskConical } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";

import { Button } from "@/components/ui/button";

import {
  modelInputClassName,
  type ModelSummary,
  type Protocol,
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
  const [protocol, setProtocol] = useState<Protocol>(
    model?.protocol ?? "openai",
  );
  const [removeKey, setRemoveKey] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, setPending] = useState<keyof typeof operations>();
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const busy = pending !== undefined;

  async function run(operation: keyof typeof operations) {
    const element = form.current;
    if (!element || busy) return;
    if (operation !== "delete" && !element.reportValidity()) return;

    const fields = new FormData(element);
    const key = String(fields.get("apiKey") ?? "").trim();
    const config = {
      protocol,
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
        setFeedback({ text: "连接成功，模型已响应测试请求。" });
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
        className="model-config-card"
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
            {(Object.keys(protocols) as Protocol[]).map((option) => {
              const { icon, label, endpoint } = protocols[option];
              return (
                <label className="model-config-option" key={option}>
                  <input
                    aria-describedby={`model-protocol-${option}-endpoint`}
                    aria-labelledby={`model-protocol-${option}-name`}
                    checked={protocol === option}
                    className="sr-only"
                    name="protocol"
                    onChange={() => setProtocol(option)}
                    type="radio"
                    value={option}
                  />
                  <img
                    alt=""
                    className="shrink-0 object-contain"
                    height={20}
                    src={icon}
                    width={20}
                  />
                  <span className="min-w-0 flex-1">
                    <span
                      className="block text-sm/5 font-medium"
                      id={`model-protocol-${option}-name`}
                    >
                      {label}
                    </span>
                    <code
                      className="block text-[11px]/4 wrap-anywhere text-muted-foreground"
                      id={`model-protocol-${option}-endpoint`}
                    >
                      {endpoint}
                    </code>
                  </span>
                  <span className="model-config-indicator">
                    {protocol === option && (
                      <Check aria-hidden="true" size={12} strokeWidth={2.5} />
                    )}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="min-w-0" disabled={busy}>
          <div className="model-config-field">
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
                填写 API 根地址或完整接口地址。
              </p>
            </div>
            <input
              aria-describedby="model-url-help"
              autoCapitalize="none"
              className={modelInputClassName}
              defaultValue={model?.baseUrl}
              id="model-url"
              name="baseUrl"
              placeholder={protocols[protocol].baseUrl}
              required
              spellCheck={false}
              type="url"
            />
          </div>
          <div className="model-config-field">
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
                填写服务商提供的模型 ID。
              </p>
            </div>
            <input
              aria-describedby="model-name-help"
              autoCapitalize="none"
              className={modelInputClassName}
              defaultValue={model?.modelName}
              id="model-name"
              name="modelName"
              required
              spellCheck={false}
            />
          </div>
          <div className="model-config-field">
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
                  ? "已保存密钥，留空可保留。"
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
            连接测试会发送一条简短消息，可能产生少量 API 用量。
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

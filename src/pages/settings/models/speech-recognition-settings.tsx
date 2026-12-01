import "./model-form.css";

import { invoke } from "@tauri-apps/api/core";
import { type FormEvent, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";

import { modelInputClassName } from "./model-config";
import { SpeakerTranscriptionSettings } from "./speaker-transcription-settings";

type DeepSeekAsrConfig = {
  endpoint: string;
  hasApiKey: boolean;
};

export function SpeechRecognitionSettings() {
  const [config, setConfig] = useState<DeepSeekAsrConfig>();
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [removeKey, setRemoveKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();

  useEffect(() => {
    let active = true;
    void invoke<DeepSeekAsrConfig>("get_deepseek_asr_config")
      .then((result) => {
        if (active) setConfig(result);
      })
      .catch((reason: unknown) => {
        if (active) {
          setLoadError(
            typeof reason === "string" ? reason : "无法读取语音识别配置。",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [loadAttempt]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    const form = event.currentTarget;
    const apiKey = String(new FormData(form).get("apiKey") ?? "").trim();
    const update = removeKey
      ? { action: "remove" }
      : { action: "save", apiKey };
    setSaving(true);
    setFeedback(undefined);
    try {
      setConfig(
        await invoke<DeepSeekAsrConfig>("update_deepseek_asr_config", {
          update,
        }),
      );
      form.reset();
      setRemoveKey(false);
      setFeedback({
        text: removeKey ? "API Key 已移除。" : "API Key 已保存。",
      });
    } catch (reason: unknown) {
      setFeedback({
        text: typeof reason === "string" ? reason : "无法保存语音识别配置。",
        error: true,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="speech-recognition-heading" className="space-y-2">
      <h2 className="text-sm font-medium" id="speech-recognition-heading">
        语音识别
      </h2>
      {config ? (
        <form
          className="model-config-card"
          onChange={() => setFeedback(undefined)}
          onSubmit={(event) => void save(event)}
        >
          <div className="model-config-field">
            <p className="text-sm/5 font-medium">DeepSeek ASR</p>
            <code className="text-xs/4 wrap-anywhere text-muted-foreground">
              {config.endpoint}
            </code>
            <p className="text-xs/4 text-muted-foreground">
              未启用说话人分离时，录音会提交给 DeepSeek 转写。
            </p>
          </div>
          <fieldset className="model-config-field" disabled={saving}>
            <div>
              <label
                className="block text-sm/5 font-medium"
                htmlFor="deepseek-asr-api-key"
              >
                API Key
              </label>
              <p
                className="text-xs/4 text-muted-foreground"
                id="deepseek-asr-api-key-help"
              >
                {removeKey
                  ? "保存后将移除当前密钥。"
                  : config.hasApiKey
                    ? "已保存，输入新密钥可替换。"
                    : "请输入 DeepSeek API Key。"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                aria-describedby="deepseek-asr-api-key-help"
                autoComplete="new-password"
                className={`${modelInputClassName} flex-1 basis-28`}
                disabled={removeKey}
                id="deepseek-asr-api-key"
                name="apiKey"
                required={!removeKey}
                type="password"
              />
              {config.hasApiKey && (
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
          </fieldset>
          <div className="model-config-actions">
            <div className="flex flex-wrap items-center justify-end gap-2">
              {feedback && (
                <p
                  className={`mr-auto text-xs/5 wrap-anywhere ${feedback.error ? "text-destructive" : "text-foreground"}`}
                  role={feedback.error ? "alert" : "status"}
                >
                  {feedback.text}
                </p>
              )}
              <Button disabled={saving} size="sm" type="submit">
                {saving ? "保存中…" : "保存语音识别配置"}
              </Button>
            </div>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card px-3 py-2.5 text-sm">
          {loadError ? (
            <>
              <p className="text-destructive" role="alert">
                {loadError}
              </p>
              <Button
                onClick={() => {
                  setLoadError("");
                  setLoadAttempt((attempt) => attempt + 1);
                }}
                size="sm"
                variant="outline"
              >
                重试
              </Button>
            </>
          ) : (
            <p className="text-muted-foreground" role="status">
              正在读取语音识别配置…
            </p>
          )}
        </div>
      )}
      <SpeakerTranscriptionSettings />
    </section>
  );
}

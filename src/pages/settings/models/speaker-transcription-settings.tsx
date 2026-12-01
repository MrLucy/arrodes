import { invoke } from "@tauri-apps/api/core";
import { type FormEvent, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { modelInputClassName } from "./model-config";

type SpeakerConfig = {
  region: "beijing" | "singapore";
  workspace: string;
  hasApiKey: boolean;
};

const regions = [
  { value: "beijing", label: "华北 2（北京）" },
  { value: "singapore", label: "新加坡" },
] as const;

export function SpeakerTranscriptionSettings() {
  const [config, setConfig] = useState<SpeakerConfig>();
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void invoke<SpeakerConfig>("get_qwen_asr_config").then(
      (result) => {
        if (active) setConfig(result);
      },
      (error: unknown) => {
        if (active) {
          setFeedback({
            text:
              typeof error === "string" ? error : "无法读取说话人分离配置。",
            error: true,
          });
        }
      },
    );
    return () => {
      active = false;
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const removing = submitter?.getAttribute("value") === "remove";
    const fields = new FormData(form);
    const update = removing
      ? { action: "remove" }
      : {
          action: "save",
          region: fields.get("region"),
          workspace: fields.get("workspace"),
          apiKey: fields.get("apiKey"),
        };
    setSaving(true);
    setFeedback(undefined);
    try {
      const result = await invoke<SpeakerConfig>("update_qwen_asr_config", {
        update,
      });
      form.reset();
      setConfig(result);
      setFeedback({
        text: removing ? "已停用说话人分离。" : "已启用说话人分离。",
      });
    } catch (error) {
      setFeedback({
        text: typeof error === "string" ? error : "无法保存说话人分离配置。",
        error: true,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="model-config-card"
      onSubmit={(event) => void submit(event)}
    >
      <div className="model-config-field">
        <h3 className="text-sm/5 font-medium">说话人分离 · 阿里云百炼</h3>
        <p className="text-xs/4 text-muted-foreground">
          启用后，待转写录音会上传至百炼临时存储，由 Qwen 按说话人转写。
        </p>
      </div>
      {config ? (
        <fieldset
          className="model-config-field grid gap-2"
          disabled={saving}
          key={`${config.region}:${config.workspace}:${config.hasApiKey}`}
        >
          <FieldGroup className="grid gap-2 sm:grid-cols-2">
            <Field className="gap-1" data-disabled={saving}>
              <FieldLabel htmlFor="qwen-asr-region">地域</FieldLabel>
              <Select
                defaultValue={config.region}
                disabled={saving}
                items={regions}
                name="region"
              >
                <SelectTrigger className="w-full" id="qwen-asr-region">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    {regions.map(({ value, label }) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <label className="grid gap-1 text-sm/5 font-medium">
              业务空间 ID
              <input
                autoComplete="off"
                className={modelInputClassName}
                defaultValue={config.workspace}
                maxLength={63}
                name="workspace"
                required
                spellCheck={false}
              />
            </label>
          </FieldGroup>
          <label className="grid gap-1 text-sm/5 font-medium">
            百炼 API Key
            <input
              autoComplete="new-password"
              className={modelInputClassName}
              name="apiKey"
              placeholder={
                config.hasApiKey ? "已保存，填写密钥可更新配置" : undefined
              }
              required
              type="password"
            />
          </label>
        </fieldset>
      ) : (
        <p
          className="model-config-field text-xs/5 text-muted-foreground"
          role={feedback ? "alert" : "status"}
        >
          {feedback?.text ?? "正在读取说话人分离配置…"}
        </p>
      )}
      {config && (
        <div className="model-config-actions">
          <div className="flex flex-wrap items-center justify-end gap-2">
            {feedback && (
              <p
                className={`mr-auto text-xs/5 ${feedback.error ? "text-destructive" : "text-foreground"}`}
                role={feedback.error ? "alert" : "status"}
              >
                {feedback.text}
              </p>
            )}
            {config.hasApiKey && (
              <Button
                disabled={saving}
                formNoValidate
                size="sm"
                type="submit"
                value="remove"
                variant="ghost"
              >
                停用
              </Button>
            )}
            <Button disabled={saving} size="sm" type="submit">
              {saving
                ? "保存中…"
                : config.hasApiKey
                  ? "更新配置"
                  : "启用说话人分离"}
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}

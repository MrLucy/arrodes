import { invoke, isTauri } from "@tauri-apps/api/core";
import { Cable, ChevronRight, Plus } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";

import { type ModelSummary, protocols } from "./model-config";
import { ModelConfigForm } from "./model-form";
import { SpeechRecognitionSettings } from "./speech-recognition-settings";

export function ModelConfigPage() {
  const desktop = isTauri();
  const [models, setModels] = useState<ModelSummary[]>();
  const [editing, setEditing] = useState<ModelSummary | "new" | null>(null);
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    void invoke<ModelSummary[]>("list_model_configs")
      .then((result) => {
        if (active) setModels(result);
      })
      .catch((reason: unknown) => {
        if (active) {
          setLoadError(
            typeof reason === "string" ? reason : "无法读取模型配置。",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [desktop, loadAttempt]);

  const showForm = models !== undefined && (editing !== null || !models.length);
  const editingModel = editing === "new" ? undefined : (editing ?? undefined);

  function finish(updated: ModelSummary[], message: string) {
    setModels(updated);
    setEditing(null);
    setNotice(message);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">模型配置</h1>
        <p className="text-sm/5 text-muted-foreground">
          管理大模型和语音识别服务的接口与凭据。
        </p>
      </header>

      {!desktop && (
        <p className="rounded-xl border bg-card px-3 py-2.5 text-sm text-muted-foreground">
          请在 Arrodes 桌面应用中管理模型配置。
        </p>
      )}
      {desktop && !models && (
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
              正在读取模型配置…
            </p>
          )}
        </div>
      )}

      {!!models?.length && (
        <section aria-labelledby="saved-models" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-medium" id="saved-models">
              已配置模型
            </h2>
            <Button
              disabled={showForm}
              onClick={() => {
                setEditing("new");
                setNotice("");
              }}
              size="sm"
              variant="outline"
            >
              <Plus aria-hidden="true" />
              添加模型
            </Button>
          </div>
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {models.map((model) => (
              <li key={model.id}>
                <button
                  aria-label={`编辑 ${model.modelName}`}
                  className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left enabled:cursor-pointer enabled:hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 aria-expanded:bg-muted/60"
                  disabled={showForm}
                  onClick={() => {
                    setEditing(model);
                    setNotice("");
                  }}
                  type="button"
                  aria-expanded={editingModel?.id === model.id}
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-md border bg-muted/50">
                    <Cable aria-hidden="true" className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm/5 font-medium wrap-anywhere">
                      {model.modelName}
                    </span>
                    <span className="block text-xs/4 wrap-anywhere text-muted-foreground">
                      {protocols[model.protocol].label} · {model.baseUrl}
                    </span>
                  </span>
                  <ChevronRight
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {showForm && (
        <ModelConfigForm
          key={editingModel?.id ?? "new"}
          model={editingModel}
          onCancel={models?.length ? () => setEditing(null) : undefined}
          onFinish={finish}
        />
      )}

      {notice && (
        <p className="text-xs/5 text-muted-foreground" role="status">
          {notice}
        </p>
      )}

      {desktop && <SpeechRecognitionSettings />}
    </div>
  );
}

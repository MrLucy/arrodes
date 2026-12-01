import { type SubmitEvent, useState } from "react";

import { Button } from "@/components/ui/button";

export function RecordingNameEditor({
  name,
  onCancel,
  onSave,
}: {
  name: string;
  onCancel: () => void;
  onSave: (name: string) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const nextName = String(
      new FormData(event.currentTarget).get("name") ?? "",
    ).trim();
    if (!nextName) {
      setError("请输入录音名称。");
      return;
    }
    if (nextName === name) {
      onCancel();
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onSave(nextName);
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "无法保存录音名称。");
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <div className="flex flex-wrap items-center gap-2">
        <input
          aria-describedby={error ? "recording-name-error" : undefined}
          aria-invalid={Boolean(error)}
          aria-label="录音名称"
          autoComplete="off"
          autoFocus
          className="h-8 min-w-0 flex-1 basis-32 rounded-md border border-input bg-background px-2 text-base font-medium focus-visible:border-ring focus-visible:outline-ring"
          defaultValue={name}
          name="name"
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={(event) => {
            if (
              event.key === "Escape" &&
              !event.nativeEvent.isComposing &&
              !saving
            ) {
              event.preventDefault();
              onCancel();
            }
          }}
          readOnly={saving}
        />
        <Button disabled={saving} size="sm" type="submit">
          {saving ? "保存中…" : "保存"}
        </Button>
        <Button
          disabled={saving}
          onClick={onCancel}
          size="sm"
          type="button"
          variant="ghost"
        >
          取消
        </Button>
      </div>
      {error && (
        <p
          className="mt-1 text-xs text-destructive"
          id="recording-name-error"
          role="alert"
        >
          {error}
        </p>
      )}
    </form>
  );
}

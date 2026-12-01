import { Plus } from "lucide-react";
import { type SubmitEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";

export function NewRecordingGroup({
  onCreate,
}: {
  onCreate: (name: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const name = String(
      new FormData(event.currentTarget).get("name") ?? "",
    ).trim();
    if (!name) {
      setError("请输入分组名称。");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onCreate(name);
      setOpen(false);
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "无法新建录音分组。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (saving) return;
        if (nextOpen) setError("");
        setOpen(nextOpen);
      }}
    >
      <PopoverTrigger render={<Button size="sm" variant="outline" />}>
        <Plus aria-hidden="true" data-icon="inline-start" strokeWidth={1.5} />
        新建分组
      </PopoverTrigger>
      <PopoverContent align="end" initialFocus>
        <PopoverTitle>新建录音分组</PopoverTitle>
        <form onSubmit={(event) => void submit(event)}>
          <FieldGroup className="gap-3">
            <Field data-invalid={Boolean(error)}>
              <FieldLabel htmlFor="recording-group-name">分组名称</FieldLabel>
              <input
                aria-describedby={error ? "recording-group-error" : undefined}
                aria-invalid={Boolean(error)}
                autoComplete="off"
                className="h-8 rounded-md border border-input px-2 focus-visible:border-ring focus-visible:outline-ring"
                id="recording-group-name"
                name="name"
                onChange={() => setError("")}
                readOnly={saving}
                required
              />
              {error && (
                <p className="text-xs" id="recording-group-error" role="alert">
                  {error}
                </p>
              )}
            </Field>
            <Button
              className="self-end"
              disabled={saving}
              size="sm"
              type="submit"
            >
              {saving ? "创建中…" : "创建"}
            </Button>
          </FieldGroup>
        </form>
      </PopoverContent>
    </Popover>
  );
}

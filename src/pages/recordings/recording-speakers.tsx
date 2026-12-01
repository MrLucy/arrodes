import { Dialog } from "@base-ui/react/dialog";
import { invoke } from "@tauri-apps/api/core";
import { Pencil, X } from "lucide-react";
import { type FormEvent, useState } from "react";

import { Button } from "@/components/ui/button";

import { type Recording, recordingSpeakerName } from "./recording";

export function RecordingSpeakers({
  recording,
  speakerIds,
}: {
  recording: Recording;
  speakerIds: number[];
}) {
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("");

  async function rename(event: FormEvent<HTMLFormElement>, speakerId: number) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = String(new FormData(form).get("name") ?? "").trim();
    setSaving(true);
    setFeedback("");
    try {
      await invoke("rename_recording_speaker", {
        id: recording.id,
        speakerId,
        name,
      });
    } catch (error) {
      setFeedback(typeof error === "string" ? error : "无法保存说话人名称。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog.Root>
      <Dialog.Trigger render={<Button size="xs" variant="outline" />}>
        <Pencil aria-hidden="true" data-icon="inline-start" />
        编辑说话人
      </Dialog.Trigger>
      <Dialog.Portal keepMounted>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/55 motion-safe:transition-opacity motion-safe:duration-200 motion-safe:data-ending-style:opacity-0 motion-safe:data-starting-style:opacity-0" />
        <Dialog.Popup className="fixed inset-y-0 right-0 z-50 flex w-[calc(100%-2rem)] max-w-sm flex-col border-l border-border bg-background text-foreground shadow-xl outline-none motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out motion-safe:data-ending-style:translate-x-full motion-safe:data-starting-style:translate-x-full">
          <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border p-4">
            <div className="space-y-1">
              <Dialog.Title className="text-base font-semibold">
                编辑说话人
              </Dialog.Title>
              <Dialog.Description className="text-xs text-muted-foreground">
                留空可恢复默认名称。
              </Dialog.Description>
            </div>
            <Dialog.Close
              aria-label="关闭说话人编辑"
              render={<Button size="icon-sm" variant="ghost" />}
            >
              <X aria-hidden="true" />
            </Dialog.Close>
          </header>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
            {speakerIds.map((speakerId) => (
              <form
                className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2"
                key={speakerId}
                onSubmit={(event) => void rename(event, speakerId)}
              >
                <label
                  className="text-xs"
                  htmlFor={`speaker-name-${speakerId}`}
                >
                  说话人 {speakerId + 1}
                </label>
                <input
                  autoComplete="off"
                  className="h-7 min-w-0 rounded-md border border-input bg-background px-2 text-xs focus-visible:outline-2"
                  defaultValue={recording.speakerNames?.[speakerId] ?? ""}
                  id={`speaker-name-${speakerId}`}
                  maxLength={40}
                  name="name"
                  placeholder={recordingSpeakerName(recording, speakerId)}
                  key={recording.speakerNames?.[speakerId] ?? ""}
                />
                <Button
                  disabled={saving}
                  size="sm"
                  type="submit"
                  variant="outline"
                >
                  保存
                </Button>
              </form>
            ))}
            {feedback && (
              <p className="text-xs text-destructive" role="alert">
                {feedback}
              </p>
            )}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

import { invoke } from "@tauri-apps/api/core";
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
    <details className="recording-speakers">
      <summary>编辑说话人</summary>
      <div className="grid gap-1.5 pt-2">
        <p className="text-xs text-muted-foreground">留空可恢复默认名称。</p>
        {speakerIds.map((speakerId) => (
          <form
            className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2"
            key={speakerId}
            onSubmit={(event) => void rename(event, speakerId)}
          >
            <label className="text-xs" htmlFor={`speaker-name-${speakerId}`}>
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
            <Button disabled={saving} size="xs" type="submit" variant="outline">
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
    </details>
  );
}

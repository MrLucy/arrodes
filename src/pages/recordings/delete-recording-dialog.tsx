import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useState } from "react";

import { Button } from "@/components/ui/button";

import { type Recording, recordingName } from "./recording";

export function DeleteRecordingDialog({
  onClose,
  onDelete,
  recording,
}: {
  onClose: () => void;
  onDelete: () => Promise<void>;
  recording: Recording;
}) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  async function confirmDelete() {
    setDeleting(true);
    setError("");
    try {
      await onDelete();
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "无法删除录音。");
      setDeleting(false);
    }
  }

  return (
    <AlertDialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !deleting) onClose();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-40 bg-overlay/60" />
        <AlertDialog.Popup className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm -translate-1/2 overflow-y-auto rounded-lg border border-border-strong bg-popover p-5 text-popover-foreground outline-none">
          <AlertDialog.Title className="text-base font-semibold">
            删除录音？
          </AlertDialog.Title>
          <AlertDialog.Description className="mt-1 text-sm wrap-anywhere text-muted-foreground">
            「{recordingName(recording)}」的音频和转写将永久删除。
          </AlertDialog.Description>
          {error && (
            <p
              className="mt-2 text-sm wrap-anywhere text-destructive"
              role="alert"
            >
              {error}
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Close
              render={<Button disabled={deleting} variant="outline" />}
            >
              取消
            </AlertDialog.Close>
            <Button
              disabled={deleting}
              onClick={() => void confirmDelete()}
              variant="destructive"
            >
              {deleting ? "正在删除…" : "删除"}
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

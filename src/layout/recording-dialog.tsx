import { Dialog } from "@base-ui/react/dialog";
import { listen } from "@tauri-apps/api/event";
import { type Ref, useEffect, useImperativeHandle, useState } from "react";

import { Button } from "@/components/ui/button";
import VoicePanel from "@/top-panel/voice-panel";

export function RecordingDialog({ ref }: { ref: Ref<{ start: () => void }> }) {
  const [open, setOpen] = useState(false);
  const [recordingRequest, setRecordingRequest] = useState<{
    startOnly: boolean;
  }>();
  const [closeBlocked, setCloseBlocked] = useState(false);

  useImperativeHandle(
    ref,
    () => ({
      start() {
        setOpen(true);
        setRecordingRequest({ startOnly: true });
      },
    }),
    [],
  );

  useEffect(() => {
    let active = true;
    const subscription = listen(
      "recording:requested",
      () => {
        if (!active) return;
        setOpen(true);
        setRecordingRequest({ startOnly: false });
      },
      { target: "main" },
    );
    void subscription.catch(console.error);
    return () => {
      active = false;
      void subscription.then((unlisten) => unlisten()).catch(console.error);
    };
  }, []);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen, details) => {
        if (!nextOpen && closeBlocked) details.cancel();
        else setOpen(nextOpen);
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-overlay/60" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm -translate-1/2 overflow-y-auto rounded-lg border border-border-strong bg-popover p-5 text-popover-foreground outline-none">
          <Dialog.Title className="text-base font-semibold">录音</Dialog.Title>
          <VoicePanel
            recordingRequest={recordingRequest}
            onCloseBlockedChange={setCloseBlocked}
            onRequestClose={() => setOpen(false)}
          />
          <div className="mt-3 flex justify-end">
            <Dialog.Close
              disabled={closeBlocked}
              render={<Button size="sm" variant="outline" />}
            >
              关闭
            </Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

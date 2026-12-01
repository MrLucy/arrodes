import { AlertDialog } from "@base-ui/react/alert-dialog";

import { Button } from "@/components/ui/button";

import { type GalleryPhoto } from "./photos";

type PhotoDialogProps = {
  photo: GalleryPhoto;
  onClose: () => void;
};

const backdrop = "fixed inset-0 z-40 bg-black/55";
const popup =
  "fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm -translate-1/2 overflow-y-auto rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-xl outline-none";

export function DeletePhotoDialog({
  photo,
  onClose,
  onDelete,
}: PhotoDialogProps & { onDelete: () => void }) {
  return (
    <AlertDialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={backdrop} />
        <AlertDialog.Popup className={popup} finalFocus={false}>
          <AlertDialog.Title className="text-base font-semibold">
            删除图片？
          </AlertDialog.Title>
          <AlertDialog.Description className="mt-1 text-sm text-muted-foreground">
            将「{photo.title}」从画廊移除。
          </AlertDialog.Description>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Close render={<Button variant="outline" />}>
              取消
            </AlertDialog.Close>
            <Button onClick={onDelete} variant="destructive">
              删除
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

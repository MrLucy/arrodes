import { AlertDialog } from "@base-ui/react/alert-dialog";

import { Button } from "@/components/ui/button";

import { type GalleryPhoto } from "./photos";

type DeletePhotosDialogProps = {
  deleting: boolean;
  photos: readonly GalleryPhoto[];
  onClose: () => void;
  onDelete: () => void;
};

const backdrop = "fixed inset-0 z-40 bg-black/55";
const popup =
  "fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm -translate-1/2 overflow-y-auto rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-xl outline-none";

export function DeletePhotosDialog({
  deleting,
  photos,
  onClose,
  onDelete,
}: DeletePhotosDialogProps) {
  return (
    <AlertDialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !deleting) onClose();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={backdrop} />
        <AlertDialog.Popup className={popup} finalFocus={false}>
          <AlertDialog.Title className="text-base font-semibold">
            {photos.length === 1 ? "删除图片？" : "删除所选图片？"}
          </AlertDialog.Title>
          <AlertDialog.Description className="mt-1 text-sm text-muted-foreground">
            {photos.length === 1
              ? `将「${photos[0].title}」从画廊移除。`
              : `将所选的 ${photos.length} 张图片从画廊移除。`}
            应用数据目录中的图片文件也会永久删除。
          </AlertDialog.Description>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Close
              render={<Button disabled={deleting} variant="outline" />}
            >
              取消
            </AlertDialog.Close>
            <Button
              disabled={deleting}
              onClick={onDelete}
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

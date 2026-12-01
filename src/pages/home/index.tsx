import { useId } from "react";

import { Button } from "@/components/ui/button";
import { supportsNotchPanel, useNotchPanelToggle } from "@/lib/notch-panel";
import TopUploadFilePanel from "@/top-panel/upload-file";

export function HomePage() {
  const { content, pending, error, toggle } = useNotchPanelToggle();
  const dragHintId = useId();

  return (
    <section className="flex flex-col gap-3 px-3 text-center sm:px-6">
      <h1 className="text-4xl font-semibold tracking-tight">Arrodes</h1>
      <p className="text-sm text-muted-foreground">桌面应用已就绪。</p>
      {supportsNotchPanel && (
        <div className="flex flex-col items-center gap-2">
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              aria-describedby={dragHintId}
              disabled={pending}
              onClick={() => void toggle("upload-file")}
            >
              {content === "upload-file" ? "收起刘海面板" : "展开刘海面板"}
            </Button>
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => void toggle("voice")}
            >
              {content === "voice" ? "收起录音面板" : "打开录音面板"}
            </Button>
          </div>
          <p id={dragHintId} className="text-sm text-muted-foreground">
            也可以把文件拖到屏幕顶部中央。
          </p>
        </div>
      )}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <TopUploadFilePanel />
    </section>
  );
}

import { invoke } from "@tauri-apps/api/core";
import { cn } from "cn";
import { Fragment, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Field, FieldGroup } from "@/components/ui/field";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { supportsNotchPanel } from "@/lib/notch-panel";
import { supportsWindowsRecording } from "@/lib/recording-shortcut";

import { SettingsPage } from "../settings-page";
import { useShortcutRecorder } from "./use-shortcut-recorder";

const supportsShortcut = supportsNotchPanel || supportsWindowsRecording;
const defaultShortcut = supportsNotchPanel ? "Cmd+E" : "Alt+E";

type RecordingShortcut = {
  shortcut: string;
  defaultShortcut: string;
  registrationError: string | null;
  inputMonitoringNeeded: boolean;
};

function ShortcutKeys({ labels }: { labels: string[] }) {
  return (
    <KbdGroup aria-label={labels.join("+")} role="group">
      {labels.map((key, index) => (
        <Fragment key={key}>
          {index > 0 && <span aria-hidden="true">+</span>}
          <Kbd>{key}</Kbd>
        </Fragment>
      ))}
    </KbdGroup>
  );
}

export function ShortcutsPage() {
  const [settings, setSettings] = useState<RecordingShortcut>();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showInputMonitoringHint, setShowInputMonitoringHint] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!supportsShortcut) return;
    let active = true;
    function refresh() {
      void invoke<RecordingShortcut>("get_recording_shortcut")
        .then((value) => {
          if (active) setSettings(value);
        })
        .catch((reason: unknown) => {
          if (active) {
            setError(typeof reason === "string" ? reason : "无法读取快捷键。");
          }
        });
    }
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
    };
  }, []);

  const recorder = useShortcutRecorder({
    active: editing,
    onCapture: (shortcut) => {
      if (!saving) void save(shortcut);
    },
    onCancel: stopEditing,
  });

  async function save(shortcut: string) {
    setSaving(true);
    setNotice("");
    setError("");
    try {
      const value = await invoke<RecordingShortcut>("set_recording_shortcut", {
        shortcut,
      });
      setSettings(value);
      recorder.reset();
      setEditing(false);
      setNotice(`已启用 ${value.shortcut}。`);
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "无法保存快捷键。");
    } finally {
      setSaving(false);
    }
  }

  async function allowInputMonitoring() {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const value = await invoke<RecordingShortcut>(
        "allow_recording_shortcut_input_monitoring",
      );
      setSettings(value);
      setShowInputMonitoringHint(value.inputMonitoringNeeded);
      if (!value.inputMonitoringNeeded) setNotice("已启用跨应用按键检测。");
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "无法打开输入监听设置。");
    } finally {
      setSaving(false);
    }
  }

  function startEditing() {
    recorder.reset();
    setError("");
    setNotice("");
    setEditing(true);
  }

  function stopEditing() {
    recorder.reset();
    setEditing(false);
    setError("");
  }

  const shortcut = settings?.shortcut ?? defaultShortcut;
  const problem = error || recorder.hint;

  return (
    <SettingsPage description="管理应用的全局快捷键。" title="快捷键">
      <section
        aria-labelledby="recording-shortcuts-heading"
        className="flex flex-col gap-2"
      >
        <h2 className="text-sm font-medium" id="recording-shortcuts-heading">
          录音
        </h2>
        <div className="settings-card">
          <FieldGroup>
            <Field className="settings-card-row" orientation="horizontal">
              <div>
                <p
                  className="text-sm/5 font-medium"
                  id="recording-shortcut-label"
                >
                  开始录音
                </p>
                <p
                  className="text-xs/4 text-muted-foreground"
                  id="recording-shortcut-help"
                >
                  {!supportsShortcut
                    ? "此快捷键可在 macOS 和 Windows 桌面应用中设置。"
                    : editing
                      ? "直接按下组合键即可设置，按 Esc 取消。"
                      : "按一次开始录音，再按一次停止并收起面板。"}
                </p>
              </div>
              <div className="flex min-w-0 flex-col gap-2 @min-[32rem]/settings:text-right">
                <div className="flex flex-wrap items-center gap-2 @min-[32rem]/settings:justify-end">
                  {editing ? (
                    <>
                      <div
                        aria-describedby="recording-shortcut-help"
                        aria-labelledby="recording-shortcut-label"
                        aria-live="polite"
                        className={cn(
                          "flex h-8 min-w-36 items-center justify-center rounded-md border bg-background px-2 font-mono text-sm",
                          problem
                            ? "border-destructive text-destructive"
                            : "border-input",
                          !saving && !problem && !recorder.held.length
                            ? "text-muted-foreground"
                            : null,
                        )}
                        id="recording-shortcut"
                        role="status"
                      >
                        {saving
                          ? "正在保存…"
                          : recorder.held.length
                            ? `${recorder.held.join("+")} + …`
                            : "按下组合键…"}
                      </div>
                      <Button
                        disabled={saving}
                        onClick={stopEditing}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        取消
                      </Button>
                    </>
                  ) : (
                    <>
                      <ShortcutKeys labels={shortcut.split("+")} />
                      <Button
                        disabled={
                          !settings ||
                          saving ||
                          (settings.shortcut === settings.defaultShortcut &&
                            !settings.registrationError)
                        }
                        onClick={() => {
                          if (settings) void save(settings.defaultShortcut);
                        }}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        恢复默认
                      </Button>
                      <Button
                        disabled={!settings || saving}
                        onClick={startEditing}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        更改
                      </Button>
                    </>
                  )}
                </div>
                {!editing && settings?.inputMonitoringNeeded && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 @min-[32rem]/settings:justify-end">
                    <p className="text-xs/4 text-muted-foreground">
                      {showInputMonitoringHint
                        ? "在系统设置中打开 Arrodes 的开关，然后返回应用。"
                        : "若输入法拦截组合键，可开启输入监听以在其他应用中触发。"}
                    </p>
                    <Button
                      disabled={saving}
                      onClick={() => void allowInputMonitoring()}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      允许输入监听
                    </Button>
                  </div>
                )}
                {(problem || settings?.registrationError) && (
                  <p
                    className="text-sm/5 wrap-anywhere text-destructive"
                    role="alert"
                  >
                    {problem || settings?.registrationError}
                  </p>
                )}
                {notice && (
                  <p className="text-sm/5" role="status">
                    {notice}
                  </p>
                )}
              </div>
            </Field>
          </FieldGroup>
        </div>
      </section>
    </SettingsPage>
  );
}

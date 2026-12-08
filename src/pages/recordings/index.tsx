import "./recordings.css";

import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AudioLines, LoaderCircle, Mic } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation, useSearchParams } from "react-router";

import { Button } from "@/components/ui/button";
import { supportsNotchPanel, useNotchPanelToggle } from "@/lib/notch-panel";
import {
  forgetWorkspaceJump,
  useRememberWorkspaceJump,
  workspaceRoute,
} from "@/lib/workspace-navigation";

import { DeleteRecordingDialog } from "./delete-recording-dialog";
import { NewRecordingGroup } from "./new-recording-group";
import {
  type Recording,
  type RecordingLibrary,
  recordingName,
} from "./recording";
import { RecordingDetail } from "./recording-detail";
import { RecordingsLibrary } from "./recordings-library";

export function RecordingsPage() {
  const desktop = isTauri();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const linkedId = Number(searchParams.get("id")) || undefined;
  const { content, pending, error: panelError, toggle } = useNotchPanelToggle();
  const [library, setLibrary] = useState<RecordingLibrary>();
  const [collapsedGroups, setCollapsedGroups] = useState(
    () => new Set<number | null>(),
  );
  const [selectedId, setSelectedId] = useState<number | undefined>(linkedId);
  const [renameTarget, setRenameTarget] = useState<{ id: number }>();
  const [deleteTarget, setDeleteTarget] = useState<Recording>();
  const [deleteWarning, setDeleteWarning] = useState("");
  const [speakerTranscriptionConfigured, setSpeakerTranscriptionConfigured] =
    useState(false);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (linkedId === undefined) return;
    const task = window.setTimeout(() => {
      setSelectedId(linkedId);
      setRenameTarget(undefined);
    }, 0);
    return () => window.clearTimeout(task);
  }, [linkedId, location.key]);

  useEffect(() => {
    if (!desktop) return;
    let disposed = false;
    let request = 0;

    async function refresh() {
      const current = ++request;
      try {
        const [result, speakerConfig] = await Promise.all([
          invoke<RecordingLibrary>("get_recording_library"),
          invoke<{ hasApiKey: boolean }>("get_qwen_asr_config").catch(
            () => undefined,
          ),
        ]);
        if (disposed || current !== request) return;
        setLibrary(result);
        setSpeakerTranscriptionConfigured(speakerConfig?.hasApiKey ?? false);
        setLoadError("");
      } catch (reason) {
        if (disposed || current !== request) return;
        setLoadError(typeof reason === "string" ? reason : "无法读取录音。");
      }
    }

    const subscription = listen("recordings-changed", () => void refresh(), {
      target: "main",
    });
    void subscription.then(refresh, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      disposed = true;
      window.removeEventListener("focus", refresh);
      void subscription
        .then(
          (unlisten) => unlisten(),
          () => {},
        )
        .catch(console.error);
    };
  }, [desktop, reload]);

  const recordings = library?.recordings;
  const selected =
    recordings?.find((recording) => recording.id === selectedId) ??
    recordings?.[0];
  useRememberWorkspaceJump(
    "recording",
    selected ? workspaceRoute("/recordings", { id: selected.id }) : undefined,
    selected ? recordingName(selected) : undefined,
  );

  function startRename(id: number) {
    setSelectedId(id);
    setRenameTarget((current) => (current?.id === id ? current : { id }));
  }

  function startDelete(recording: Recording) {
    setDeleteWarning("");
    setDeleteTarget(recording);
  }

  async function deleteRecording(id: number) {
    const warning = await invoke<string | null>("delete_recording", { id });
    forgetWorkspaceJump(workspaceRoute("/recordings", { id }));
    setLibrary(
      (current) =>
        current && {
          ...current,
          recordings: current.recordings.filter(
            (recording) => recording.id !== id,
          ),
        },
    );
    setSelectedId((current) => (current === id ? undefined : current));
    setRenameTarget((current) => (current?.id === id ? undefined : current));
    setDeleteWarning(warning ?? "");
    setDeleteTarget(undefined);
    setReload((count) => count + 1);
  }

  async function renameRecording(name: string) {
    const target = renameTarget;
    if (!target) return;
    const savedName = await invoke<string>("rename_recording", {
      id: target.id,
      name,
    });
    setLibrary(
      (current) =>
        current && {
          ...current,
          recordings: current.recordings.map((recording) =>
            recording.id === target.id
              ? { ...recording, name: savedName }
              : recording,
          ),
        },
    );
    setRenameTarget((current) => (current === target ? undefined : current));
  }

  function changeGroupOpen(groupId: number | null, open: boolean) {
    setCollapsedGroups((current) => {
      if (current.has(groupId) === !open) return current;
      const next = new Set(current);
      if (open) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }

  async function moveRecording(id: number, groupId: number | null) {
    setSelectedId(id);
    await invoke("move_recording_to_group", { id, groupId });
    changeGroupOpen(groupId, true);
  }

  async function renameGroup(groupId: number | null, name: string) {
    const savedName = await invoke<string>("rename_recording_group", {
      groupId,
      name,
    });
    setLibrary((current) => {
      if (!current) return current;
      if (groupId === null) return { ...current, ungroupedName: savedName };
      return {
        ...current,
        groups: current.groups.map((group) =>
          group.id === groupId ? { ...group, name: savedName } : group,
        ),
      };
    });
  }

  return (
    <main className="recordings-page">
      <header
        className="media-page-header recordings-header"
        data-tauri-drag-region
      >
        <h1>录音</h1>
        {(library || supportsNotchPanel) && (
          <div className="recordings-header-actions">
            {library && (
              <NewRecordingGroup
                onCreate={(name) => invoke("create_recording_group", { name })}
              />
            )}
            {supportsNotchPanel && (
              <Button
                disabled={pending}
                onClick={() => void toggle("voice")}
                size="sm"
                type="button"
                variant="outline"
              >
                <Mic
                  aria-hidden="true"
                  data-icon="inline-start"
                  strokeWidth={1.5}
                />
                {content === "voice" ? "收起录音面板" : "新录音"}
              </Button>
            )}
          </div>
        )}
      </header>
      {panelError && (
        <p className="recordings-error" role="alert">
          {panelError}
        </p>
      )}
      {deleteWarning && (
        <p className="recordings-error" role="alert">
          {deleteWarning}
        </p>
      )}
      {loadError && (
        <div className="recordings-error" role="alert">
          <span>{loadError}</span>
          <Button
            onClick={() => setReload((count) => count + 1)}
            size="sm"
            variant="outline"
          >
            重新加载
          </Button>
        </div>
      )}
      <div className="recordings-workspace">
        <RecordingsLibrary
          collapsedGroups={collapsedGroups}
          library={library}
          onDeleteRecording={startDelete}
          onGroupOpenChange={changeGroupOpen}
          onRenameGroup={renameGroup}
          onRenameRecording={startRename}
          onSelectRecording={(id) => {
            setSelectedId(id);
            if (renameTarget?.id !== id) setRenameTarget(undefined);
          }}
          selectedId={selected?.id}
          status={
            !desktop
              ? "请在 Arrodes 桌面应用中查看"
              : loadError
                ? "加载失败"
                : "正在加载…"
          }
        />
        {selected && library ? (
          <RecordingDetail
            key={selected.id}
            groups={library.groups}
            onCancelRename={() => setRenameTarget(undefined)}
            onDelete={() => startDelete(selected)}
            onMoveToGroup={(groupId) => moveRecording(selected.id, groupId)}
            onRename={renameRecording}
            onStartRename={() => startRename(selected.id)}
            recording={selected}
            searchTerm={
              linkedId === selected.id ? searchParams.get("match") : null
            }
            searchRequest={location.key}
            renaming={renameTarget?.id === selected.id}
            speakerTranscriptionConfigured={speakerTranscriptionConfigured}
            ungroupedName={library.ungroupedName}
          />
        ) : (
          <section className="recordings-blank" aria-label="录音详情">
            <span className="recordings-blank-icon">
              {!recordings && desktop && !loadError ? (
                <LoaderCircle
                  className="motion-safe:animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <AudioLines size={20} strokeWidth={1.5} aria-hidden="true" />
              )}
            </span>
            <h2>
              {recordings
                ? "还没有录音"
                : loadError
                  ? "无法加载录音"
                  : desktop
                    ? "正在打开录音库"
                    : "录音库"}
            </h2>
            {recordings && supportsNotchPanel && (
              <p>点击「新录音」，在屏幕顶部开始录制</p>
            )}
          </section>
        )}
      </div>
      {deleteTarget && (
        <DeleteRecordingDialog
          onClose={() => setDeleteTarget(undefined)}
          onDelete={() => deleteRecording(deleteTarget.id)}
          recording={deleteTarget}
        />
      )}
    </main>
  );
}

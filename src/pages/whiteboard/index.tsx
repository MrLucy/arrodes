import { loadFromBlob, serializeAsJSON } from "@excalidraw/excalidraw";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Plus, Presentation } from "lucide-react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import {
  useBeforeUnload,
  useBlocker,
  useLocation,
  useSearchParams,
} from "react-router";

import { Button } from "@/components/ui/button";
import {
  useRememberWorkspaceJump,
  workspaceRoute,
} from "@/lib/workspace-navigation";

import { WhiteboardControls, WhiteboardMenuList } from "./controls";
import { WhiteboardEditor } from "./editor";
import { WhiteboardFullscreenButton } from "./toolbar-actions";
import { useWhiteboardFullscreen } from "./use-whiteboard-fullscreen";
import { useWhiteboardSave } from "./use-whiteboard-save";
import {
  createWhiteboard,
  getWhiteboard,
  listWhiteboards,
  type Whiteboard,
  whiteboardError,
  type WhiteboardSummary,
} from "./whiteboard-api";

async function loadEditor(board: Whiteboard) {
  const initialData = await loadFromBlob(
    new Blob([board.scene], { type: "application/json" }),
    null,
    null,
  );
  return { id: board.id, initialData };
}

export function WhiteboardPage() {
  const desktop = isTauri();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const linkedBoardId = searchParams.get("id");
  const [boards, setBoards] = useState<WhiteboardSummary[]>([]);
  const [editor, setEditor] = useState<Awaited<
    ReturnType<typeof loadEditor>
  > | null>(null);
  const [loading, setLoading] = useState(desktop);
  const [changingBoard, setChangingBoard] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const switching = useRef(false);
  const canvasSection = useRef<HTMLElement>(null);
  const fullscreen = useWhiteboardFullscreen();

  const remember = useCallback((board: WhiteboardSummary) => {
    setBoards((current) => [
      board,
      ...current.filter((item) => item.id !== board.id),
    ]);
  }, []);
  const {
    begin,
    changeScene,
    flush,
    hasPending,
    rename,
    saveError,
    saving,
    title,
  } = useWhiteboardSave(remember);
  const blocker = useBlocker(hasPending);
  const followedLocation = useRef<string>(undefined);
  useRememberWorkspaceJump(
    "whiteboard",
    editor ? workspaceRoute("/whiteboard", { id: editor.id }) : undefined,
    boards.find((board) => board.id === editor?.id)?.title,
  );
  const initialBoardId = useEffectEvent(() => linkedBoardId);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    async function initialize() {
      try {
        const items = await listWhiteboards();
        if (!active) return;
        setBoards(items);
        if (items.length === 0) return;
        const board = await getWhiteboard(initialBoardId() ?? items[0].id);
        const loadedEditor = await loadEditor(board);
        if (!active) return;
        begin(board);
        setEditor(loadedEditor);
      } catch (reason) {
        if (active) setError(whiteboardError(reason));
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => {
      active = false;
    };
  }, [begin, desktop, reload]);

  useEffect(() => {
    if (blocker.state !== "blocked") return;
    let active = true;
    void flush().then((saved) => {
      if (!active) return;
      if (saved) blocker.proceed();
      else blocker.reset();
    });
    return () => {
      active = false;
    };
  }, [blocker, flush]);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    let stopListening: (() => void) | undefined;
    void getCurrentWindow()
      .onCloseRequested(async (event) => {
        if (!(await flush())) event.preventDefault();
      })
      .then((unlisten) => {
        if (active) stopListening = unlisten;
        else unlisten();
      })
      .catch(console.error);
    return () => {
      active = false;
      stopListening?.();
    };
  }, [desktop, flush]);

  useBeforeUnload(
    useCallback(
      (event) => {
        if (!hasPending()) return;
        event.preventDefault();
        event.returnValue = "";
      },
      [hasPending],
    ),
  );

  async function switchBoard(loadBoard: () => Promise<Whiteboard>) {
    if (loading || switching.current) return;
    switching.current = true;
    setChangingBoard(true);
    setError("");
    try {
      if (!(await flush())) return;
      const board = await loadBoard();
      const loadedEditor = await loadEditor(board);
      begin(board);
      setEditor(loadedEditor);
    } catch (reason) {
      setError(whiteboardError(reason));
    } finally {
      switching.current = false;
      setChangingBoard(false);
    }
  }

  const followLink = useEffectEvent((id: string) => {
    if (id !== editor?.id) void switchBoard(() => getWhiteboard(id));
  });

  useEffect(() => {
    if (
      !desktop ||
      loading ||
      changingBoard ||
      !linkedBoardId ||
      followedLocation.current === location.key
    )
      return;
    const task = window.setTimeout(() => {
      followedLocation.current = location.key;
      followLink(linkedBoardId);
    }, 0);
    return () => window.clearTimeout(task);
  }, [changingBoard, desktop, linkedBoardId, loading, location.key]);

  function create() {
    void switchBoard(async () => {
      const board = await createWhiteboard(
        serializeAsJSON([], {}, {}, "local"),
      );
      remember(board);
      return board;
    });
  }

  function retryLoad() {
    setError("");
    setLoading(true);
    setReload((value) => value + 1);
  }

  return (
    <section
      aria-label="白板"
      className="whiteboard-editor relative size-full min-h-0 overflow-hidden"
      data-empty={!editor || undefined}
      data-whiteboard-fullscreen={fullscreen.active || undefined}
      data-has-boards={boards.length > 0 || undefined}
      inert={editor !== null && changingBoard}
      ref={canvasSection}
    >
      <WhiteboardEditor
        boardList={
          boards.length > 0 ? (
            <WhiteboardMenuList
              activeId={editor?.id}
              boards={boards}
              busy={loading || changingBoard}
              onSelect={(id) => {
                if (id !== editor?.id)
                  void switchBoard(() => getWhiteboard(id));
              }}
            />
          ) : undefined
        }
        canvasSection={canvasSection}
        controls={
          boards.length > 0 ? (
            <WhiteboardControls
              activeId={editor?.id}
              busy={!desktop || loading || changingBoard}
              error={error || fullscreen.error}
              onCreate={create}
              onRename={rename}
              onRetrySave={() => void flush()}
              saveError={saveError}
              saving={saving}
              title={title}
            />
          ) : undefined
        }
        fullscreenButton={
          editor ? (
            <WhiteboardFullscreenButton
              active={fullscreen.active}
              busy={fullscreen.busy || changingBoard}
              onToggle={fullscreen.toggle}
            />
          ) : undefined
        }
        initialData={editor?.initialData}
        key={editor?.id ?? "empty"}
        name={title}
        onSceneChange={(scene) => {
          if (editor) changeScene(editor.id, scene);
        }}
        welcome={
          !editor && (
            <div className="flex max-w-sm flex-col items-center gap-3 px-4 text-center">
              {loading || changingBoard ? (
                <p className="text-sm text-muted-foreground" role="status">
                  {changingBoard ? "正在打开白板…" : "正在加载白板…"}
                </p>
              ) : error ? (
                <>
                  <p className="text-sm text-destructive" role="alert">
                    {error}
                  </p>
                  <Button
                    className="pointer-events-auto"
                    onClick={retryLoad}
                    variant="outline"
                  >
                    重试
                  </Button>
                </>
              ) : desktop ? (
                <>
                  <Presentation
                    aria-hidden="true"
                    className="size-8 stroke-[1.5] text-muted-foreground"
                  />
                  <Button className="pointer-events-auto" onClick={create}>
                    <Plus aria-hidden="true" />
                    新建白板
                  </Button>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">
                  请在桌面应用中打开白板。
                </p>
              )}
            </div>
          )
        }
      />
    </section>
  );
}

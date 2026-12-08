import "@excalidraw/excalidraw/index.css";
import "./whiteboard.css";

import {
  Excalidraw,
  Footer,
  MainMenu,
  serializeAsJSON,
  WelcomeScreen,
} from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useCallback,
  useRef,
} from "react";
import { useNavigate } from "react-router";

import { getTheme } from "@/lib/theme";

import { WhiteboardAIDrawing } from "./ai-drawing";
import {
  useWhiteboardContent,
  whiteboardContentRef,
  whiteboardContentRoute,
} from "./content";
import { WhiteboardContentCard } from "./content-card";
import { WhiteboardContentPicker } from "./content-picker";
import { WhiteboardContextMenu } from "./context-menu";
import { WhiteboardToolbarActions } from "./toolbar-actions";
import { useWhiteboardContextMenu } from "./use-whiteboard-context-menu";

type EditorProps = ComponentProps<typeof Excalidraw>;
type SceneChange = NonNullable<EditorProps["onChange"]>;

// Excalidraw resolves its fonts independently of the bundled JS and CSS.
Object.assign(window, {
  EXCALIDRAW_ASSET_PATH: new URL(
    `${import.meta.env.BASE_URL}excalidraw/`,
    window.location.href,
  ).href,
});

const uiOptions: EditorProps["UIOptions"] = {
  canvasActions: {
    loadScene: false,
    saveToActiveFile: false,
    toggleTheme: false,
  },
};

export function WhiteboardEditor({
  boardList,
  canvasSection,
  controls,
  fullscreenButton,
  initialData,
  name,
  onSceneChange,
  welcome,
}: {
  boardList?: ReactElement;
  canvasSection: RefObject<HTMLElement | null>;
  controls?: ReactElement;
  fullscreenButton?: ReactElement;
  initialData: EditorProps["initialData"];
  name: string;
  onSceneChange: (scene: () => string) => void;
  welcome: ReactNode;
}) {
  const contextMenu = useWhiteboardContextMenu(canvasSection);
  const library = useWhiteboardContent();
  const navigate = useNavigate();
  const editor = useRef<ExcalidrawImperativeAPI | null>(null);
  const attachContextMenu = contextMenu.attach;
  const attach = useCallback(
    (api: ExcalidrawImperativeAPI) => {
      editor.current = api;
      attachContextMenu(api);
    },
    [attachContextMenu],
  );
  const lastChange = useRef<Parameters<SceneChange> | null>(null);
  const lastElements = useRef<string[]>([]);

  const handleChange: SceneChange = (elements, appState, files) => {
    if (appState.isLoading) return;
    contextMenu.sync(appState.contextMenu);
    const previous = lastChange.current;
    const unchanged =
      previous &&
      elements.length === lastElements.current.length &&
      elements.every(
        (element, index) => elementKey(element) === lastElements.current[index],
      ) &&
      appState.viewBackgroundColor === previous[1].viewBackgroundColor &&
      appState.gridSize === previous[1].gridSize &&
      appState.gridStep === previous[1].gridStep &&
      appState.gridModeEnabled === previous[1].gridModeEnabled &&
      files === previous[2];

    lastChange.current = [elements, appState, files];
    if (!unchanged) lastElements.current = elements.map(elementKey);
    if (!previous && elements.some((element) => !element.isDeleted)) {
      editor.current?.scrollToContent(undefined, {
        fitToContent: true,
        viewportZoomFactor: 0.9,
      });
    }
    if (previous && !unchanged) {
      onSceneChange(() =>
        serializeAsJSON(
          elements.filter((element) => !element.isDeleted),
          appState,
          files,
          "local",
        ),
      );
    }
  };

  return (
    <>
      <Excalidraw
        excalidrawAPI={attach}
        initialData={initialData}
        langCode="zh-CN"
        name={name}
        onChange={handleChange}
        onLinkOpen={(element, event) => {
          const reference = whiteboardContentRef(element.link);
          if (!reference) return;
          event.preventDefault();
          void navigate(whiteboardContentRoute(reference));
        }}
        renderEmbeddable={(
          element,
          { activeEmbeddable, selectedElementIds },
        ) => {
          const reference = whiteboardContentRef(element.link);
          return (
            reference && (
              <WhiteboardContentCard
                active={
                  activeEmbeddable?.state === "active" &&
                  activeEmbeddable.element.id === element.id
                }
                contentRef={reference}
                key={element.link}
                library={library}
                onReveal={() => editor.current?.scrollToContent(element)}
                selected={
                  selectedElementIds[element.id] &&
                  Object.keys(selectedElementIds).length === 1
                }
              />
            )
          );
        }}
        renderTopRightUI={(isMobile, appState) => (
          <>
            {fullscreenButton && (
              <WhiteboardToolbarActions canvasSection={canvasSection}>
                {!appState.viewModeEnabled && (
                  <>
                    <WhiteboardContentPicker
                      editor={editor}
                      library={library}
                    />
                    <WhiteboardAIDrawing editor={editor} />
                  </>
                )}
                {fullscreenButton}
              </WhiteboardToolbarActions>
            )}
            {isMobile && controls && (
              <div className="whiteboard-compact-controls">{controls}</div>
            )}
          </>
        )}
        theme={getTheme()}
        UIOptions={uiOptions}
        validateEmbeddable={(link) => whiteboardContentRef(link) !== null}
      >
        <MainMenu>
          <MainMenu.DefaultItems.Export />
          <MainMenu.DefaultItems.SaveAsImage />
          {boardList && (
            <>
              <MainMenu.Separator />
              {boardList}
            </>
          )}
          <MainMenu.Separator />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
        </MainMenu>
        {controls && <Footer>{controls}</Footer>}
        {welcome && (
          <WelcomeScreen>
            <WelcomeScreen.Center>{welcome}</WelcomeScreen.Center>
          </WelcomeScreen>
        )}
      </Excalidraw>
      {contextMenu.menu && (
        <WhiteboardContextMenu
          menu={contextMenu.menu}
          onDismiss={contextMenu.dismiss}
        />
      )}
    </>
  );
}

function elementKey(element: Parameters<SceneChange>[0][number]) {
  return `${element.id}:${element.versionNonce}:${element.isDeleted}`;
}

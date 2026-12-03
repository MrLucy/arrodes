import "@excalidraw/excalidraw/index.css";
import "./whiteboard.css";

import {
  Excalidraw,
  Footer,
  MainMenu,
  serializeAsJSON,
  WelcomeScreen,
} from "@excalidraw/excalidraw";
import {
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useRef,
} from "react";

import { getTheme } from "@/lib/theme";

import { WhiteboardContextMenu } from "./context-menu";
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
  initialData,
  name,
  onSceneChange,
  welcome,
}: {
  boardList?: ReactElement;
  canvasSection: RefObject<HTMLElement | null>;
  controls?: ReactElement;
  initialData: EditorProps["initialData"];
  name: string;
  onSceneChange: (scene: () => string) => void;
  welcome: ReactNode;
}) {
  const contextMenu = useWhiteboardContextMenu(canvasSection);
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
        excalidrawAPI={contextMenu.attach}
        initialData={initialData}
        langCode="zh-CN"
        name={name}
        onChange={handleChange}
        renderTopRightUI={(isMobile) =>
          isMobile && controls ? (
            <div className="whiteboard-compact-controls">{controls}</div>
          ) : null
        }
        theme={getTheme()}
        UIOptions={uiOptions}
        validateEmbeddable={false}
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

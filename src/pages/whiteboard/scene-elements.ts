import { CaptureUpdateAction, getCommonBounds } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

export function appendWhiteboardElements(
  api: ExcalidrawImperativeAPI,
  added: readonly ExcalidrawElement[],
  options: { fitToContent: boolean },
) {
  const current = api.getSceneElements();
  let elements = added;
  if (current.length > 0) {
    const [, top, right] = getCommonBounds(current);
    const [left, addedTop] = getCommonBounds(elements);
    elements = elements.map((element) => ({
      ...element,
      x: element.x + right - left + 96,
      y: element.y + top - addedTop,
    }));
  }

  api.updateScene({
    elements: [...api.getSceneElementsIncludingDeleted(), ...elements],
    appState: {
      selectedElementIds: Object.fromEntries(
        elements.map(({ id }) => [id, true]),
      ),
    },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  api.scrollToContent(elements, options);
}

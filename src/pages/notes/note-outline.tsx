import type { Editor } from "@tiptap/react";
import { type RefObject, useEffect, useRef, useState } from "react";

type OutlineHeading = {
  element: HTMLHeadingElement;
  title: string;
  excerpt: string;
};

type OutlinePreview = {
  button: HTMLButtonElement;
  element: HTMLHeadingElement;
  top: number;
};

const headingInset = 16;
const scrollTolerance = 2;

function readHeadings(content: HTMLElement) {
  const headings: OutlineHeading[] = [];
  let section: OutlineHeading | undefined;

  for (const block of content.querySelectorAll("h1, h2, h3, p")) {
    if (block instanceof HTMLHeadingElement) {
      const text = block.textContent.trim().replace(/\s+/g, " ");
      section = text ? { element: block, title: text, excerpt: "" } : undefined;
      if (section) headings.push(section);
    } else if (section && !section.excerpt) {
      section.excerpt = block.textContent.trim().replace(/\s+/g, " ");
    }
  }

  return headings;
}

function positionPreview(
  button: HTMLButtonElement,
  element: HTMLHeadingElement,
  list: HTMLElement,
): OutlinePreview | null {
  const bounds = button.getBoundingClientRect();
  const top = bounds.top + bounds.height / 2 - list.getBoundingClientRect().top;
  return top >= 0 && top <= list.clientHeight ? { button, element, top } : null;
}

export function NoteOutline({
  editor,
  scrollRef,
}: {
  editor: Editor;
  scrollRef: RefObject<HTMLDivElement | null>;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const jump = useRef<{
    element: HTMLHeadingElement;
    scrollTop: number;
  } | null>(null);
  const [headings, setHeadings] = useState<OutlineHeading[]>([]);
  const [active, setActive] = useState<HTMLHeadingElement | null>(null);
  const [preview, setPreview] = useState<OutlinePreview | null>(null);

  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    const content = editor.view.dom;
    let headings: OutlineHeading[] = [];
    let frame = 0;

    const updateActive = () => {
      const { clientHeight, scrollHeight, scrollTop } = scroll;
      const target = jump.current;
      if (
        target?.scrollTop === scrollTop &&
        headings.some(({ element }) => element === target.element)
      ) {
        setActive(target.element);
        return;
      }
      jump.current = null;

      const bottom = scrollHeight - clientHeight;
      if (bottom > scrollTolerance && scrollTop >= bottom - scrollTolerance) {
        setActive(headings.at(-1)?.element ?? null);
        return;
      }

      const readingLine =
        scroll.getBoundingClientRect().top + headingInset + scrollTolerance;
      let current = null;
      for (const { element } of headings) {
        if (element.getBoundingClientRect().top > readingLine) break;
        current = element;
      }
      setActive(current);
    };

    function trackScroll() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(updateActive);
    }

    function refreshHeadings() {
      headings = readHeadings(content);
      setHeadings(headings);
      trackScroll();
    }

    const initialFrame = requestAnimationFrame(refreshHeadings);
    const observer = new ResizeObserver(trackScroll);
    observer.observe(content);
    observer.observe(scroll);
    editor.on("update", refreshHeadings);
    scroll.addEventListener("scroll", trackScroll, { passive: true });
    return () => {
      cancelAnimationFrame(initialFrame);
      cancelAnimationFrame(frame);
      observer.disconnect();
      editor.off("update", refreshHeadings);
      scroll.removeEventListener("scroll", trackScroll);
    };
  }, [editor, scrollRef]);

  useEffect(() => {
    const list = listRef.current;
    if (!active || !list || list.matches(":hover, :focus-within")) return;
    const marker = list.querySelector("[aria-current]");
    if (!marker) return;

    const viewport = list.getBoundingClientRect();
    const bounds = marker.getBoundingClientRect();
    if (bounds.top < viewport.top) {
      list.scrollTop += bounds.top - viewport.top;
    } else if (bounds.bottom > viewport.bottom) {
      list.scrollTop += bounds.bottom - viewport.bottom;
    }
  }, [active]);

  function goToHeading(element: HTMLHeadingElement) {
    const scroll = scrollRef.current;
    if (!scroll) return;

    const offset =
      element.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
    scroll.scrollTop += offset - headingInset;
    // Several headings can share the same scroll position near the end.
    jump.current = { element, scrollTop: scroll.scrollTop };
    setPreview(null);
    setActive(element);
  }

  function showPreview(button: HTMLButtonElement, element: HTMLHeadingElement) {
    const list = listRef.current;
    if (list) setPreview(positionPreview(button, element, list));
  }

  const previewHeading = preview
    ? headings.find(({ element }) => element === preview.element)
    : undefined;

  if (headings.length === 0) return null;

  return (
    <nav aria-label="笔记目录" className="notes-outline">
      <div className="notes-outline-track">
        <h2 className="notes-outline-heading">目录</h2>
        <ul
          className="notes-outline-list"
          onMouseLeave={() => setPreview(null)}
          onScroll={(event) => {
            const list = event.currentTarget;
            setPreview((current) =>
              current
                ? positionPreview(current.button, current.element, list)
                : null,
            );
          }}
          ref={listRef}
          role="list"
        >
          {headings.map(({ element, title }, index) => (
            <li key={index}>
              <button
                aria-current={element === active ? "location" : undefined}
                aria-label={title}
                className="notes-outline-marker"
                data-level={element.tagName}
                onBlur={() => setPreview(null)}
                onClick={() => goToHeading(element)}
                onFocus={(event) => showPreview(event.currentTarget, element)}
                onMouseEnter={(event) =>
                  showPreview(event.currentTarget, element)
                }
                type="button"
              >
                <span className="notes-outline-label">{title}</span>
              </button>
            </li>
          ))}
        </ul>
        {preview && previewHeading && (
          <div
            aria-hidden="true"
            className="notes-outline-preview"
            style={{ top: preview.top }}
          >
            <div className="notes-outline-title">{previewHeading.title}</div>
            {previewHeading.excerpt && (
              <p className="notes-outline-excerpt">{previewHeading.excerpt}</p>
            )}
          </div>
        )}
      </div>
    </nav>
  );
}

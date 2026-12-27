import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import type { Chapter } from "../host/protocol";
import "./chapter-window.css";

// Each row occupies exactly one stride, including the gap. Keep the scroll
// height of the entire list without mounting thousands of menus and buttons.
const stride = 45;
const overscan = 6;
export function ChapterWindow({
  chapters,
  active,
  indices,
  filter,
  children,
  label = "章节目录",
}: {
  chapters: Chapter[];
  active: string;
  indices: number[];
  filter: string;
  children: (chapter: Chapter, index: number, current: boolean) => ReactNode;
  label?: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const pending = useRef<number | null>(null);
  const [range, setRange] = useState({ first: 0, visible: 16 });
  const current = useMemo(
    () => (active ? indices.findIndex((i) => chapters[i].id === active) : -1),
    [chapters, indices, active],
  );
  const measure = () => {
    const box = list.current;
    if (!box) return;
    const first = Math.floor(box.scrollTop / stride),
      visible = Math.max(1, Math.ceil(box.clientHeight / stride) + 1);
    setRange((prev) =>
      first === prev.first && visible === prev.visible
        ? prev
        : { first, visible },
    );
  };
  const reveal = (row: number) => {
    const box = list.current;
    if (!box) return;
    const start = row * stride;
    if (row < 0) box.scrollTop = 0;
    else if (
      start < box.scrollTop ||
      start + stride > box.scrollTop + box.clientHeight
    ) {
      box.scrollTop = Math.max(0, start - (box.clientHeight - stride) / 2);
    }
    measure();
  };
  useLayoutEffect(() => {
    const observer = new ResizeObserver(measure);
    observer.observe(list.current!);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    pending.current = null;
    reveal(current);
  }, [active, current, filter]);
  const focusRow = (index: number) => {
    const button = list.current?.querySelector<HTMLButtonElement>(
      '[aria-posinset="' + (index + 1) + '"]>button:first-child',
    );
    if (button) {
      button.focus({ preventScroll: true });
      pending.current = null;
    }
  };
  useLayoutEffect(() => {
    if (pending.current !== null) focusRow(pending.current);
  }, [range]);
  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.defaultPrevented
    )
      return;
    const button = event.target as HTMLElement;
    if (!button.matches(".chapter-row>button:first-child")) return;
    const i = Number(button.parentElement?.getAttribute("aria-posinset")) - 1;
    const targets: Record<string, number> = {
      ArrowUp: i - 1,
      ArrowDown: i + 1,
      Home: 0,
      End: indices.length - 1,
      PageUp: i - range.visible + 2,
      PageDown: i + range.visible - 2,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    const target = Math.max(
      0,
      Math.min(indices.length - 1, targets[event.key]),
    );
    event.preventDefault();
    pending.current = target;
    reveal(target);
    focusRow(target);
  };
  const start = Math.min(
    Math.max(0, range.first - overscan),
    Math.max(0, indices.length - range.visible - 2 * overscan),
  );
  const end = Math.min(indices.length, start + range.visible + 2 * overscan);
  return (
    <div
      className="chapter-list"
      ref={list}
      onScroll={measure}
      onKeyDown={moveFocus}
    >
      {indices.length ? (
        <div
          role="list"
          aria-label={label}
          className="chapter-window"
          style={
            {
              "--chapter-stride": stride + "px",
              paddingTop: start * stride,
              paddingBottom: (indices.length - end) * stride,
            } as CSSProperties
          }
        >
          {indices.slice(start, end).map((index, offset) => {
            const chapter = chapters[index];
            const selected = active === chapter.id;
            return (
              <div
                className={"chapter-row" + (selected ? " current" : "")}
                key={chapter.id}
                role="listitem"
                aria-setsize={indices.length}
                aria-posinset={start + offset + 1}
              >
                {children(chapter, index, selected)}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="tip">没有匹配的章名。</p>
      )}
    </div>
  );
}

import { useLayoutEffect, useRef, useState } from "react";

// A soft keyboard can shorten a multiline textarea *after* the browser
// scrolled its caret into view. Follow the end only while composing there.
// Reading a quote or selecting text must not cause a jump to the bottom.
export function useComposerInput(visible: boolean) {
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = input.current;
    if (!visible || !el) return;
    let width = el.clientWidth;
    let height = el.clientHeight;
    const atEnd = () => el.scrollHeight - height - el.scrollTop <= 2;
    let follow = atEnd();
    const read = () => {
      // Layout can queue a scroll before the observer sees the new size.
      if (width === el.clientWidth && height === el.clientHeight)
        follow = atEnd();
    };
    const observer = new ResizeObserver(() => {
      if (width === el.clientWidth && height === el.clientHeight) return;
      width = el.clientWidth;
      height = el.clientHeight;
      if (
        height &&
        follow &&
        document.activeElement === el &&
        el.selectionStart === el.value.length
      )
        el.scrollTop = el.scrollHeight;
      follow = atEnd();
    });
    el.addEventListener("scroll", read);
    observer.observe(el);
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", read);
    };
  }, [visible]);
  return input;
}

// Messages append in order, but replies may arrive in any order and change
// the height of an earlier row while the panel has no layout.
type Mark = { top: number; index: number; id?: string; offset: number };
function start(el: HTMLElement, row: HTMLElement) {
  return row.offsetTop - (row.offsetParent === el ? 0 : el.offsetTop);
}
function bookmark(el: HTMLElement): Mark {
  const top = el.scrollTop;
  const rows = el.children;
  let lo = 0,
    hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (start(el, rows[mid] as HTMLElement) <= top) lo = mid + 1;
    else hi = mid;
  }
  const index = Math.max(0, lo - 1);
  const row = rows[index] as HTMLElement | undefined;
  return {
    top,
    index,
    id: row?.dataset.turn,
    offset: row ? top - start(el, row) : 0,
  };
}
function restore(el: HTMLElement, mark: Mark) {
  const row = el.children[mark.index] as HTMLElement | undefined;
  el.scrollTop =
    row && mark.id && row.dataset.turn === mark.id
      ? start(el, row) + mark.offset
      : mark.top;
}

// Folding hides the writer's log and unmounts the desktop log. Neither
// event is a request to jump to the end of the conversation.
export function useLogPosition(
  visible: boolean,
  turns: readonly { id: string }[] | undefined,
  session?: string,
) {
  const log = useRef<HTMLDivElement>(null);
  const mark = useRef<Mark | undefined>(undefined);
  const [away, setAway] = useState(false);
  const [target, reveal] = useState("");
  const latest = () => {
    mark.current = undefined;
    setAway(false);
    reveal("");
    const el = log.current;
    if (el && el.clientHeight) el.scrollTop = el.scrollHeight;
  };
  const track = (el: HTMLElement) => {
    // Some WebViews dispatch a final scroll after display:none.
    if (!el.clientHeight) return;
    const bottom = el.scrollHeight - el.clientHeight - el.scrollTop <= 5;
    mark.current = bottom ? undefined : bookmark(el);
    setAway(!bottom);
  };

  useLayoutEffect(() => {
    latest();
  }, [session]);

  const last = turns?.at(-1)?.id;
  useLayoutEffect(() => {
    const el = log.current;
    if (!visible || !el) return;
    if (mark.current) restore(el, mark.current);
    let height = el.clientHeight;
    const read = () => {
      // A scroll queued by collapsing a row can arrive during rotation,
      // before ResizeObserver has had a chance to follow the bottom.
      if (mark.current || height === el.clientHeight) track(el);
    };
    const resize = new ResizeObserver(() => {
      height = el.clientHeight;
      if (!height || mark.current) return;
      const focused = document.activeElement;
      if (!focused || !el.contains(focused)) {
        el.scrollTop = el.scrollHeight;
        return;
      }
      // Reveal as much of the latest reply as fits below the disclosure
      // the writer just opened. Keep its button reachable on short screens.
      if (
        el.lastElementChild?.contains(focused) &&
        focused.matches(".work-name")
      ) {
        const room =
          focused.getBoundingClientRect().top -
          el.getBoundingClientRect().top -
          4;
        if (room > 0) el.scrollTop += room;
      }
      track(el);
    });
    resize.observe(el);
    if (el.lastElementChild) resize.observe(el.lastElementChild);
    el.addEventListener("scroll", read);
    return () => {
      resize.disconnect();
      el.removeEventListener("scroll", read);
    };
  }, [visible, session, last]);

  useLayoutEffect(() => {
    const el = log.current;
    if (!visible || !el) return;
    if (target) {
      // Jumping to a particular task is explicit. Preserve that position
      // through further replies, even if another task finishes later.
      const row = Array.from(
        el.querySelectorAll<HTMLElement>("[data-turn]"),
      ).find((node) => node.dataset.turn === target);
      if (row) {
        (
          row.querySelector(
            ".agent-proposal,.ai-draft,.draft-result,.try-on",
          ) ?? row
        ).scrollIntoView({ block: "nearest" });
        if (
          target === last &&
          el.scrollHeight - el.clientHeight - el.scrollTop <= 24
        )
          el.scrollTop = el.scrollHeight;
        track(el);
      }
      reveal("");
      return;
    }
    if (!mark.current && !el.contains(document.activeElement))
      el.scrollTop = el.scrollHeight;
  }, [visible, turns, target]);

  return { log, away, latest, reveal };
}

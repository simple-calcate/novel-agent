import { useLayoutEffect, useRef, useState } from "react";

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
    const read = () => track(el);
    const resize = new ResizeObserver(() => {
      if (
        el.clientHeight &&
        !mark.current &&
        !el.contains(document.activeElement)
      )
        el.scrollTop = el.scrollHeight;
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

import { useLayoutEffect, useState } from "react";
import { touchInput } from "../../host/bridge";
import { type Studio, useStudio } from "../../host/studio";
import type { Summary } from "../../host/protocol";

const reducedMotion = "(prefers-reduced-motion: reduce)";
const anchor = () => document.querySelector<HTMLElement>("[data-book-anchor]");

// The companion may change size, move to the footer, or be user-positioned.
// Read its actual endpoints once. No per-frame layout reads or React updates.
function carryAnchor(from?: DOMRect) {
  if (!from?.width) return;
  const node = anchor();
  if (!node?.animate) return;
  const to = node.getBoundingClientRect();
  if (!to.width) return;
  const x = from.left - to.left + (from.width - to.width) / 2;
  const y = from.top - to.top + (from.height - to.height) / 2;
  const scale = from.width / to.width;
  if (!x && !y && scale === 1) return;
  return node.animate(
    [
      { transform: "translate(" + x + "px," + y + "px) scale(" + scale + ")" },
      { transform: "none" },
    ],
    { duration: 480, easing: "cubic-bezier(.33,.04,.18,1)" },
  );
}

type Entry = {
  book?: Summary;
  anchor?: DOMRect;
  width: number;
  height: number;
};
const events = [
  "beforeinput",
  "keydown",
  "compositionstart",
  "pointerdown",
  "wheel",
] as const;

// Preserve the existing leaves and cover URL until the live editor is ready.
// Never suspend editing or replay an input event for the sake of an animation.
export function useOpening(studio: Studio) {
  const { page, project, busy } = useStudio(studio);
  const [entry, setEntry] = useState<Entry>();
  const home = page === "library";
  const writing = page === "write" && !!project;
  const parting =
    !!entry && writing && (!entry.book || entry.book.id === project.doc.id);
  const book = entry ? entry.book : home ? studio.deskBook() : undefined;
  const finish = () => setEntry(undefined);
  const write = () => {
    if (entry || !home || studio.get().busy) return;
    if (!matchMedia(reducedMotion).matches)
      setEntry({
        book,
        anchor: anchor()?.getBoundingClientRect(),
        width: window.innerWidth,
        height: window.innerHeight,
      });
    if (book) void studio.open(book.id);
    else void studio.blank();
  };
  useLayoutEffect(() => {
    // A failed read leaves the same desk, including the original controls.
    if (entry && !parting && (!home || !busy)) setEntry(undefined);
    // The editor can attach while the host is still inert. Restore the
    // caret before paint when that lock lifts, without moving focus from
    // a control the author has already chosen.
    if (parting && !busy && document.activeElement === document.body)
      studio.buffer.focus();
  }, [entry, parting, home, busy, studio]);
  useLayoutEffect(() => {
    if (!entry) return;
    // Android may shrink the WebView as soon as the editor gets focus.
    // Keep the original leaves intact while the live page fits the IME.
    const resize = () => {
      if (
        window.innerWidth !== entry.width ||
        window.innerHeight > entry.height ||
        (!touchInput && window.innerHeight !== entry.height)
      )
        finish();
    };
    window.addEventListener("resize", resize);
    resize();
    return () => window.removeEventListener("resize", resize);
  }, [entry]);
  useLayoutEffect(() => {
    if (!entry || !parting) return;
    const reduced = matchMedia(reducedMotion);
    if (reduced.matches || document.hidden) {
      finish();
      return;
    }
    const movement = carryAnchor(entry.anchor);
    for (const name of events)
      window.addEventListener(name, finish, { capture: true, passive: true });
    reduced.addEventListener("change", finish);
    document.addEventListener("visibilitychange", finish);
    // WebViews can suppress animationend when going into the background.
    const fallback = window.setTimeout(finish, 850);
    return () => {
      movement?.cancel();
      for (const name of events) window.removeEventListener(name, finish, true);
      reduced.removeEventListener("change", finish);
      document.removeEventListener("visibilitychange", finish);
      window.clearTimeout(fallback);
    };
  }, [entry, parting]);
  return {
    page,
    book,
    home,
    writing,
    parting,
    openingHeight: parting ? entry.height : undefined,
    waiting: !!entry && !parting,
    write,
    finish,
  };
}

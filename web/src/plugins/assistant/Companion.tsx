import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useStudio, type Props } from "../../host/studio";

import { Avatar } from "./portrait/Avatar";
import type { Profile, Scene } from "./portrait/profile";
type Position = { x: number; y: number };
const clamp = (n: number) => Math.max(0, Math.min(1, n));
export function Perch({
  studio,
  busy,
  note,
  visit,
  p,
  scene,
}: Props & {
  busy: boolean;
  note?: string;
  visit?: () => void;
  p: Profile;
  scene: Scene;
}) {
  const { prefs, page, focus, reading, panel, modal, assistantOpen, floating } =
    useStudio(studio);
  const storage = studio.prefKey + ":perch";
  const [pos, place] = useState<Position | undefined>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storage) ?? "null");
      if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y))
        return { x: clamp(saved.x), y: clamp(saved.y) };
    } catch {
      /* default perch */
    }
  });
  const [drag, setDrag] = useState(false);
  const start = useRef<
    | {
        x: number;
        y: number;
        left: number;
        top: number;
        pointer: number;
        moving: boolean;
      }
    | undefined
  >(undefined);
  const gesture = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!e.isPrimary || e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = {
      x: e.clientX,
      y: e.clientY,
      left: rect.left,
      top: rect.top,
      pointer: e.pointerId,
      moving: false,
    };
  };
  const move = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const s = start.current;
    if (!s || s.pointer !== e.pointerId) return;
    const dx = e.clientX - s.x,
      dy = e.clientY - s.y;
    if (!s.moving && Math.hypot(dx, dy) < 5) return;
    s.moving = true;
    setDrag(true);
    place({
      x: clamp(
        (s.left + dx - 8) /
          Math.max(1, window.innerWidth - e.currentTarget.offsetWidth - 16),
      ),
      y: clamp(
        (s.top + dy - 8) /
          Math.max(1, window.innerHeight - e.currentTarget.offsetHeight - 16),
      ),
    });
  };
  useEffect(() => {
    if (drag || !pos) return;
    try {
      localStorage.setItem(storage, JSON.stringify(pos));
    } catch {
      /* optional */
    }
  }, [storage, drag, pos]);
  if (
    floating ||
    prefs.assistantHidden ||
    focus ||
    reading ||
    modal ||
    assistantOpen
  )
    return null;
  // Anchor the same fraction of the label and the avatar so dragging the
  // pet against either edge never clips its notification.
  const anchor = (pos?.x ?? 1) * 100 + "%";
  return (
    <button
      type="button"
      data-book-anchor=""
      data-writing={page === "write" ? "companion" : undefined}
      className={
        "perch " +
        page +
        (drag ? " dragging" : "") +
        (busy ? " thinking" : "") +
        (panel !== "none" ? " has-panel" : "")
      }
      style={
        pos
          ? {
              left: "calc(8px + " + pos.x + " * (100vw - var(--pet) - 16px))",
              top: "calc(8px + " + pos.y + " * (100dvh - var(--pet) - 16px))",
              right: "auto",
              bottom: "auto",
            }
          : undefined
      }
      onPointerDown={gesture}
      onPointerMove={move}
      onPointerUp={() => setDrag(false)}
      onPointerCancel={() => {
        start.current = undefined;
        setDrag(false);
      }}
      aria-label={p.name + "写作助手"}
      aria-description={note}
      title={studio.commandTitle(
        note ?? (busy ? p.name + "正在思考" : "和" + p.name + "聊聊 · 可拖动"),
        "assistant",
      )}
      onClick={(e) => {
        if (!start.current?.moving || e.detail === 0) {
          visit?.();
          studio.assistant(true);
        }
        start.current = undefined;
      }}
    >
      <Avatar p={p} scene={scene} />
      {note ? (
        <span
          className="pet-notice"
          style={{ left: anchor, transform: "translateX(-" + anchor + ")" }}
          data-below={(pos && pos.y < 0.1) || undefined}
        >
          {note}
        </span>
      ) : (
        busy && <i />
      )}
    </button>
  );
}

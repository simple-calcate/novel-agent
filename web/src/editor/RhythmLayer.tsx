import {
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { useStudio, type Props } from "../host/studio";
import type { PassageStats } from "./rhythm";
import { definition } from "./notation";
import { PauseScene } from "./PauseScene";
import {
  PassageNumbers,
  LiveWriting,
  todayProgress,
  hasNumbers,
} from "./PassageNumbers";
import "./rhythm.css";

// Reserve no new space. A full page gets a small line in the existing header.
// A short page has room below the last line for the whole lake.
function placement({ studio }: Props) {
  const view = studio.buffer.view;
  if (!view) return;
  const r = view.scrollDOM.getBoundingClientRect();
  const { prefs } = studio.get();
  const last = view.state.doc.length;
  const bottom =
    view.viewport.to >= last ? view.coordsAtPos(last)?.bottom : undefined;
  const width = Math.min(760, r.width - 28);
  if (bottom !== undefined && width > 268) {
    const available = r.bottom - bottom;
    const height =
      (prefs.pauseShow.includes("scenery") ? Math.min(120, width * 0.21) : 0) +
      92;
    if (available >= height + 50) {
      const offset = Math.min((available - height) * 0.42, 84);
      return {
        kind: "landscape",
        style: {
          left: (r.left + r.right) / 2,
          top: r.bottom - offset - height,
          width,
          height,
        },
      };
    }
  }
  const footer = !prefs.autoFocus || prefs.writingKeep.includes("toolbar");
  const strip = document.querySelector(
    footer ? ".writer-status" : ".writer-top,.folio-paper>.folio-header",
  );
  const reserved = strip?.getBoundingClientRect();
  if (!reserved || reserved.height < 24) return;
  return {
    kind: footer ? "foot" : "head",
    style: {
      left: (reserved.left + reserved.right) / 2,
      top: reserved.top,
      width: Math.min(reserved.width - 12, 730),
      height: reserved.height,
    },
  };
}

function PauseLine({
  studio,
  summary,
  visible,
}: Props & { summary: PassageStats; visible: boolean }) {
  const [layout, position] = useState<ReturnType<typeof placement>>();
  const { prefs, growth } = useStudio(studio);
  const progress = todayProgress(prefs, growth);
  const scenery = prefs.pauseShow.includes("scenery");
  useLayoutEffect(() => {
    if (!visible) {
      const t = window.setTimeout(() => position(undefined), 220);
      return () => window.clearTimeout(t);
    }
    const view = studio.buffer.view;
    if (!view) return;
    const measure = () => position(placement({ studio }));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(view.scrollDOM);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [studio, visible, summary]);
  if (!layout || (!scenery && !hasNumbers(summary, prefs.pauseShow, progress)))
    return null;
  const full = layout.kind === "landscape";
  return (
    <div
      className="pause-line"
      data-place={layout.kind}
      data-show={visible || undefined}
      aria-hidden={!visible}
      inert={!visible}
      style={layout.style as CSSProperties}
    >
      <button
        type="button"
        title="查看本次写作和成长记录"
        onClick={() => studio.show({ type: "growth" })}
      >
        {scenery && <PauseScene compact={!full} progress={progress} />}
        <PassageNumbers
          summary={summary}
          show={prefs.pauseShow}
          progress={progress}
        />
      </button>
    </div>
  );
}

export function RhythmLayer({ studio }: Props) {
  const {
    project,
    prefs,
    growth,
    reading,
    focus,
    busy,
    modal,
    panel,
    assistantOpen,
    status,
  } = useStudio(studio);
  const rhythm = studio.rhythm;
  const { phase, last } = useSyncExternalStore(rhythm.subscribe, rhythm.get);
  const chapter = project?.doc.active;
  const stats = !!growth?.enabled && project?.doc.origin !== "sample";
  const blocked = !!(
    reading ||
    focus ||
    busy ||
    modal ||
    status.state === "error" ||
    !status.durable
  );
  const automatic = prefs.autoFocus && phase !== "ready" && !blocked;
  const display = phase === "pause" && prefs.pauseStats && stats && !blocked;

  useLayoutEffect(() => {
    const { autoFocus, pauseDelay, pauseStats, writingKeep, pauseShow } = prefs;
    rhythm.configure(
      { autoFocus, pauseDelay, pauseStats, writingKeep, pauseShow },
      stats,
    );
    rhythm.wake();
  }, [
    rhythm,
    prefs.autoFocus,
    prefs.pauseStats,
    prefs.pauseDelay,
    prefs.writingKeep,
    prefs.pauseShow,
    stats,
    prefs.view,
    blocked,
    panel,
    assistantOpen,
  ]);
  useLayoutEffect(() => () => rhythm.reset(), [rhythm]);
  useLayoutEffect(() => {
    const html = document.documentElement;
    if (automatic) {
      html.dataset.quiet = phase;
      html.dataset.keep = prefs.writingKeep.join(" ");
    } else delete html.dataset.quiet;
    return () => {
      delete html.dataset.quiet;
      delete html.dataset.keep;
    };
  }, [automatic, phase, prefs.writingKeep]);
  useLayoutEffect(() => {
    const buffer = studio.buffer;
    const doc = buffer.view?.contentDOM;
    if (!doc || !chapter) return;
    const { wake } = rhythm;
    rhythm.bind(function* () {
      for (const card of studio.get().project?.doc.cards ?? [])
        if (card.category === "person") yield card.title;
      for (const n of buffer.references.notes()) {
        const d = definition(n.text);
        if (d?.kind === "person") yield d.label;
      }
    });
    const detach = buffer.onWritten((before, after, head, via, delta) => {
      const app = studio.get();
      if (app.project?.doc.active !== chapter) return;
      const allowed =
        !app.focus &&
        !app.reading &&
        !app.modal &&
        !app.busy &&
        app.status.state !== "error" &&
        app.status.durable &&
        !document.hidden &&
        document.activeElement === doc;
      rhythm.edit(chapter, before, after, head, via, delta, allowed);
    });
    // IME candidates are not committed edits. Hold the pause timer until
    // the editor has emitted the single composed change, or it was cancelled.
    const detachInput = buffer.onComposition((active) => {
      if (active) rhythm.composing();
      else rhythm.composed();
    });
    const inSummary = (e: Event) =>
      e.target instanceof Element && !!e.target.closest(".pause-line");
    // A first tap on a faded tool should reveal it, not activate a control
    // that could not be seen. Mouse and keyboard navigation wake it earlier.
    const paragraphKey = (e: Event) =>
      e.target instanceof Element && !!e.target.closest(".next-paragraph");
    let revealed: Element | undefined;
    const press = (e: PointerEvent) => {
      revealed = undefined;
      if (inSummary(e)) return;
      if (
        e.pointerType === "touch" &&
        rhythm.get().phase !== "ready" &&
        e.target instanceof Element
      ) {
        const tools = e.target.closest(
          ".writer-top,.writer-status,.folio-header,.folio-bar,.chapter-side,.perch",
        );
        if (tools && Number(getComputedStyle(tools).opacity) < 0.25) {
          revealed = tools;
          e.preventDefault();
          e.stopPropagation();
          e.target instanceof HTMLElement && e.target.blur();
        }
      }
      // The soft keyboard's equivalent of Shift+Enter is still writing.
      if (revealed || !paragraphKey(e)) wake();
    };
    const click = (e: MouseEvent) => {
      if (
        revealed &&
        e.target instanceof Node &&
        revealed.contains(e.target) &&
        e.detail
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
      revealed = undefined;
    };
    const focusIn = (e: FocusEvent) => {
      if (e.target !== doc && !inSummary(e) && !paragraphKey(e)) wake();
    };
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
      const phase = rhythm.get().phase;
      if (phase === "ready") return;
      if (e.key === "Escape") {
        if (
          buffer.view?.dom.querySelector(".cm-tooltip-autocomplete,.cm-search")
        )
          return;
        wake();
        e.preventDefault();
        e.stopPropagation();
        if (inSummary(e)) buffer.focus();
      } else if (
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        /^(?:Tab|Arrow.*|Page.*|Home|End)$/u.test(e.key)
      )
        wake();
    };
    let x = 0,
      y = 0;
    const move = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const phase = rhythm.get().phase;
      if (phase === "ready") {
        x = e.clientX;
        y = e.clientY;
        return;
      }
      if (inSummary(e)) return;
      const edge =
        e.clientY < 66 ||
        e.clientY > innerHeight - 52 ||
        e.clientX < 76 ||
        e.clientX > innerWidth - 92;
      const distance = Math.abs(e.clientX - x) + Math.abs(e.clientY - y);
      if (!distance || (!edge && distance < 18)) return;
      if (phase === "pause" && !edge) return;
      wake();
    };
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("click", click, true);
    window.addEventListener("wheel", wake, { passive: true });
    window.addEventListener("focusin", focusIn);
    window.addEventListener("blur", wake);
    window.addEventListener("keydown", key, true);
    document.addEventListener("visibilitychange", wake);
    return () => {
      detach();
      detachInput();
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("click", click, true);
      window.removeEventListener("wheel", wake);
      window.removeEventListener("focusin", focusIn);
      window.removeEventListener("blur", wake);
      window.removeEventListener("keydown", key, true);
      document.removeEventListener("visibilitychange", wake);
      rhythm.leaveChapter();
    };
  }, [studio, rhythm, chapter, prefs.view]);
  return (
    <>
      {automatic &&
        stats &&
        phase === "writing" &&
        (prefs.writingKeep.includes("elapsed") ||
          prefs.writingKeep.includes("words")) && (
          <LiveWriting studio={studio} />
        )}
      {last && <PauseLine studio={studio} summary={last} visible={display} />}
    </>
  );
}

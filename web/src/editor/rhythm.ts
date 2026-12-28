import type { ChangeSet, Text } from "@codemirror/state";
import type { Input } from "../host/protocol";
import { count } from "../host/text";
import { noteSpan } from "./notation";

import { Passage, type Observation } from "./passage";
import { defaultRhythm, type Pace, type RhythmOptions } from "./rhythmOptions";
export type Tally = {
  words: number;
  thoughts: number;
  revised: number;
};
export type PassageStats = Tally & {
  duration: number;
  started: number;
  ended: number;
  facts: Observation[];
  breaks: number;
  pauseAfterMs: number;
};
export type RhythmView = {
  phase: "ready" | "writing" | "pause";
  last?: PassageStats;
};
export type Stroke = Tally & { boundary: boolean };

const empty = () => ({ words: 0, thoughts: 0, revised: 0 });
const marks = /^[\p{White_Space}/／＠@#＃&＆+＋~～]*$/u;

// Intersect only the changed text with each full line's note boundary.
// Counting the inserted fragment by itself would mistake text typed halfway
// through an existing thought for prose. Positions are UTF-16, counts are not.
function tally(
  doc: Text,
  from: number,
  to: number,
  into: Tally,
  remove: boolean,
) {
  let at = from;
  while (at < to) {
    const line = doc.lineAt(at);
    const a = at - line.from;
    const b = Math.min(line.to, to) - line.from;
    const part = line.text.slice(a, b);
    if (part && !marks.test(part)) {
      const note = noteSpan(line.text);
      const body = note ? line.text.slice(a, Math.min(b, note.from)) : part;
      const prose = count(body);
      const thought = note
        ? count(line.text.slice(Math.max(a, note.to), b))
        : 0;
      if (remove) into.revised += prose + thought;
      else {
        into.words += prose;
        into.thoughts += thought;
      }
    }
    at = line.to + 1;
  }
}

export function measureStroke(
  before: Text,
  after: Text,
  head: number,
  via: Input,
  changes: ChangeSet,
): Stroke | undefined {
  if (via === "comment" || via === "indent")
    return { ...empty(), boundary: true };
  if (!["typing", "composition", "delete", "replace"].includes(via)) return;
  const result = empty();
  changes.iterChanges((a, b, c, d) => {
    if (a !== b) tally(before, a, b, result, true);
    if (c !== d && via !== "delete") tally(after, c, d, result, false);
  });
  const line = after.lineAt(head);
  const end = line.text
    .slice(Math.max(0, head - line.from - 30), head - line.from)
    .trimEnd();
  const boundary = !end || /[。！？…!?.][”’」』）】"'»]*$/u.test(end);
  return { ...result, boundary };
}

export function pauseAfter(pace: Pace, boundary: boolean) {
  if (pace === "short") return 5000;
  if (pace === "long") return 30000;
  return boundary ? 8000 : 15000;
}

export const SESSION_GAP = 30 * 60 * 1000;
const initial: RhythmView = { phase: "ready" };

// The session is book-local and ephemeral. Observe phases, not keystrokes.
// The visual timer and the assistant's separately authorized review do not
// start, stop or authorize one another.
export class WritingRhythm {
  private view: RhythmView = initial;
  private listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private total = empty();
  private activeMs = 0;
  private breaks = 0;
  private first?: number;
  private recentStroke?: number;
  private lastInput?: number;
  private composingAt?: number;
  private interval = 0;
  private engaged = false;
  private options: RhythmOptions = defaultRhythm;
  private measuring = true;
  private passage = new Passage();

  get = () => this.view;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private publish(next: RhythmView) {
    if (this.view.phase === next.phase && this.view.last === next.last) return;
    this.view = next;
    this.listeners.forEach((fn) => fn());
  }
  configure(options: RhythmOptions, enabled = true) {
    const measuring =
      enabled &&
      (options.pauseStats ||
        (options.autoFocus &&
          options.writingKeep.some(
            (key) => key === "words" || key === "elapsed",
          )));
    if (
      this.measuring !== measuring ||
      this.options.pauseStats !== options.pauseStats
    )
      this.reset();
    this.measuring = measuring;
    this.options = options;
  }
  bind(names: () => Iterable<string>) {
    this.passage.bind(names);
  }
  leaveChapter() {
    this.wake();
    this.passage.finish();
  }
  removeChapter(id: string) {
    this.passage.remove(id);
  }
  private schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(this.pause, this.interval);
  }
  private expire(now: number) {
    if (
      this.lastInput !== undefined &&
      (now - this.lastInput >= SESSION_GAP || now < this.lastInput)
    )
      this.reset();
  }
  private forgetLater() {
    clearTimeout(this.timer);
    if (this.lastInput === undefined) return;
    this.timer = setTimeout(
      this.reset,
      Math.max(0, this.lastInput + SESSION_GAP - Date.now()),
    );
  }
  edit(
    chapter: string,
    before: Text,
    after: Text,
    head: number,
    via: Input,
    changes: ChangeSet,
    allowed: boolean,
  ) {
    if (!this.options.autoFocus && !this.measuring) return;
    this.expire(Date.now());
    const stroke = allowed
      ? measureStroke(before, after, head, via, changes)
      : undefined;
    if (
      this.measuring &&
      this.options.pauseStats &&
      (this.first !== undefined || stroke?.words || stroke?.thoughts)
    )
      this.passage.track(
        chapter,
        after,
        changes,
        !!stroke &&
          (via === "typing" || via === "composition" || via === "replace"),
      );
    if (stroke) this.input(stroke);
    else this.wake();
  }
  input(stroke: Stroke, now = Date.now()) {
    if (!this.options.autoFocus && !this.measuring) return;
    this.expire(now);
    const size = stroke.words + stroke.thoughts + stroke.revised;
    if (!this.engaged && !size) return;
    // Waking the controls resets visual focus, not the author's clock.
    // A break is the gap between the last edit and the next stroke's start.
    // Time spent choosing IME candidates counts only when text commits.
    const start =
      this.composingAt !== undefined &&
      this.composingAt <= now &&
      now - this.composingAt < SESSION_GAP
        ? Math.max(this.composingAt, this.lastInput ?? this.composingAt)
        : now;
    if (this.measuring) {
      this.first ??= start;
      this.total.words += stroke.words;
      this.total.thoughts += stroke.thoughts;
      this.total.revised += stroke.revised;
      this.activeMs += now - start;
      if (this.lastInput !== undefined) {
        const idle = start - this.lastInput;
        if (idle < this.interval) this.activeMs += idle;
        else this.breaks++;
      }
    }
    const gap =
      this.recentStroke === undefined ? Infinity : start - this.recentStroke;
    this.recentStroke = this.lastInput = now;
    this.interval = pauseAfter(this.options.pauseDelay, stroke.boundary);
    // A lone correction should not hide the controls. A composed phrase can
    // arrive as one transaction, and a returning writer is already engaged.
    if (!this.engaged && size < 3 && gap > 4000) {
      this.forgetLater();
      return;
    }
    this.engaged = true;
    this.publish({ phase: "writing", last: this.view.last });
    this.schedule();
  }
  composing() {
    if (this.measuring) this.composingAt = Date.now();
    if (!this.engaged) return;
    clearTimeout(this.timer);
    this.publish({ phase: "writing", last: this.view.last });
  }
  composed() {
    this.composingAt = undefined;
    if (this.engaged) this.schedule();
  }
  live() {
    if (this.first === undefined || !this.measuring) return;
    return { words: this.total.words, started: this.first };
  }
  review(): PassageStats | undefined {
    if (
      !this.measuring ||
      !this.options.pauseStats ||
      this.first === undefined ||
      this.lastInput === undefined
    )
      return;
    return {
      ...this.total,
      started: this.first,
      duration: this.activeMs,
      ended: this.lastInput,
      breaks: this.breaks,
      pauseAfterMs: this.interval,
      facts: this.passage
        .facts()
        .filter((f) => this.options.pauseShow.includes(f.kind)),
    };
  }
  private pause = () => {
    this.recentStroke = undefined;
    const last = this.review();
    if (!last) {
      this.wake();
      return;
    }
    this.publish({ phase: "pause", last });
    this.forgetLater();
  };
  wake = () => {
    if (!this.engaged && this.recentStroke === undefined) return;
    this.recentStroke = undefined;
    this.engaged = false;
    this.publish(initial);
    this.forgetLater();
  };
  reset = () => {
    clearTimeout(this.timer);
    this.total = empty();
    this.first = this.recentStroke = this.lastInput = undefined;
    this.composingAt = undefined;
    this.engaged = false;
    this.activeMs = this.breaks = 0;
    this.passage.clear();
    this.publish(initial);
  };
}

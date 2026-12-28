import { ChangeSet, Text } from "@codemirror/state";
import { it, expect, vi, afterEach } from "vitest";
import {
  measureStroke,
  pauseAfter,
  WritingRhythm,
  SESSION_GAP,
} from "./rhythm";
import { Passage, mapWritten } from "./passage";
import { defaultRhythm } from "./rhythmOptions";
import type { Input } from "../host/protocol";

afterEach(() => vi.useRealTimers());
function stroke(
  source: string,
  insert: string,
  via: Input = "typing",
  from = source.length,
  to = from,
) {
  const doc = Text.of(source.split("\n"));
  const delta = ChangeSet.of({ from, to, insert }, doc.length);
  return measureStroke(doc, delta.apply(doc), from + insert.length, via, delta);
}
it("counts committed Unicode changes against full paragraph boundaries", () => {
  expect(stroke("舟。// 备", "注 🚣", "composition")).toEqual({
    words: 0,
    thoughts: 2,
    revised: 0,
    boundary: false,
  });
  expect(stroke("", " 🚣 月。// 风\n// 雾\n“走吗？”")).toEqual({
    words: 8,
    thoughts: 2,
    revised: 0,
    boundary: true,
  });
  expect(stroke("空 白 // 猜想", "海", "replace", 0, 9)).toMatchObject({
    words: 1,
    thoughts: 0,
    revised: 4,
  });
  expect(stroke("", "／／  ", "comment")).toMatchObject({
    words: 0,
    thoughts: 0,
    boundary: true,
  });
  for (const via of [
    "paste",
    "assistant",
    "drop",
    "template",
    "undo",
    "redo",
    "reference",
    "restore",
  ] as const)
    expect(stroke("", "月光。", via)).toBeUndefined();
  expect(pauseAfter("natural", false)).toBe(15000);
  expect(pauseAfter("long", true)).toBe(30000);
});
const first = { words: 5, revised: 0, thoughts: 0, boundary: false };
it("waits for sustained input, stops at last edit, and subtracts every break", () => {
  vi.useFakeTimers({ now: 1000 });
  const r = new WritingRhythm(),
    notify = vi.fn();
  r.subscribe(notify);
  r.input({ ...first, words: 1 });
  expect(notify).not.toHaveBeenCalled();
  vi.advanceTimersByTime(900);
  r.input({ ...first, words: 1 });
  vi.advanceTimersByTime(10700);
  r.input({ ...first, boundary: true });
  expect(notify).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(7999);
  expect(r.get().phase).toBe("writing");
  vi.advanceTimersByTime(1);
  expect(r.get().last).toMatchObject({
    started: 1000,
    duration: 11600,
    ended: 12600,
    words: 7,
    breaks: 0,
  });
  vi.advanceTimersByTime(40000);
  expect(r.get().phase).toBe("pause");
  r.input(first);
  vi.advanceTimersByTime(5000);
  r.input(first);
  vi.advanceTimersByTime(15000);
  expect(r.get().last).toMatchObject({
    started: 1000,
    duration: 16600,
    ended: 65600,
    words: 17,
    breaks: 1,
  });
  vi.advanceTimersByTime(SESSION_GAP - 15000);
  expect(r.get().phase).toBe("ready");
  expect(r.review()).toBeUndefined();
  r.input(first);
  expect(r.review()?.words).toBe(5);
});
it("distinguishes showing tools from a sustained break, even after a one-character correction", () => {
  vi.useFakeTimers({ now: 1000 });
  const r = new WritingRhythm();
  r.input({ ...first, boundary: true });
  vi.advanceTimersByTime(500);
  r.wake();
  vi.advanceTimersByTime(1000);
  r.input({ ...first, words: 1, boundary: true });
  vi.advanceTimersByTime(5300);
  r.input(first);
  expect(r.review()).toMatchObject({ duration: 6800, breaks: 0 });
  r.wake();
  vi.advanceTimersByTime(15000);
  r.input(first);
  expect(r.review()).toMatchObject({ duration: 6800, breaks: 1 });
});
it("counts a long committed IME selection as writing, without storing candidates", () => {
  vi.useFakeTimers({ now: 1000 });
  const r = new WritingRhythm();
  r.composing();
  vi.advanceTimersByTime(800);
  expect(r.review()).toBeUndefined();
  r.input({ ...first, boundary: true });
  r.composed();
  vi.advanceTimersByTime(3200);
  r.composing();
  vi.advanceTimersByTime(11000);
  r.input({ ...first, boundary: true });
  r.composed();
  expect(r.review()).toMatchObject({
    words: 10,
    started: 1000,
    ended: 16000,
    duration: 15000,
    breaks: 0,
  });
  vi.advanceTimersByTime(10000);
  r.composing();
  vi.advanceTimersByTime(3000);
  r.input(first);
  r.composed();
  expect(r.review()).toMatchObject({ duration: 18000, breaks: 1 });
});
it("does not start a session for cancelled or abandoned pre-edit text", () => {
  vi.useFakeTimers({ now: 5000 });
  const r = new WritingRhythm();
  r.composing();
  vi.advanceTimersByTime(3000);
  r.composed();
  expect(r.review()).toBeUndefined();
  r.composing();
  vi.advanceTimersByTime(SESSION_GAP);
  r.input(first);
  r.composed();
  expect(r.review()).toMatchObject({
    started: Date.now(),
    duration: 0,
    breaks: 0,
  });
});
it("holds for IME, dismisses on demand, and keeps privacy switches independent", () => {
  vi.useFakeTimers();
  const r = new WritingRhythm();
  r.configure({ ...defaultRhythm, pauseDelay: "short" });
  r.input(first);
  r.composing();
  vi.advanceTimersByTime(19000);
  expect(r.get().phase).toBe("writing");
  r.composed();
  vi.advanceTimersByTime(4999);
  r.wake();
  vi.advanceTimersByTime(8000);
  expect(r.get().phase).toBe("ready");
  r.configure(defaultRhythm, false);
  r.input(first);
  expect(r.live()).toBeUndefined();
  vi.advanceTimersByTime(15000);
  expect(r.get()).toEqual({ phase: "ready" });
  r.configure({ ...defaultRhythm, pauseStats: false, writingKeep: ["words"] });
  r.input(first);
  expect(r.live()?.words).toBe(5);
  vi.advanceTimersByTime(15000);
  expect(r.review()).toBeUndefined();
  expect(r.get().phase).toBe("ready");
});
it("maps hand-written ranges through arbitrary mixed edits including non-author deletions", () => {
  let doc = Text.empty,
    flags: boolean[] = [],
    ranges: { from: number; to: number }[] = [];
  let seed = 2;
  const random = (n: number) =>
    (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) % n;
  for (let i = 0; i < 900; i++) {
    const from = random(doc.length + 1),
      to = from + random(doc.length + 1 - from);
    const insert = ["", "舟", "旁白", "🚣船", "//", "光\n"][random(6)],
      authored = random(13) < 7;
    const delta = ChangeSet.of({ from, to, insert }, doc.length);
    doc = delta.apply(doc);
    flags.splice(
      from,
      to - from,
      ...Array<boolean>(insert.length).fill(authored),
    );
    ranges = mapWritten(ranges, delta, authored);
    expect(flags).toEqual(
      flags.map((_, i) => ranges.some((r) => i >= r.from && i < r.to)),
    );
    for (let j = 1; j < ranges.length; j++)
      expect(ranges[j - 1].to).toBeLessThan(ranges[j].from);
  }
});
it("uses only surviving new prose, longest names first, across chapters of one book", () => {
  const p = new Passage();
  p.bind(() => ["沈霜", "沈", "沈霜月", "旧人"]);
  let doc = Text.of(["旧人旧人旧人"]);
  function write(
    id: string,
    insert: string,
    authored = true,
    from = doc.length,
    to = from,
  ) {
    const delta = ChangeSet.of({ from, to, insert }, doc.length);
    doc = delta.apply(doc);
    p.track(id, doc, delta, authored);
  }
  write("a", "旧人旧人旧人", false);
  write("a", "沈霜月说：“下雨吗？”沈霜月问：“带伞吗？”\n// 旧人旧人旧人旧人");
  expect(p.facts().map((f) => f.kind)).toEqual(["dialogue", "sentences"]);
  p.finish();
  doc = Text.empty;
  write("b", "沈霜月点头。");
  expect(p.facts()[0].text).toBe("写到最多的人物是沈霜月，共 3 次");
  write("b", "", true, 0, 3);
  expect(p.facts().some((f) => f.kind === "characters")).toBe(false);
  write("b", "沈霜月");
  p.remove("a");
  expect(p.facts()).toEqual([]);
  p.clear();
  doc = Text.empty;
  write("c", "青禾说：“好。”青禾点头。青禾转身。");
  expect(p.facts()[0].text).toContain("「青禾」");
});

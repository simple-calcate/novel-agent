import { Text, ChangeSet } from "@codemirror/state";
import { expect, it } from "vitest";
import pairs from "../../../tests/notation.json";
import { count } from "../host/text";
import {
  prose,
  wordDelta,
  scanNotes,
  mapNotes,
  countSelection,
  definition,
  trigger,
} from "./notation";
it("keeps author intent in the source, sharing the Rust publication rules", () => {
  for (const [raw, clean] of pairs) {
    expect(prose(raw)).toBe(clean);
    const doc = Text.of(raw.split("\n"));
    expect(countSelection(doc, 0, doc.length)).toBe(count(clean));
    expect(prose(clean)).toBe(clean);
  }
});
it("recognizes in-place definitions and does not hijack e-mail or plain text", () => {
  expect(trigger("写给@陆")).toEqual({ kind: "person", query: "陆", width: 2 });
  expect(trigger("abc@text")).toBeUndefined();
  expect(trigger("她在听。")).toBeUndefined();
  expect(trigger("　＆云")?.kind).toBe("world");
  expect(definition("＃ 初见： 不让两人对视")).toEqual({
    kind: "outline",
    label: "初见",
    content: "不让两人对视",
  });
  expect(definition("不想直接写 @沈砚 的表情")).toBeUndefined();
});
it("incrementally maps notes and prose counts through multi-range edits", () => {
  let seed = 917;
  const rand = (n: number) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed % n;
  };
  const inputs = [
    "",
    "火",
    "\n",
    "//",
    "/",
    "。// 小心",
    "\n// @沈砚：怕水\n",
    "🚣",
    "\n\n",
    "  ",
    "\t",
    "／",
    "　",
    "\u2028",
  ];
  let current = Text.of(["//随手记", "一。", "二 //注释", "去吧。", "//不舍"]);
  let notes = scanNotes("c", current);
  for (let i = 1; i < 1300; i++) {
    const points = [0];
    for (const ch of current.toString())
      points.push(points.at(-1)! + ch.length);
    const [a, b, c, d] = Array.from(
      { length: 4 },
      () => points[rand(points.length)],
    ).sort((x, y) => x - y);
    const changes = ChangeSet.of(
      [
        {
          from: a,
          to: current.length < 60 && i % 4 ? a : b,
          insert: inputs[rand(inputs.length)],
        },
        ...(i % 7 === 0
          ? [{ from: c, to: d, insert: inputs[rand(inputs.length)] }]
          : []),
      ],
      current.length,
    );
    const next = changes.apply(current);
    expect(
      count(prose(current.toString())) + wordDelta(current, next, changes),
    ).toBe(count(prose(next.toString())));
    notes = mapNotes("c", notes, current, next, changes);
    expect(notes).toEqual(scanNotes("c", next));
    current = next;
  }
});

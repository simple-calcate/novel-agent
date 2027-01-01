import { describe, expect, it } from "vitest";
import type { Card, Margin, Margins } from "../host/protocol";
import { ReferenceIndex } from "./referenceIndex";
import { References } from "./references";
import { Text } from "@codemirror/state";

const chapters = ["甲", "乙", "丙"].map((title, i) => ({
  id: "c" + i,
  title,
  words: 0,
}));
const note = (i: number, text: string, line = 1): Margin => ({
  chapter: chapters[i].id,
  line,
  from: 0,
  to: text.length + 3,
  text,
});
const card: Card = {
  id: "card",
  category: "person",
  title: "顾白",
  content: "旧友",
  updatedAt: 0,
};
const a = note(0, "@顾白：船夫");
const b = note(1, "@顾白：长兄");
const c = note(2, "@顾白鹭：剑客");

function fixture() {
  const index = new ReferenceIndex();
  index.configure([card], chapters, []);
  index.open("c0", [a]);
  index.hydrate([b, c]);
  return index;
}
describe("跨章引用索引", () => {
  it("目录计数包含大纲素材和实时批注，切章和改稿不会重复累加", () => {
    const index = new ReferenceIndex();
    const outline = { ...card, category: "outline", title: "渡" };
    const river = note(0, "#渡：船来");
    const forest = note(1, "#林：遇故人");
    index.configure([outline], chapters, []);
    index.open("c0", [river]);
    index.hydrate([river, forest, c]);
    expect(index.outlines).toBe(3);
    index.edit([a]);
    expect(index.outlines).toBe(2);
    index.open("c1", [forest]);
    expect(index.outlines).toBe(2);
    index.edit([forest, note(1, "#渡：船去", 2)]);
    expect(index.outlines).toBe(3);
    index.configure([], chapters, []);
    expect(index.outlines).toBe(2);
    index.open("c2", [c]);
    expect(index.outlines).toBe(2);
    index.configure([], [chapters[0], chapters[2]], []);
    expect(index.outlines).toBe(0);
  });
  it("按最长名字匹配，删去本章定义后立即回退到另一章，再到素材", () => {
    const index = fixture();
    expect(index.find("顾白在等", 0)?.note).toEqual(a);
    expect(index.find("见顾白鹭", 1)?.note).toEqual(c);
    index.edit([]);
    expect(index.find("顾白", 0)?.note).toEqual(b);
    expect(
      index.candidates("person", "顾白").map((item) => item.content),
    ).toEqual(["长兄", "剑客"]);
    index.open("c1", [b]);
    index.edit([]);
    expect(index.find("顾白", 0)?.target).toBe(card.id);
    index.open("c2", [c]);
    index.edit([]);
    expect(index.find("顾白鹭", 0)?.target).toBe(card.id);
    expect(index.notes()).toEqual([]);
  });
  it("本章修改、空章以及已删章节均优先于迟到的整书注释", () => {
    const index = new ReferenceIndex();
    index.configure([], chapters, []);
    index.open("c0", [a]);
    index.edit([]);
    index.open("c1", []);
    const local = note(1, "#重逢：湖边");
    index.edit([local]);
    expect(index.hydrate([a, b, c])).toBe(true);
    expect(index.notes()).toEqual([local, c]);
    expect(index.find("顾白", 0)).toBeUndefined();
    index.configure([], chapters.slice(0, 2), []);
    expect(index.notes()).toEqual([local]);
    expect(index.hydrate([a, b, c])).toBe(false);
    expect(index.find("顾白鹭", 0)).toBeUndefined();
  });
  it("更改目录顺序、标题或素材后，引用来源与候选顺序一起变化", () => {
    const index = fixture();
    index.open("c2", [c]);
    const renamed = { ...chapters[1], title: "重逢" };
    index.configure([card], [renamed, chapters[0], chapters[2]], []);
    expect(index.notes()).toEqual([c, b, a]);
    expect(index.find("顾白", 0)?.source).toContain("重逢");
    expect(index.candidates("outline", "重逢")[0]?.target).toBe("c1");
    index.configure([{ ...card, title: "柳如烟" }], chapters, []);
    expect(index.find("顾白", 0)?.note).toEqual(a);
    expect(index.find("柳如烟", 0)?.target).toEqual(card.id);
  });
  it("切章、等价注释、字数回执复用未变的引用，订阅快照保持稳定", () => {
    const index = fixture();
    const entry = index.find("顾白鹭", 0);
    const snapshot = index.notes();
    expect(index.edit([{ ...a }])).toBe(false);
    expect(
      index.configure(
        index.cards,
        chapters.map((ch) => ({ ...ch, words: 20 })),
        [],
      ),
    ).toBe(false);
    expect(index.notes()).toBe(snapshot);
    index.open("c1", [{ ...b }]);
    expect(index.find("顾白鹭", 0)).toBe(entry);
    expect(index.notes()).toEqual([b, a, c]);
    expect(index.edit([{ ...b, line: 5 }])).toBe(true);
    expect(index.find("顾白", 0)?.source).toContain("第 5 段");
    index.open("c0", [a]);
    expect(index.notes()[1].line).toBe(5);
  });
  it("同一本书重开后，旧请求的内容和错误都不会进入新会话", async () => {
    const refs = new References();
    const enter = () => {
      refs.configure([], chapters, []);
      refs.open("c0", Text.of([""]));
    };
    enter();
    const result: Margins = { notes: [b], revision: 2, titles: {} };
    const previous = refs.hydrate(Promise.resolve(result), 2);
    const failure = refs.hydrate(Promise.reject(new Error("上次请求失败")), 2);
    refs.reset();
    enter();
    await Promise.all([previous, failure]);
    expect(refs.notes()).toEqual([]);
    await expect(refs.hydrate(Promise.resolve(result), 3)).rejects.toThrow(
      "版本已过期",
    );
    await refs.hydrate(
      Promise.resolve({ ...result, revision: 3, notes: [c] }),
      3,
    );
    expect(refs.notes()).toEqual([c]);
  });
});

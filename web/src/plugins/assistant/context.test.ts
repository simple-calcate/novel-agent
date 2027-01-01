import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import {
  around,
  chapterPage,
  markPlace,
  matchesPlace,
  privateAccess,
  selectionText,
} from "./context";
import { prose } from "../../editor/notation";

describe("分享前先识别完整的原段", () => {
  const source = "／／ 私下的念头\n河上🌊。 // 秘密\n\n// 另一处秘密\n阿照。";
  const doc = Text.of(source.split("\n"));
  const at = {
    book: "b",
    chapter: "c",
    doc,
    from: source.indexOf("念头"),
    to: doc.length,
  };
  it("对话只保留选段，采纳仍核对原文版本、作品、章节和光标", () => {
    const noSelection = markPlace({ ...at, to: at.from });
    expect(noSelection).not.toHaveProperty("doc");
    expect(noSelection.selection).toBeUndefined();
    const selected = {
      ...at,
      from: source.indexOf("河"),
      to: source.indexOf("。") + 1,
    };
    const mark = markPlace(selected);
    expect(mark.selection?.toString()).toBe("河上🌊。");
    expect(mark.line).toBe(2);
    expect(matchesPlace(mark, selected)).toBe(true);
    expect(markPlace(selected).edition).toBe(mark.edition);
    expect(matchesPlace(mark)).toBe(false);
    for (const changed of [
      { book: "other" },
      { chapter: "other" },
      { from: 3 },
      { to: 7 },
      { doc: Text.of(source.split("\n")) },
      { doc: doc.replace(0, 1, Text.of(["新"])) },
    ])
      expect(matchesPlace(mark, { ...selected, ...changed })).toBe(false);
  });
  it("选区从思路中间开始，或在思路中间结束", () => {
    const access = { ...privateAccess, context: "selection" as const };
    expect(selectionText(at, access)).toBe("河上🌊。 \n阿照。");
    expect(
      selectionText({ ...at, to: source.indexOf("念头") + 2 }, access),
    ).toBe("");
    expect(
      selectionText({ ...at, to: source.indexOf("另一处") + 3 }, access),
    ).not.toMatch(/念头|秘密|另一处/);
    expect(selectionText(at, { ...access, notes: true })).toContain(
      "（思路）念头",
    );
    expect(selectionText(at, privateAccess)).toBe("");
  });
  it("以公开字符为分页单位，段号仍能回到未过滤前的原段", () => {
    expect(chapterPage(source, false, 0, 3)).toEqual({
      text: "河上🌊",
      line: 2,
      offset: 0,
      next: 3,
    });
    expect(chapterPage(source, false, 5, 8)).toEqual({
      text: "\n阿照。",
      line: 5,
      offset: 5,
      next: null,
    });
    for (let size = 1; size <= 9; size++) {
      let seen = "",
        offset: number | null = 0;
      while (offset !== null) {
        const page = chapterPage(source, false, offset, size);
        seen += page.text;
        offset = page.next;
      }
      expect(seen).toBe(prose(source));
    }
    expect(chapterPage(source, true, 0).text).toContain("（思路）秘密");
    expect(chapterPage(source, false, 1e9).text).toBe("");
  });
  it("附近正文按完整字符计算，长行不会把罕见人名切成半个字符", () => {
    const text = "𠮷".repeat(2421) + "闸门打开。" + "🌊".repeat(1800);
    const from = text.indexOf("闸");
    const doc = Text.of([text + " // 绝密", "🌫".repeat(400)]);
    const excerpt = selectionText(
      { ...at, doc, from, to: from },
      {
        ...privateAccess,
        context: "nearby",
      },
    );
    expect(excerpt).toContain("闸门打开。");
    expect(Array.from(excerpt)).toHaveLength(2000);
    expect(excerpt).not.toMatch(/绝密|[\ud800-\udfff]/u);
    expect(around("🌊潮🌊水🌙", 1, 3, 2)).toBe("🌊潮🌊");
    expect(around("🌊潮🌊水🌙", 6, 3, 2)).toBe("🌊水🌙");
    expect(around("🌊潮🌊水🌙", 8, 2, 6)).toBe("水🌙");
  });
});

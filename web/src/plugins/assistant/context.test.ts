import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { chapterPage, privateAccess, selectionText } from "./context";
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
});

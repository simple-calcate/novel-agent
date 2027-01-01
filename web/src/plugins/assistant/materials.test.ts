import { describe, expect, it } from "vitest";
import type { Card, Margin } from "../../host/protocol";
import { findMaterials, materialPage } from "./materials";

const card: Card = {
  id: "m",
  title: "沈砚",
  content: "守灯人",
  category: "person",
  updatedAt: 1,
  anchor: {
    chapter: "c",
    revision: 3,
    selection: { anchor: 0, head: 4 },
    quote: "锚点里的私人原句",
  },
};
const note = (text: string): Margin => ({
  chapter: "c",
  line: 1,
  from: 0,
  to: text.length,
  text,
});

describe("只把命中处和本轮允许查看的资料交给模型", () => {
  it("十张卡都提过沈砚，仍能找到最后的沈砚本人，保留同级顺序", () => {
    const mentions = Array.from({ length: 10 }, (_, i) => ({
      ...card,
      id: "m" + i,
      title: "水手" + i,
      content: "与沈砚相识",
    }));
    const results = findMaterials(
      [...mentions, { ...card, title: "沈砚的父亲", id: "f" }, card],
      undefined,
      "person",
      "沈砚",
    ).map((m) => m.view);
    expect(results.map((x) => x.title)).toEqual([
      "沈砚",
      "沈砚的父亲",
      "水手0",
      "水手1",
      "水手2",
    ]);
    expect(JSON.stringify(results)).not.toContain("私人原句");
    expect(findMaterials([card], undefined, "world", "沈砚")).toEqual([]);
    expect(
      findMaterials([{ ...card, category: "prose" }], undefined, "", ""),
    ).toEqual([]);
  });
  it("长文按原文坐标查找，特殊符号按字面匹配，保留命中处的左右文", () => {
    const content =
      "İ🌊".repeat(3500) + "只认 Kai-[42].* 为信物" + "🌒".repeat(1803);
    const [hit] = findMaterials(
      [{ ...card, content }],
      undefined,
      "",
      "kAI-[42].*",
    );
    expect(hit.view.content).toContain("只认 Kai-[42].* 为信物");
    expect(hit.view).toMatchObject({ partial: true, next: 0 });
    expect(Array.from(hit.view.content)).toHaveLength(1800);
    expect(hit.view.content).not.toMatch(/[\ud800-\udfff]/u);
    expect(
      findMaterials([{ ...card, content }], undefined, "", "Kai.*"),
    ).toHaveLength(0);
  });
  it("只读随文思路须授权，关键词在长思路末尾也能找到", () => {
    const notes = () => [
      note("@沈砚：" + "潮起。".repeat(1500) + "永不登岸。"),
    ];
    expect(findMaterials([card], undefined, "", "永不登岸")).toEqual([]);
    const [hit] = findMaterials([card], notes, "person", "永不登岸");
    expect(hit.view).toMatchObject({
      title: "沈砚",
      readOnly: true,
      partial: true,
    });
    expect(hit.view).not.toHaveProperty("id");
    expect(hit.view.content).toMatch(/永不登岸。$/u);
    expect(Array.from(hit.view.content)).toHaveLength(1000);
    expect(findMaterials([card], notes, "world", "永不登岸")).toHaveLength(0);
  });
  it("整卡读取使用字符偏移，禁止未经查找、跳页、跨分类和新旧版本拼接", () => {
    const c = {
      ...card,
      content: "🌫".repeat(5999) + "潮起" + "🌙".repeat(5999) + "落",
    };
    const known = { card: c, next: 0 };
    expect(materialPage([c], undefined, "", 0).error).toBeTruthy();
    expect(materialPage([c], known, "world", 0).error).toBeTruthy();
    expect(materialPage([c], known, "", 6000).error).toBeTruthy();
    const first = materialPage([c], known, "person", 0).view!;
    expect(first.next).toBe(6000);
    expect(first.content.endsWith("潮")).toBe(true);
    expect(first).not.toHaveProperty("anchor");
    expect(
      materialPage(
        [{ ...c, content: "改了" }],
        { card: c, next: first.next },
        "",
        6000,
      ).error,
    ).toBeTruthy();
    const second = materialPage(
      [c],
      { card: c, next: first.next },
      "",
      6000,
    ).view!;
    expect(second.next).toBe(12000);
    const last = materialPage(
      [c],
      { card: c, next: second.next },
      "",
      12000,
    ).view!;
    expect(last.next).toBeNull();
    expect(first.content + second.content + last.content).toBe(c.content);
    expect(
      materialPage([{ ...c, updatedAt: 2 }], known, "", 0).error,
    ).toBeTruthy();
  });
});

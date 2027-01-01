import { Text } from "@codemirror/state";
import { describe, it, expect } from "vitest";
import { followIntent, kindOf, matchItem, timing } from "./intent";
import { changed } from "./pause";
import {
  decodeReview,
  lookupTerms,
  passage,
  reviewContext,
  reviewMessages,
} from "./review";
import type { Card, FollowItem } from "../../../host/protocol";
const doc = (s: string) => Text.of(s.split("\n"));
const make = (text: string, id = text): FollowItem => ({
  id,
  chapter: "a",
  text,
  kind: kindOf(text),
  createdAt: 1,
  status: "open",
  source: "author",
});
const card: Card = {
  id: "p",
  title: "阿照",
  content: "从未识字。 // 不对外的思路",
  category: "person",
  updatedAt: 1,
};

describe("长期事项", () => {
  it("自然表达和作者的指定操作才会触发，普通讨论与试装不进入事项", () => {
    expect(followIntent("请帮我记住，下一章让小舟登场；地点：玉桥。")).toEqual({
      type: "remember",
      items: ["下一章让小舟登场", "地点：玉桥。"],
      alsoWork: false,
    });
    expect(followIntent("后面记得让沈霜出场")).toMatchObject({
      type: "remember",
    });
    expect(followIntent("我想加入一个人物叫薄荷")).toMatchObject({
      type: "remember",
    });
    expect(followIntent("这条伏笔以后再收")).toMatchObject({
      type: "remember",
    });
    expect(followIntent("帮我写下一章大纲，记得回收邮戳的伏笔。")).toEqual({
      type: "remember",
      items: ["下一章 · 回收邮戳的伏笔"],
      alsoWork: true,
    });
    expect(followIntent("还有什么没写？")).toEqual({ type: "show" });
    expect(followIntent("停笔后自动检查一下")).toEqual({ type: "watch" });
    expect(followIntent("我写完了")).toEqual({ type: "inspect" });
    expect(followIntent("把玉桥那一项标为完成")).toMatchObject({
      type: "mark",
      status: "done",
      fragment: "玉桥",
    });
    for (const q of [
      "你记得我叫什么吗？",
      "还记得上次的大纲吗？",
      "记住你以后叫阿墨",
      "故事里有一句「记住，别回头」",
      "去掉眼镜",
      "写一段主角回忆",
      "下一章让她去码头合适吗？",
      "帮我看看大纲",
    ])
      expect(followIntent(q)).toBeUndefined();
    expect(
      matchItem([make("沈霜回家"), make("沈霜复仇")], "沈霜"),
    ).toBeUndefined();
  });
  it("区分明确出场要求、临时讨论和补充给子对话的约束", () => {
    expect(followIntent("旧渡口的那盏灯还没解释，这件事帮我记一下。")).toEqual({
      type: "remember",
      items: ["旧渡口的那盏灯还没解释"],
      alsoWork: false,
    });
    for (const statement of [
      "我想在文中加入一个叫阿颜的角色",
      "我打算把黑港写进故事里",
      "我想让沈霜在渡口露面",
      "我准备在故事中加入一处名为海隅的地点",
    ]) {
      expect(followIntent(statement)).toEqual({
        type: "remember",
        items: [statement],
        alsoWork: false,
      });
    }
    for (const question of [
      "下一章让阿禾登场合适吗",
      "我想让沈霜在渡口露面怎么样",
      "我记得他叫什么来着？",
    ]) {
      expect(followIntent(question)).toBeUndefined();
    }
    expect(followIntent("补充，记得让船夫在大纲结尾登场")).toEqual({
      type: "remember",
      items: ["让船夫在大纲结尾登场"],
      alsoWork: true,
    });
  });
  it("只查本书的跟进，可限定人物、地点或伏笔，也允许直接问未完成的事件", () => {
    expect(followIntent("还有哪些未完成的事件？")).toEqual({ type: "show" });
    expect(followIntent("我之前让你记住的事有哪些？")).toEqual({
      type: "show",
    });
    expect(followIntent("哪些人物还没出场")).toEqual({
      type: "show",
      kinds: ["person"],
    });
    expect(followIntent("还有哪些伏笔没收？")).toEqual({
      type: "show",
      kinds: ["thread"],
    });
    expect(followIntent("还有什么地点和人物没写到？")).toEqual({
      type: "show",
      kinds: ["person", "place"],
    });
    expect(followIntent("哪些人物适合在这里登场？")).toBeUndefined();
    expect(followIntent("帮我写这章大纲，记得下一章写沈霜出场")).toMatchObject({
      items: ["下一章写沈霜出场"],
    });
  });
  it("已过期和未到期的交代有不同含义", () => {
    const ids = ["a", "b", "c", "d"];
    expect(timing(make("下一章去旧渡口"), ids, "a")).toBe("future");
    expect(timing(make("下一章去旧渡口"), ids, "b")).toBe("now");
    expect(timing(make("第三章提到林舟"), ids, "c")).toBe("now");
    expect(timing(make("本章回收伏笔"), ids, "d")).toBe("earlier");
    expect(timing(make("第十二章去渡口"), ids, "d")).toBe("future");
    expect(timing(make("下一章去旧渡口"), ["b"], "b")).toBe("unspecified");
  });
});
describe("停笔检查只用已批准的内容", () => {
  it("仅改思路、空行、缩进和撤销不触发", () => {
    const before = doc("  风。\n// 等等\n雨。 // 待办");
    expect(changed(before, doc("风。\n雨。\n\n／／ 改动"))).toBe(false);
    expect(changed(before, doc("风。\n雨。"))).toBe(false);
    expect(changed(before, doc("风。\n雨。停了。"))).toBe(true);
    expect(changed(before, before)).toBe(false);
  });
  it("先过滤整行，再按最后编辑位置限长；跨页轮流检查，书外和未来事项不带出", () => {
    const text = "船。 // " + "不能外发".repeat(3010) + "\n抵达渡口。";
    expect(
      passage(doc(text), text.length - 10).lines.map((l) => l.text),
    ).toEqual(["船。", "抵达渡口。"]);
    const content = doc("阿照在渡口读完了信。 // 草稿\n// 隐私");
    const rows = [
      make("阿照要登场"),
      make("下一章让许默出场"),
      { ...make("暂缓内容"), status: "later" as const },
      { ...make("已经完成"), status: "done" as const },
    ];
    const c = reviewContext(
      content,
      0,
      "标题",
      rows,
      [card],
      { title: "上一章", text: "阿照的来历。 // 隐藏注释" },
      0,
      ["a", "b"],
      "a",
    );
    const msg = JSON.stringify(reviewMessages(c));
    expect(msg).toMatch(/阿照的来历/u);
    expect(msg).not.toMatch(
      /许默|草稿|隐私|隐藏注释|不对外的思路|暂缓内容|已经完成/u,
    );
    expect(lookupTerms(c, [card])).toEqual(["阿照"]);
    const many = Array.from({ length: 26 }, (_, n) =>
      make("任务" + n, "t" + n),
    );
    expect(reviewContext(content, 1, "标题", many, []).remaining).toBe(2);
    expect(
      reviewContext(content, 1, "标题", many, [], undefined, 1).items[0].id,
    ).toBe("t24");
  });
  it("只展示能回到正文的证据，设定冲突必须有对照句，节选不判整章缺失", () => {
    const text = "🌙 阿照读完了信。 // 非公开内容";
    const c = reviewContext(
      doc(text),
      text.length,
      "雾里",
      [make("读信")],
      [card],
    );
    const row = {
      type: "conflict",
      title: "阿照识字吗？",
      quote: "读完了信。",
      basis: "从未识字。",
      advice: "先请人代读。",
    };
    const decode = (r: unknown) =>
      decodeReview(JSON.stringify({ findings: [r] }), c).findings;
    const f = decode(row)[0];
    expect(f.from).toBe(text.indexOf(row.quote));
    expect(f.source).toBe("阿照");
    expect(decode({ ...row, basis: "模型虚构" })).toHaveLength(0);
    expect(decode({ ...row, quote: "非公开内容" })).toHaveLength(0);
    expect(decode({ ...row, type: "seen", item: "A2" })).toHaveLength(0);
    expect(
      decode({ ...row, type: "seen", item: "A1", quote: "阿照" }),
    ).toHaveLength(0);
    expect(decode({ ...row, type: "apply" })).toHaveLength(0);
    const missing = { type: "missing", item: "A1", advice: "还没见到收信人。" };
    expect(decode(missing)).toHaveLength(1);
    c.omitted = true;
    expect(decode(missing)).toHaveLength(0);
    expect(() => decodeReview("没问题", c)).toThrow();
  });
  it("长人物卡保留身份和本场地点的依据，两段分别取证且共用 500 字", () => {
    const who = {
      ...card,
      content:
        "守灯人。 // 机密\n" +
        "潮起又落。".repeat(230) +
        "\n／／ 青桐渡的隐藏真相\n" +
        "自此不可在青桐渡点灯。 // 结局暂不公开",
    };
    const where = {
      ...card,
      id: "dock",
      category: "world",
      title: "青桐渡",
      content: "渡口。",
    };
    const scene = doc("阿照在青桐渡点亮了油灯。 // 别发");
    const c = reviewContext(scene, 3, "渡口", [], [who, where]);
    const data = JSON.parse(reviewMessages(c)[1].content!);
    const person = data.参考.find((r: { 标题: string }) => r.标题 === "阿照");
    expect(person.内容).toContain("守灯人");
    expect(person.相关节选).toContain("不可在青桐渡点灯");
    expect(
      Array.from(person.内容 + person.相关节选).length,
    ).toBeLessThanOrEqual(500);
    expect(JSON.stringify(data)).not.toMatch(/机密|隐藏真相|暂不公开|别发/u);
    const check = (basis: string) =>
      decodeReview(
        JSON.stringify({
          findings: [
            {
              type: "conflict",
              title: "点灯",
              advice: "需要解释破例的原因。",
              quote: "点亮了油灯",
              basis,
            },
          ],
        }),
        c,
      ).findings;
    expect(check("不可在青桐渡点灯")[0].source).toBe("阿照");
    expect(check("青桐渡的隐藏真相")).toHaveLength(0);
    expect(check("守灯人。自此不可")).toHaveLength(0);
    const none = reviewContext(scene, 3, "渡口", [], []);
    expect(none.references).toEqual([]);
  });
});

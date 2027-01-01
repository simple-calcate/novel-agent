import { describe, expect, it } from "vitest";
import type {
  TopicHead,
  TopicExchange,
  TopicTask,
  FollowItem,
} from "../../../host/protocol";
import { arbitrate, resolveTopic } from "./match";
import { withQuote } from "../agents/history";
import { authorRequest } from "./intent";
import {
  facts,
  remember,
  recap,
  linkedItems,
  localLookup,
  queryTerms,
  lookupWords,
  mergeNotes,
} from "./memory";
import { resumeTask, schedule, track } from "./work";

const exchange = (
  ordinal: number,
  question: string,
  answer = "",
): TopicExchange => ({
  id: "turn" + ordinal,
  ordinal,
  question,
  answer,
  state: "answered",
});
function head(id: string, title: string, detail: string): TopicHead {
  return {
    id,
    lane: "here",
    state: "open",
    updatedAt: 1,
    title,
    linked: [],
    turns: 2,
    memories: remember(
      remember([], exchange(1, title)),
      exchange(2, detail, "助手曾猜测会下雪。"),
    ),
  };
}

describe("由当前话题查回本书未完任务", () => {
  const fog = head("fog", "沈霜乘船过青桐渡", "沈霜失踪时没有带走铜铃。");
  const tax = head("tax", "沈霜和北城的税案", "账房的钥匙丢了。");
  const closed = {
    ...fog,
    id: "gone",
    state: "closed" as const,
    title: "红河谷的暗门",
  };
  const topics = [tax, fog, closed];
  it("同一主角的独立委托要分开，换角度或讨论后续仍用原话题", () => {
    const river = head(
      "river",
      "帮我整理沈霜在青桐渡的失踪案",
      "她在岸边丢了铜铃。",
    );
    const q = "帮我整理沈霜在北城税案的时间线";
    expect(resolveTopic(q, [river], river.id)).toMatchObject({
      kind: "new",
      uncertain: true,
    });
    expect(resolveTopic(q, [river, tax], river.id).topic).toBe(tax);
    for (const text of [
      "帮我换个角度梳理沈霜在青桐渡的失踪案",
      "继续整理沈霜去北城之后的时间线",
      "帮我整理沈霜在青桐渡的时间线",
      "构思沈霜带着铜铃去北城的动机",
    ])
      expect(resolveTopic(text, [river], river.id).topic).toBe(river);
    const separate = resolveTopic("换个话题，沈霜的另一件事", topics, "tax");
    expect(separate.candidates).not.toContain(tax);
  });
  it("讨论刚才的文字不会丢掉草稿，点名的旧线和明确另开仍然优先", () => {
    const draft = head("draft", "续写一句", "纸灯亮了。");
    const all = [...topics, draft];
    for (const question of [
      "先聊聊刚才的段落",
      "说说刚才那句话",
      "你帮我润色一下上一段好吗？",
      "只聊聊，先讨论这几句",
      "点评上一版",
    ])
      expect(resolveTopic(question, all, draft.id).topic).toBe(draft);
    expect(resolveTopic("说说刚才北城的税案", all, draft.id).topic).toBe(tax);
    expect(resolveTopic("换个话题，聊聊刚才那段", all, draft.id).kind).toBe(
      "new",
    );
    expect(resolveTopic("只聊聊，全新话题，纸灯亮了", all, draft.id).kind).toBe(
      "new",
    );
  });
  it("共用人物时优先地点和具体事件，指代表达跟随当前任务", () => {
    for (const text of [
      "回到沈霜在青桐渡失踪的那晚",
      "铜铃后来落到谁手里？",
      "说回渡口，那时沈霜失踪多久了？",
    ]) {
      expect(resolveTopic(text, topics, "tax")).toMatchObject({
        kind: "resume",
        topic: { id: "fog" },
      });
    }
    for (const text of [
      "那她呢？",
      "改成雨夜",
      "再写一个版本",
      "下一步呢",
      "继续",
      "为什么？",
      "她是怎么拿到账房钥匙的？",
    ])
      expect(resolveTopic(text, topics, "tax")).toMatchObject({
        kind: "continue",
        topic: { id: "tax" },
      });
    for (const text of [
      "换个话题，沈霜的身世。",
      "全新话题，沈霜为什么去青桐渡？",
      "你觉得西域商队如何过冬？",
      "给我列红河谷的暗门",
    ])
      expect(resolveTopic(text, topics, "fog").kind).toBe("new");
  });
  it("只有同类写作动作不会混入别的故事，档案中的稀有物件可接回一个旧任务", () => {
    const a = head("a", "请帮我整理山中道观的时间线", "整理石门的线索");
    expect(resolveTopic("帮我整理白塔失火案的时间线", [a], "a").kind).toBe(
      "new",
    );
    const result = resolveTopic("回到青玉扳指失窃那天", topics, "tax", [
      {
        topic: "fog",
        memory: { kind: "event", ordinal: 1, text: "青玉扳指曾在这里失窃" },
      },
      {
        topic: "gone",
        memory: { kind: "event", ordinal: 1, text: "回到青玉扳指失窃那天" },
      },
    ]);
    expect(result.topic).toBe(fog);
    expect(result.candidates).not.toContain(closed);
    expect(lookupWords("𠮷宁去了" + "春光".repeat(3500) + "金陵渡")).toContain(
      "金陵",
    );
    expect(queryTerms("此前的答复\n> 北城的税案\n\n谈青桐渡吧")).not.toContain(
      "北城",
    );
  });
  it("长输入含大量不同词时仍能按结尾点名的线索接回话题", () => {
    const detail = Array.from({ length: 1650 }, (_, i) =>
      String.fromCodePoint(0x5400 + i),
    ).join("");
    for (const length of [940, 1650]) {
      const request =
        "𠮷宁" + detail.slice(0, length) + "。最后还是说回青桐渡。";
      const keys = lookupWords(request);
      expect(keys).toContain("𠮷宁");
      expect(keys).toContain("青桐");
      expect(keys).toHaveLength(32);
      expect(resolveTopic(request, topics, "tax").topic).toBe(fog);
      expect(
        resolveTopic(
          request,
          [tax],
          "tax",
          [],
          exchange(3, "再多说一些", "烛光".repeat(140) + "青桐渡"),
        ).topic,
      ).toBe(tax);
    }
  });
  it("判别失败、序号越界或被操纵的结果均不能读入额外话题", async () => {
    const local = resolveTopic("南风里寒鸦飞过。", topics, "tax");
    expect(local.uncertain).toBe(true);
    for (const value of [
      "1",
      "不是 JSON",
      '{"topic":-1}',
      '{"topic":"2"}',
      '{"topic":999}',
      '{"topic":1.1}',
      '{"topic":1,"tools":["read_chapter"]}',
    ]) {
      const actual = await arbitrate(local, "冰灯", "tax", async () => value);
      expect(actual).toBe(local);
    }
    expect(
      await arbitrate(local, "冰灯", "tax", async () => {
        throw Error("超时");
      }),
    ).toBe(local);
    const unambiguous = resolveTopic("继续", topics, "fog");
    let called = false;
    await arbitrate(unambiguous, "继续", "fog", async () => {
      called = true;
      return "";
    });
    expect(called).toBe(false);
  });
});

describe("有出处的摘要和未完成工作", () => {
  it("单发引用和连续引用多段都保留出处，不把旧答复变成作者设定或分流依据", async () => {
    const old = "女主真名是小满。\n\n她从未离开北城。";
    const only = withQuote("", old, "答复")!.trim();
    expect(authorRequest(only)).toBe("");
    expect(facts(exchange(1, only))).toEqual([]);
    expect(lookupWords(only)).toEqual([]);
    const current = "全新话题，沈霜的妹妹名叫沈禾。";
    const cited = withQuote(
      withQuote(current, old, "答复")!,
      "梳理北城税案。",
      "原问",
    )!;
    expect(authorRequest(cited)).toBe(current);
    expect(authorRequest(cited.replaceAll("\n", "\r\n"))).toBe(current);
    expect(facts(exchange(1, cited)).map((m) => m.text)).toEqual([
      "沈霜的妹妹名叫沈禾。",
    ]);
    const tax = head("tax", "北城税案", "小满从未离开北城。");
    expect(resolveTopic(cited, [tax], tax.id).kind).toBe("new");
    const uncertain = resolveTopic("冰灯", [tax], tax.id);
    expect(uncertain.uncertain).toBe(true);
    let decision = "";
    await arbitrate(
      uncertain,
      withQuote("冰灯", old, "答复")!,
      tax.id,
      async (input) => {
        decision = input;
        return '{"topic":0}';
      },
    );
    expect(JSON.parse(decision).question).toBe("冰灯");
  });
  it("关闭本机记录时也优先召回少见物件，不查助手的假设", () => {
    const turns = Array.from({ length: 54 }, (_, i) =>
      exchange(
        i + 1,
        i === 1 ? "扳指是张七留下的。" : "沈霜在渡口的第" + (i + 1) + "日。",
        "也许是另一枚扳指。",
      ),
    );
    const found = localLookup(
      [{ id: "fog", turns }],
      ["沈霜", "霜在", "在渡", "渡口", "扳指"],
    );
    expect(found).toHaveLength(24);
    expect(found[0].memory.text).toBe("扳指是张七留下的。");
    expect(found[1].memory.ordinal).toBe(54);
    expect(JSON.stringify(found)).not.toContain("也许");
  });
  it("引用、设想、模型建议都不会变成停笔核对的作者约定", () => {
    const quote =
      "此前的答复\n> 沈霜去过青桐渡。\n\n只聊聊，全新话题，沈霜去过青桐渡。";
    const fog = head("river", "沈霜去过青桐渡", "她从前在此定居。");
    expect(resolveTopic(quote, [fog], fog.id).kind).toBe("new");
    expect(facts(exchange(1, quote)).map((m) => m.text)).toEqual([
      "沈霜去过青桐渡。",
    ]);
    const notes = facts(
      exchange(
        1,
        "此前的答复\n> 她从来没有见过南岸。\n\n如果沈霜是凶手呢？她的真名是秋山。",
        "也许她是信使。",
      ),
    );
    expect(
      notes
        .filter((m) => m.kind !== "goal" && m.kind !== "proposal")
        .map((m) => m.text),
    ).toEqual(["她的真名是秋山。"]);
    expect(notes.find((m) => m.kind === "proposal")?.text).toBe(
      "也许她是信使。",
    );
    expect(JSON.stringify(notes)).not.toContain("南岸");
  });
  it("很多轮以后，原意、近期更正、查询命中和不同类型的约定各有位置", () => {
    let memories = remember([], exchange(1, "留一场无声的告别。"));
    for (let i = 2; i < 90; i++)
      memories = remember(
        memories,
        exchange(i, "第" + i + "日必须归还一件旧物。", "可以给它编号。"),
      );
    expect(memories.length).toBeLessThanOrEqual(48);
    const notes = mergeNotes(memories, [
      { kind: "rule", ordinal: 21, text: "更正，沈霜只在渡口见过他。" },
      { kind: "pending", ordinal: 3, text: "还没有取回铜铃。" },
      { kind: "person", ordinal: 4, text: "弟弟叫沈行。" },
      { kind: "place", ordinal: 5, text: "那是白沙岛。" },
      { kind: "event", ordinal: 6, text: "海堤坍塌。" },
      { kind: "event", ordinal: 9, text: "海堤坍塌。" },
    ]);
    const top = recap(
      { total: 89, turns: [], memories: notes, pending: [] },
      84,
      "沈霜的铜铃去哪了？",
    )
      .slice(0, 12)
      .join("\n");
    for (const text of [
      "无声的告别",
      "更正",
      "铜铃",
      "弟弟",
      "白沙岛",
      "第9轮",
    ])
      expect(top).toContain(text);
    expect(top).not.toContain("第6轮");
    expect(top).not.toContain("第85轮");
  });
  it("跟进只取仍开放的本线事项，已处理和未确认的建议均排除", () => {
    const task = head("a", "沈霜乘船过青桐渡", "向船夫打听人。");
    task.linked = ["linked", "done", "later", "suggested"];
    const item = (
      id: string,
      text: string,
      status: FollowItem["status"] = "open",
    ): FollowItem => ({
      id,
      text,
      status,
      kind: "person",
      chapter: "c",
      createdAt: 0,
      source: "author",
    });
    expect(
      linkedItems(
        task,
        [
          item("linked", "收回风铃"),
          item("done", "沈霜到港", "done"),
          item("later", "船夫回家", "later"),
          item("suggested", "沈霜来信", "suggested"),
          item("b", "北城税案"),
          item("a", "青桐渡的画像"),
        ],
        "此前的答复\n> 北城税案已结。\n\n然后呢？",
      ).map((i) => i.id),
    ).toEqual(["linked", "a"]);
  });
  it("未完成的各项按原任务归并，另开讨论和较早回包不抹掉仍在等待的工作", () => {
    const team = schedule(
      { series: true, tasks: [{ role: "outline", goal: "写场景大纲" }] },
      true,
      ["清晨", "黄昏"],
    );
    const seed = head("a", "在渡口相遇", "沈霜坐船。");
    const first = track(seed, "t1", 1, 1, "waiting", team);
    const pending = track(first, "t2", 2, 2, "paused", schedule("talk"));
    expect(pending.state).toBe("waiting");
    const all = pending.tasks as TopicTask[];
    expect(resumeTask("继续第1轮的任务", all)?.id).toBe("t1");
    expect(resumeTask("继续大纲", all)?.merge).toBe(true);
    expect(resumeTask("黄昏", all)?.root).toBe(1);
    expect(resumeTask("只聊聊，天气好吗？", all)).toBeUndefined();
    const resumed = track(
      { ...pending, turns: 3 },
      "t3",
      3,
      1,
      "running",
      all[1],
    );
    expect(resumed.tasks?.map((t) => t.id)).toEqual(["t3", "t2"]);
    const done = track(resumed, "t3", 3, 1, "answered", team);
    expect(done.state).toBe("paused");
    expect(done.tasks?.map((t) => t.id)).toEqual(["t2"]);
  });
});

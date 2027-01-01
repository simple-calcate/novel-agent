import { expect, it } from "vitest";
import { Text } from "@codemirror/state";
import { allowance, prepare, BudgetExceeded } from "./budget";
import { blankHistory, remember, type TopicHistory } from "./memory";
import type { Message, Model } from "../connection";
import { workerModel } from "../connection";
import { narrowReview } from "../follow/budget";
import { decodeReview, reviewContext } from "../follow/review";

const model: Model = {
  endpoint: "http://localhost/v1",
  model: "main",
  key: "",
  tools: true,
  contextTokens: 4096,
  worker: "child",
  workerTokens: 16384,
};
const signal = new AbortController().signal;
const now: Message[] = [
  { role: "system", content: "角色" },
  { role: "user", content: "问青桐渡的铜铃" },
];
const count = async (_: Model, parts: string[]) => ({
  encoding: "measured",
  parts: parts.map((s) => s.length),
  tools: 0,
});
function thread(n: number) {
  const history: TopicHistory = blankHistory();
  for (let i = 1; i <= n; i++) {
    const t = {
      ordinal: i,
      id: "id" + i,
      state: "answered" as const,
      question:
        i === 1
          ? "沈霜从未识字。她要去青桐渡。铜铃的伏笔待回收。"
          : "第" + i + "个细节",
      answer: "第" + i + "次答复" + "河".repeat(108),
    };
    history.turns.push(t);
    history.memories = remember(history.memories, t);
    history.total++;
  }
  return history;
}

it("由实际分词的输入量触发整理，同样的历史按主模型和子模型窗口分别处理", async () => {
  const history = thread(26);
  const large = await prepare(
    workerModel(model),
    now,
    [],
    signal,
    history,
    count,
  );
  expect(large.stats.turns).toBe(26);
  expect(large.stats.facts).toBe(0);
  expect(large.messages[1].content).toBe(history.turns[0].question);
  const small = await prepare(model, now, [], signal, history, count);
  expect(small.stats.turns).toBeGreaterThan(4);
  expect(small.stats.turns + small.stats.omitted).toBe(26);
  expect(small.stats.omitted).toBeGreaterThan(0);
  expect(small.stats.input).toBeLessThanOrEqual(allowance(model).input);
  expect(small.messages.at(-2)?.content).toBe(history.turns.at(-1)?.answer);
  expect(small.messages.at(-1)?.content).toContain("沈霜从未识字");
  expect(small.messages.at(-1)?.content).toContain("伏笔待回收");
  expect(small.messages.at(-1)?.content?.endsWith("问青桐渡的铜铃")).toBe(true);
  expect(history).toEqual(thread(26));
});
it("同一模型不重复分词旧轮次，换模型、分词器或文段时只重算相应内容", async () => {
  const history = thread(5);
  const batches: number[] = [];
  const meter = async (m: Model, parts: string[]) => {
    batches.push(parts.length);
    return count(m, parts);
  };
  const ask = (m: Model) => prepare(m, now, [], signal, history, meter);
  const first = await ask(model);
  const again = await ask(model);
  expect(again).toEqual(first);
  await ask(workerModel(model));
  await ask({ ...model, encoding: "qwen2" });
  const same = await ask({ ...model, contextTokens: 8192 });
  expect(same.stats.input).toBe(first.stats.input);
  history.turns[2].answer += "下雨";
  const edited = await ask(model);
  expect(edited.stats.input).toBe(first.stats.input + 2);
  expect(batches).toEqual([12, 2, 12, 12, 2, 4]);
});
it("阈值以下保留全量，跨过阈值即给摘要留出空间；当前任务与工具结果不可拆", async () => {
  const history = thread(10);
  const { trigger, input } = allowance(model);
  const base = await prepare(model, now, [], signal, history, count);
  const adjust = async (n: number) =>
    prepare(model, now, [], signal, history, async (m, p) => ({
      ...(await count(m, p)),
      tools: n - base.stats.input,
    }));
  expect((await adjust(trigger)).stats.turns).toBe(10);
  expect((await adjust(trigger + 1)).stats.omitted).toBeGreaterThan(0);
  const active: Message[] = [
    ...now,
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          type: "function",
          id: "1",
          function: { name: "read_chapter", arguments: "{}" },
        },
      ],
    },
    { role: "tool", content: "渡".repeat(1800), tool_call_id: "1" },
    { role: "user", content: "别让她提前知道。" },
  ];
  const next = await prepare(
    model,
    active,
    ["read_chapter"],
    signal,
    history,
    count,
  );
  expect(next.messages.slice(-3)).toEqual(active.slice(-3));
  expect(next.stats.input).toBeLessThanOrEqual(input);
  await expect(
    prepare(
      model,
      [...active, { role: "user", content: "雨".repeat(input) }],
      [],
      signal,
      history,
      count,
    ),
  ).rejects.toBeInstanceOf(BudgetExceeded);
});
it("长达数千字的未完成请求能原样放下时不截断，放不下时标记省略并保留末尾改口", async () => {
  const history = thread(1);
  const task = "第2轮未完成的请求　" + "甲".repeat(1980) + "最后改成雨夜";
  history.pending.push(task);
  const large = await prepare(
    workerModel(model),
    now,
    [],
    signal,
    history,
    count,
  );
  expect(large.messages.at(-1)?.content).toContain(task);
  const small = await prepare(
    { ...model, contextTokens: 1600 },
    now,
    [],
    signal,
    history,
    count,
  );
  expect(small.stats.pending).toBe(1);
  expect(small.messages.at(-1)?.content).toContain("中段已省略");
  expect(small.messages.at(-1)?.content).toContain("最后改成雨夜");
});
it("最新一轮本身超长时保住首尾、关键词附近的原话和更早的约定，不割裂字符", async () => {
  const history = thread(2);
  const last = history.turns[1];
  last.question = "保留对话换行。\n" + "𠮷".repeat(1040) + "最后改成雪天。";
  last.answer =
    "隔岸的灯。\n" +
    "🌙".repeat(1980) +
    "铜铃藏在磨盘下。\n" +
    "潮".repeat(1950) +
    "木船没有靠岸。";
  history.memories = remember(history.memories, last);
  history.pending.push("归还渡船");
  const result = await prepare(model, now, [], signal, history, count);
  expect(result.messages).toHaveLength(2);
  expect(result.stats).toMatchObject({
    turns: 0,
    omitted: 2,
    quotedTurn: 2,
    pending: 1,
  });
  const q = result.messages.at(-1)!.content!;
  for (const text of [
    "第2轮原文节选",
    "保留对话换行。\n",
    "最后改成雪天",
    "隔岸的灯",
    "铜铃藏在磨盘下。\n",
    "木船没有靠岸",
    "沈霜从未识字",
    "归还渡船",
  ])
    expect(q).toContain(text);
  expect(q).not.toMatch(/[\ud800-\udfff\ufffd]/u);
  expect(q.endsWith(now[1].content!)).toBe(true);
  expect(result.stats.input).toBeLessThanOrEqual(allowance(model).input);
  expect(result.stats.input).toBeGreaterThanOrEqual(q.length);
  expect(last.answer).toContain("🌙".repeat(1980));
});
it("上一轮超出请求字节上限仍可提取线索，不把中断、等待中的工作当成答复", async () => {
  const history = thread(2);
  history.turns[0].answer =
    "原来的渡船。" + "雪".repeat(100000) + "铜铃是假的。" + "风".repeat(100000);
  history.turns[1].state = "paused";
  history.turns[1].answer = "未交回的材料";
  const result = await prepare(model, now, [], signal, history, count);
  expect(result.stats.quotedTurn).toBe(1);
  expect(result.messages[1].content).toContain("铜铃是假的");
  expect(result.messages[1].content).not.toContain("未交回的材料");
});
it("最新整轮几乎占满输入时也给早期设定留位置", async () => {
  const history = thread(2);
  const last = history.turns[1];
  last.answer = "天".repeat(allowance(model).input - 114) + "望着海面。";
  history.memories = remember(history.memories, last);
  const result = await prepare(model, now, [], signal, history, count);
  expect(result.stats.quotedTurn).toBe(2);
  expect(result.stats.facts).toBeGreaterThan(0);
  expect(result.messages[1].content).toContain("沈霜从未识字");
  expect(result.messages[1].content).toContain("望着海面");
});
it("接续任务时先留原始要求和进度，上一轮不能把全部空间占完", async () => {
  const history = thread(1);
  history.turns[0].answer = "潮".repeat(allowance(model).input - 110);
  history.pending = [
    "最初要求" + "雨".repeat(6000) + "仍须用第一人称",
    "决定在东岸",
    "时间线已交回",
  ];
  history.required = 3;
  const result = await prepare(model, now, [], signal, history, count);
  expect(result.stats.pending).toBe(3);
  expect(result.stats.input).toBeLessThanOrEqual(allowance(model).input);
  const output = result.messages.at(-1)!.content!;
  for (const word of [
    "最初要求",
    "仍须用第一人称",
    "决定在东岸",
    "时间线已交回",
  ])
    expect(output).toContain(word);
  const full = [
    {
      role: "system" as const,
      content: "雨".repeat(allowance(model).input - 60),
    },
    now[1],
  ];
  await expect(
    prepare(model, full, [], signal, history, count),
  ).rejects.toThrow("原始要求和进展");
});
it("隔轮追问会补回被压缩的助手建议，仍保留最近整轮、作者的更正和任务进度", async () => {
  const history = thread(3);
  const second = history.turns[1];
  const clue = "铜铃是两截拼在一起的。";
  second.answer = "𠮷".repeat(2500) + clue + "雾".repeat(2100);
  history.memories = remember(history.memories, second);
  history.pending.push("继续整理第三章的时间线", "更正，船夫在岸上。");
  history.required = 2;
  const { messages, stats } = await prepare(
    model,
    now,
    [],
    signal,
    history,
    count,
  );
  expect(stats).toMatchObject({
    turns: 1,
    omitted: 2,
    relatedTurn: 2,
    pending: 2,
  });
  expect(messages[2].content).toEqual(history.turns[2].answer);
  const prompt = messages.at(-1)!.content!;
  expect(prompt).toContain("第2轮相关原文 · 助手答复（未确认）");
  expect(prompt).toContain(clue);
  expect(prompt).toContain("沈霜从未识字");
  for (const progress of history.pending) expect(prompt).toContain(progress);
  expect(prompt).not.toMatch(/𠮷{221}|[\ud800-\udfff\ufffd]/u);
  expect(stats.input).toBeLessThanOrEqual(allowance(model).input);
});

it("很长的作者原话和最近一轮可以各取一处，但引用、未交回的答复和选文不会触发补查", async () => {
  const history = thread(4);
  const buried = "铜铃藏在墨砚后面。";
  history.turns[0].question = "潮".repeat(920) + buried + "光".repeat(990);
  history.turns[1].question =
    "此前的答复\n> " +
    "雨".repeat(250) +
    "铜铃在青桐渡的假消息。\n\n只聊聊，后来呢？";
  history.turns[2].state = "paused";
  history.turns[2].answer = "不能发送".repeat(111) + "铜铃在青桐渡的半篇草稿。";
  history.turns[3].answer = "浪".repeat(4096) + "天亮了。";
  history.memories = history.turns.reduce<TopicHistory["memories"]>(
    remember,
    [],
  );
  expect(history.memories.map((m) => m.text).join("")).not.toContain(buried);
  const { messages, stats } = await prepare(
    model,
    now,
    [],
    signal,
    history,
    count,
  );
  expect(stats).toMatchObject({ quotedTurn: 4, relatedTurn: 1, turns: 0 });
  expect(stats.input).toBeLessThanOrEqual(allowance(model).input);
  const prompt = messages.at(-1)!.content!;
  expect(prompt).toContain("第1轮相关原文 · 作者原问");
  expect(prompt).toContain(buried);
  expect(prompt).toContain("天亮了");
  expect(prompt).not.toMatch(/半篇草稿|假消息|不能发送/u);
  history.query = "此前的原问\n> 铜铃在青桐渡。\n\n只聊聊，继续。";
  const unrelated = await prepare(model, now, [], signal, history, count);
  expect(unrelated.stats.relatedTurn).toBeUndefined();
  expect(unrelated.messages.at(-1)!.content).not.toContain(buried);
});

it("英文名大小写和中文混用时，优先补回多词相邻的原句，同分时保留作者说法", async () => {
  const history = thread(4);
  const clue = "Juniper 把船票缝进袖口。";
  history.turns[0].question = "水".repeat(1100) + clue + "风".repeat(1450);
  history.turns[1].answer =
    "雨".repeat(2000) + "JUNIPER 把船票缝进袖口？" + "潮".repeat(1400);
  history.turns[2].answer =
    "墨".repeat(2350) + "Juniper 没来。" + "霜".repeat(1770);
  history.memories = history.turns.reduce<TopicHistory["memories"]>(
    remember,
    [],
  );
  const query = [
    now[0],
    { ...now[1], content: "juniper 的船票和袖口有什么关系？" },
  ];
  const { messages, stats } = await prepare(
    model,
    query,
    [],
    signal,
    history,
    count,
  );
  expect(stats.relatedTurn).toBe(1);
  expect(messages.at(-1)?.content).toContain(clue);
  expect(messages.at(-1)?.content).not.toContain("JUNIPER");
});

it("小窗口检查只接受实际发送的证据，保留原偏移，不把未抽到的地方判为缺失", () => {
  const full =
    "更远处的码头已经下雪。" +
    "𠮷".repeat(2048) +
    "石狮背后藏着铜铃。" +
    "风".repeat(2048);
  const center = full.indexOf("石狮");
  const c = reviewContext(
    Text.of([full]),
    center,
    "第三章",
    [
      {
        id: "a",
        kind: "event",
        chapter: "a",
        text: "交给船夫账簿",
        status: "open",
        source: "author",
        createdAt: 1,
      },
    ],
    [],
  );
  for (let i = 0; i < 3; i++) expect(narrowReview(c, center)).toBe(true);
  expect(c.omitted).toBe(true);
  expect(c.lines[0].text).not.toContain("更远处");
  expect(c.lines[0].text).not.toMatch(/[\ud800-\udfff]/u);
  const got = decodeReview(
    JSON.stringify({
      findings: [
        {
          type: "logic",
          title: "物件位置",
          quote: "石狮背后藏着铜铃。",
          advice: "确认位置。",
        },
        {
          type: "logic",
          title: "天气",
          quote: "更远处的码头已经下雪。",
          advice: "确认天气。",
        },
        { type: "missing", title: "交账簿", item: "A1", advice: "核对交付。" },
      ],
    }),
    c,
  );
  expect(got.findings).toHaveLength(1);
  expect(got.findings[0].from).toBe(center);
  expect(got.discarded).toBe(2);
});

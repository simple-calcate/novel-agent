import type {
  FollowItem,
  RecallKind,
  TopicExchange,
  TopicHead,
  TopicHit,
  TopicMemory,
} from "../../../host/protocol";
import { limit } from "../context";
import { authorRequest, topicText } from "./intent";
import { handoff } from "../agents/history";
import { normal } from "../follow/intent";

// Local extractive memory. A worker's idea is never promoted into a fact
// about the novel. Keep the source turn so that a later correction wins.
export const labels: Record<RecallKind, string> = {
  goal: "讨论",
  person: "人物",
  place: "地点",
  event: "事件",
  rule: "约束",
  pending: "未决",
  proposal: "助手曾建议",
};
const roles: [RecallKind, RegExp][] = [
  [
    "pending",
    /伏笔|待定|没定|未定|尚未|未完成|没写完|记得|接下来要|还要|之后要|下章|下一章|待办|待补|暂留|待回收|还没|别忘/u,
  ],
  [
    "rule",
    /改[为成]|纠正|更正|修正|其实|最终|定[为下]|必须|绝不|不能|不得|禁止|不要|不许|从未|不会|不识|不能再|只有|设定|秘密|真相|务必|保留|限定|要点|真名|约定|原来|注意/u,
  ],
  [
    "person",
    /人物|女主|男主|主角|反派|配角|人设|角色|姓名|名叫|名字|叫做|身份|岁|母亲|父亲|兄弟|姐姐|妹妹|哥哥|弟弟|师父|凶手|出场|失忆|身世/u,
  ],
  [
    "place",
    /地名|地点|位于|地处|发生地|渡口|江边|故乡|地点|抵达|回到|途经|前往|[城镇村港桥寺岛楼山江巷湖谷寺庙渡关湾院馆岭站](?:[上中下里，。！？]|$)/u,
  ],
  [
    "event",
    /事件|剧情|时间|之前|后来|结局|当年|去年|之后|发生|遇见|相遇|死亡|死于|离开|失踪|消失|灭门|背叛|归还|真凶|大火|火灾|那晚|[年月日夜章]/u,
  ],
];
const corrected =
  /更正|修改为|改[成为]|纠正|作废|推翻|取消|最终|不再|以此为准/u;
const tentative =
  /[?？]|如果|假如|假设|考虑让|要不要|能不能|好不好|会不会|合不合适|是否|可不可以|或许|也许|可能会|有可能|你觉得|你认为|给我.{0,6}(?:建议|方案)|请.{0,4}(?:梳理|起草|设计)|吗[。！\s]*$/u;

export function compact(text: string, size: number) {
  return handoff(text.replace(/\s+/gu, " ").trim(), size);
}

export function titleFor(question: string) {
  const raw = topicText(question)
    .replace(/[\p{C}\s]+/gu, " ")
    .trim();
  const lead = raw.split(/[。！？；!?]/u, 1)[0];
  const subject = lead.length >= 6 && terms(lead).size > 1 ? lead : raw;
  const short = limit(subject, 40);
  return short
    ? short + (subject.length > short.length ? "…" : "")
    : "创作讨论";
}
export function highlights(head: TopicHead) {
  const seen = new Set([normal(head.title)]);
  return head.memories
    .slice()
    .reverse()
    .filter((m) => {
      if (m.kind === "proposal" || m.kind === "goal") return false;
      const key = normal(m.text);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 6)
    .reverse();
}

export function facts(exchange: TopicExchange) {
  const { ordinal, answer, question } = exchange;
  const out: TopicMemory[] = [];
  const add = (kind: RecallKind, text: string) => {
    const value = compact(text, 180);
    if (value && !out.some((m) => m.text === value))
      out.push({ kind, ordinal, text: value });
  };
  // Quoted assistant replies and previous messages are source material.
  const raw = topicText(question);
  const chunks = raw.split(/(?<=[。！？；!?\n])\s*/u).filter((s) => s.trim());
  const seen = new Set<string>();
  // Scan the whole question, including the middle of long requests.
  // Prefer later author amendments over earlier tentative instructions.
  const perKind = new Map<RecallKind, number>();
  for (let i = chunks.length - 1; i >= 0; i--) {
    const part = chunks[i].trim();
    if (seen.has(part)) continue;
    seen.add(part);
    if (tentative.test(part)) {
      if ((perKind.get("goal") ?? 0) < 2) {
        perKind.set("goal", (perKind.get("goal") ?? 0) + 1);
        add("goal", part);
      }
      continue;
    }
    const [kind, pattern] = roles.find(([, test]) => test.test(part)) ?? [];
    if (!kind || !pattern || (perKind.get(kind) ?? 0) >= 3) continue;
    perKind.set(kind, (perKind.get(kind) ?? 0) + 1);
    const at = part.search(pattern);
    const fragment = part.length > 180 && at > 100;
    const area = fragment ? part.slice(at - 70, at + 100) : part;
    add(
      kind,
      (fragment ? "…" : "") +
        area.replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/gu, "") +
        (fragment && at + 100 < part.length ? "…" : ""),
    );
  }
  if ((ordinal === 1 || !out.length) && !out.some((m) => m.text === raw))
    add("goal", raw);
  if (chunks.length) add("goal", chunks.at(-1)!);
  if (exchange.state === "answered" && answer) {
    const suggestion = answer.replace(/^此前提出的.+草稿.*$/gmu, "").trim();
    if (suggestion) add("proposal", suggestion);
  }
  return out;
}

const weight: Record<RecallKind, number> = {
  pending: 6,
  rule: 6,
  person: 5,
  place: 5,
  event: 4,
  goal: 2,
  proposal: 1,
};
export function remember(
  previous: TopicMemory[],
  exchange: TopicExchange,
): TopicMemory[] {
  const all = [
    ...previous.filter((m) => m.ordinal !== exchange.ordinal),
    ...facts(exchange),
  ].sort((a, b) => b.ordinal - a.ordinal);
  const seen = new Set<string>();
  const newest = all[0]?.ordinal ?? 0;
  const importance = (m: TopicMemory) =>
    m.ordinal === 1 && m.kind === "goal"
      ? 20
      : weight[m.kind] +
        (m.ordinal === newest ? 7 : 0) +
        (m.kind !== "proposal" && corrected.test(m.text) ? 3 : 0);
  const unique = all.filter((m) => {
    const key = (m.kind === "proposal" ? "model" : "author") + normal(m.text);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // Reserve room for both the original intention and recent narrative.
  const base = unique.slice(0, 12);
  const kept = unique
    .slice(12)
    .sort((a, b) => importance(b) - importance(a))
    .slice(0, 36);
  return [...base, ...kept].sort((a, b) => a.ordinal - b.ordinal);
}

// Ignore generic writing verbs when matching two tasks. Keep literal words,
// names, dates, quoted titles and CJK bigrams, including unsegmented names.
const filler =
  /character|continue|suggest|chapter|outline|please|about|write|story|again|ideas|提议一下|换个话题|可不可以|what|with|this|that|next|讨论一下|整理一下|只聊聊|我想问|第一章|另一个|为什么|一下子|能不能|写一段|时间线|接下来|下一章|第一幕|帮我想|想一个|给一个|梳理|整理|核对|查找|查阅|润色|检查|校对|审读|比较|帮忙|写下|一篇|草拟|重写|扩写|改写|列出|概括|安排|构建|细化|刻画|提议|推荐|概述|整体|索引|生成|描述|看看|聊聊|想个|给出|想要|一版|另外|重新|继续|接着|上次|刚才|回到|再谈|还是|之前|那个|这个|怎么|如何|帮我|请你|试试|一份|一下|给我|可以|我想|我们|关于|大纲|细纲|剧情|情节|人物|角色|故事|人设|设计|计划|章节|正文|设定|根据|讨论|分析|需要|一起|现在|分工|起草|构思|问题|结尾|什么|应该|已经|想想|不要|记住|写作|没有|觉得|说说|地方|的是|能否|确认|写出|修改|在哪|哪个|哪里|适合|多少|哪些|一个|这段|这次|可能|结局|先说|是谁|题材|细节|一段|是否|谁来/giu;
const termLimit = 700;
export function terms(text: string) {
  const words = new Set<string>();
  const cleaned = text.toLowerCase().replace(filler, " ");
  for (const hit of cleaned.matchAll(
    /[\p{Script=Han}]+|[a-z][\w'-]{2,}|[0-9]{2,}/gu,
  )) {
    const w = hit[0];
    if (/^[a-z0-9]/u.test(w)) words.add(w);
    else {
      const chars = Array.from(w);
      for (let i = 1; i < chars.length && words.size < termLimit; i++)
        words.add(chars[i - 1] + chars[i]);
    }
    if (words.size >= termLimit) break;
  }
  return words;
}
// Look at both ends of a long prompt. Old quotations do not decide
// which task the author is addressing now.
export function queryTerms(text: string) {
  const q = authorRequest(text);
  const head = terms(limit(q, 1400));
  if (q.length <= 1400 && head.size < termLimit) return head;
  // Tokenize the ending separately. A varied first paragraph can otherwise
  // exhaust the distinct word limit before the author's final correction.
  const tail = terms(q.slice(-400));
  return new Set([
    ...Array.from(head).slice(0, termLimit - tail.size),
    ...tail,
  ]);
}
export function lookupWords(text: string) {
  return retrievalWords(queryTerms(text));
}
export function retrievalWords(query: Set<string>) {
  const words = [...query].filter((w) => w.length <= 64);
  return words.length > 32
    ? [...words.slice(0, 20), ...words.slice(-12)]
    : words;
}
// With recording off, perform the same inverse-frequency ranking without
// writing an index to disk. Reuse extracts only while their turn is live.
const localNotes = new WeakMap<TopicExchange, TopicMemory[]>();
export function localLookup(
  topics: { id: string; turns: TopicExchange[] }[],
  words: string[],
): TopicHit[] {
  const candidates: { hit: TopicHit; words: string[] }[] = [];
  const freq = new Map<string, number>();
  for (const { id, turns } of topics) {
    for (const t of turns.toReversed()) {
      let notes = localNotes.get(t);
      if (!notes) {
        notes = facts({ ...t, answer: "" });
        localNotes.set(t, notes);
      }
      for (const memory of notes) {
        const text = memory.text.toLowerCase();
        const matches = words.filter((w) => text.includes(w));
        if (!matches.length) continue;
        for (const w of matches) freq.set(w, (freq.get(w) ?? 0) + 1);
        candidates.push({ hit: { topic: id, memory }, words: matches });
      }
    }
  }
  return candidates
    .map(({ hit, words }) => ({
      hit,
      score: words.reduce((sum, w) => sum + 1 / freq.get(w)!, 0),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 24)
    .map((r) => r.hit);
}
export function mergeNotes(base: TopicMemory[], related: TopicMemory[]) {
  if (!related.length) return base;
  const found = new Set<string>();
  return [...base, ...related]
    .sort((a, b) => b.ordinal - a.ordinal)
    .filter((m) => {
      const k = (m.kind === "proposal" ? "model" : "author") + normal(m.text);
      if (found.has(k)) return false;
      found.add(k);
      return true;
    })
    .reverse();
}
export function overlap(query: Set<string>, text: string) {
  if (!query.size) return 0;
  const words = terms(text);
  let value = 0;
  for (const w of words) if (query.has(w)) value += w.length > 2 ? 2 : 1;
  return value;
}
export function linkedItems(
  head: TopicHead,
  items: FollowItem[],
  question: string,
) {
  const query = terms(
    head.title +
      " " +
      authorRequest(question) +
      " " +
      head.memories
        .filter((m) => m.kind !== "proposal")
        .slice(-6)
        .map((m) => m.text)
        .join(" "),
  );
  return items
    .filter((i) => i.status === "open")
    .map((item) => ({
      item,
      score: head.linked.includes(item.id) ? 100 : overlap(query, item.text),
    }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map((r) => r.item);
}
export type TopicHistory = {
  // Only the author's request. Worker instructions, other jobs' replies
  // and automatically attached passages are not retrieval queries.
  query?: string;
  turns: TopicExchange[];
  memories: TopicMemory[];
  total: number;
  pending: string[];
  required?: number;
  matches?: TopicMemory[];
};
export const blankHistory = (): TopicHistory => ({
  turns: [],
  memories: [],
  total: 0,
  pending: [],
});

// Rank *only* the records being condensed. Keep quoted source, provenance
// and explicit follow-ups in separate categories. Ordering is deterministic.
export function recap(history: TopicHistory, before: number, query: string) {
  const hints = queryTerms(query);
  // Resuming after a restart completes a task in a later exchange. Its
  // earlier author decisions aren't part of any full question/answer pair.
  const gaps = new Set(
    history.turns.filter((t) => t.state !== "answered").map((t) => t.ordinal),
  );
  const lines = history.memories
    .filter((m) => m.ordinal < before || gaps.has(m.ordinal))
    .map((m) => ({
      ...m,
      score:
        weight[m.kind] +
        Math.min(22, overlap(hints, m.text) * 5) +
        (m.ordinal === 1 && m.kind === "goal" ? 5 : 0) +
        (m.kind !== "proposal" && corrected.test(m.text) ? 8 : 0),
    }))
    .sort((a, b) => b.score - a.score || b.ordinal - a.ordinal);
  const old = history.turns.filter((t) => t.ordinal < before);
  const recent = old.at(-1);
  // Keep high-scoring matches first, then make space for the author's
  // original intention, a correction, and different kinds of evidence.
  const priority = [
    ...lines.slice(0, 3),
    ...(history.matches ?? [])
      .slice(0, 3)
      .map((hit) =>
        lines.find(
          (m) =>
            m.ordinal === hit.ordinal &&
            m.kind === hit.kind &&
            m.text === hit.text,
        ),
      ),
    lines.find((m) => m.kind !== "proposal" && corrected.test(m.text)),
    lines.find((m) => m.ordinal === 1 && m.kind !== "proposal"),
    ...(["pending", "person", "place", "event", "rule"] as const).map((kind) =>
      lines.find((m) => m.kind === kind),
    ),
    ...lines,
  ];
  const text = [...new Set(priority)].flatMap((m) =>
    m ? ["第" + m.ordinal + "轮 · " + labels[m.kind] + "　" + m.text] : [],
  );
  if (
    recent?.state === "answered" &&
    recent.answer &&
    !lines.some((m) => m.kind === "proposal" && m.ordinal === recent.ordinal)
  )
    text.splice(3, 0, "上次助手建议　" + compact(recent.answer, 140));
  return text;
}

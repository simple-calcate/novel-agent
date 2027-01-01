import type {
  TopicExchange,
  TopicHead,
  TopicHit,
} from "../../../host/protocol";
import { limit } from "../context";
import { normal } from "../follow/intent";
import { authorRequest, subject, requestsNewTopic } from "./intent";
import { compact, terms, queryTerms, retrievalWords } from "./memory";

const resume =
  /^(?:那|我们|先|再|好了|好吧|现在|好|好啦|请|还是|继续|接着|[\s，,]){0,6}(?:回到|回头|接回|接上|说回|再谈|接着说|接着聊|继续聊|继续说|上次|之前|那个未完|前面提到|原来那|再聊|再写|再说说|重提)|\b(?:back to|resume|pick up)\b/iu;
const continuation =
  /^(?:嗯|好|可以|那|然后|再|请|帮我|我们|只聊聊|还是|就|先|[\s，,]){0,7}(?:这个|这段|这次|这句|这样|这条|上面|这里|刚才|其[中余]|那么|在哪|哪里|去哪里|什么时候|何时|谁先|如何接|那天|他们|她们|[他她它]|接下来|接着|继续|后来|接下去|然后呢|[再多]?(?:来|想|补|给|加|说|聊|看|写|换)一|想想|改成|改[在为下]|更正|补充|改一下|能否再|再短|多一点|少一点|不对|不行|不许|不能|不要|别让|最后|为什么|如果|具体|展开|详细|能不能|前者|后者|以上|下一步|第二[种版条个]|第一个|换种|还有|换个说法|另一版|怎么做|如何改|你觉得|你认为|还有呢|哪里见面|不是|没错|没问题|就这样|对了)|^(?:再想|再写|再加|再给|再说|再来|继续|然后|那|还有|到地方后|短点|换一种|往下|好[的吧]?|对[的啊]?|行[啊吧]?|可以[了的]?|明白|是[的啊]?|嗯|go on|and |what if|why|then|how about|continue|elaborate|yes|no|next|make (?:it|that))/iu;
// Writers often discuss the last paragraph after a detour through the
// companion settings. These pointers carry no useful search terms.
const referToText =
  /^(?:请|你|帮我|麻烦|咱们|我们|先|再|就|把|来|想|接着|继续|能不能|可以|[\s，,]){0,7}(?:(?:聊聊|谈谈|说说|讲讲|看看|讨论|分析|评价|改改|修改|润色|点评|展开|聊|谈|说|讲|看|改)(?:下|一下|一说|一聊|一谈|一讲|一看)?[，,\s]*)?(?:刚才|刚刚|方才|上文|上(?:一|一个)?(?:[轮句段版条节幕]|版本)|之前那|前面那|[这那](?:一|几)?[句段版条])/u;
const switchTopic =
  /^(?:好吧|那|好|先|现在|我们|请|再|[\s，,]){0,5}(?:换(?:一)?个?(?:新)?(?:话题|任务|故事|问题|方向)|另[外一开起]|新(?:话题|任务|故事|问题)|先不[谈说管写聊]|先放下|不[谈说写聊]这个|谈点别的|[再新]开|独立(?:讨论|处理)|同时再|与此同时|还有一件事|顺便问|无关|new topic|switch (?:topics?|to)|unrelated|separately)/iu;
const generic =
  /^(?:只聊聊|请|再|那|先|你|帮我|麻烦|[，,\s]){0,6}(?:第.{1,6}[封段节种条句处幕]|想一想|[找查读看](?:一下|下)?(?:这|本)?(?:章|书|正文|原文)|把.{1,14}(?:改|调|写[得快慢短长]|扩|缩|换)|最后呢|[到去].{1,10}以后|[到去].{1,10}后呢)|^[的他她它了呢呀吗吧啊，。！？?0-9\s]+$/u;

export type Resolution = {
  topic?: TopicHead;
  kind: "new" | "continue" | "resume" | "branch";
  candidates: TopicHead[];
  uncertain: boolean;
};
type Index = { title: Set<string>; other: Set<string>; proposed: Set<string> };
const cache = new WeakMap<TopicHead, Index>();
function indexed(topic: TopicHead) {
  const known = cache.get(topic);
  if (known) return known;
  const index: Index = {
    title: terms(topic.title),
    other: new Set(),
    proposed: new Set(),
  };
  for (const memory of topic.memories) {
    const words = memory.kind === "proposal" ? index.proposed : index.other;
    for (const word of terms(memory.text)) words.add(word);
  }
  cache.set(topic, index);
  return index;
}
// The only reference to an object can lie in the middle of a long reply.
// Look at the last public exchange on this thread only if summary matching
// was inconclusive. A generic shared bigram is too weak on its own.
function mentionsLastTurn(query: Set<string>, turn: TopicExchange) {
  let score = 0;
  const question = authorRequest(turn.question);
  for (const word of retrievalWords(query)) {
    if (!question.includes(word) && !turn.answer.includes(word)) continue;
    score += word.length > 2 || query.size === 1 ? 2 : 1;
    if (score >= 2) return true;
  }
  return false;
}
// A protagonist may take part in several unrelated cases. A new explicit
// assignment in a different setting needs more than a shared name or the
// adjoining preposition to inherit an existing discussion.
function differentAssignment(question: string, hits: string[]) {
  if (
    !/(?:整理|构思|设计|梳理|规划|起草|撰写|时间线|小传|大纲|动机|案情)/u.test(
      question,
    ) ||
    /(?:继续|接着|接下来|上次|刚才|这[次个位桩件]|后[来续]|之后|换个角度|再来|改成|更正|补充|原来)/u.test(
      question,
    )
  )
    return false;
  const scene = question.match(
    /(?:在|前往|到|潜入|抵达|去|从)([\p{Script=Han}]{1,6}?(?:城|镇|岛|村|庄|港|渡|山|关|寺|巷|桥|谷|宫|堡|国|案))/u,
  )?.[1];
  if (!scene || hits.some((w) => scene.includes(w))) return false;
  return hits.filter((w) => !/[的在去与从到和是后将把为]/u.test(w)).length <= 1;
}
export function resolveTopic(
  raw: string,
  topics: TopicHead[],
  active?: string | null,
  hints: TopicHit[] = [],
  latest?: TopicExchange,
): Resolution {
  const question = subject(raw);
  const open = topics.filter((t) => t.state !== "closed");
  const current = open.find((t) => t.id === active);
  const result = (
    topic?: TopicHead,
    uncertain = false,
    candidates: TopicHead[] = [],
  ): Resolution => ({
    topic,
    kind: topic ? (topic.id === active ? "continue" : "resume") : "new",
    candidates,
    uncertain,
  });
  if (!open.length || requestsNewTopic(raw)) return result();
  const exact = normal(question);
  if (exact) {
    const byAnswer = open.filter((t) =>
      t.tasks?.some(
        (j) =>
          j.state === "waiting" && j.choices.some((c) => normal(c) === exact),
      ),
    );
    if (current && byAnswer.includes(current)) return result(current);
    if (
      byAnswer.length === 1 &&
      exact.length >= 2 &&
      !/^(?:好的|是的|可以|没错|同意|继续|没问题)$/u.test(exact)
    )
      return result(byAnswer[0]);
  }
  const explicitSwitch = switchTopic.test(question);
  const returning = resume.test(question);
  const query = queryTerms(question);
  const key = normal(limit(question, 80));
  // Give phrases unique to one open topic greater weight than names
  // shared by the whole cast. The current topic breaks close ties only.
  const counts = new Map<string, number>();
  const matches = open.map((topic) => {
    const { title, other, proposed } = indexed(topic);
    const older = terms(
      hints
        .filter((t) => t.topic === topic.id)
        .map((t) => t.memory.text)
        .join(" "),
    );
    const hits = [...query].filter(
      (t) => title.has(t) || other.has(t) || proposed.has(t) || older.has(t),
    );
    hits.forEach((t) => counts.set(t, (counts.get(t) ?? 0) + 1));
    return { topic, title, other, older, hits };
  });
  const ranked = matches
    .map(({ topic, title, other, older, hits }) => {
      let score = 0;
      for (const t of hits) {
        const weight = title.has(t)
          ? 2
          : other.has(t) || older.has(t)
            ? 1.6
            : 0.85;
        score +=
          (weight * (t.length > 2 ? 1.55 : 1)) / Math.sqrt(counts.get(t)!);
      }
      if (key && key === normal(topic.title)) score += 10;
      return { topic, score, hits };
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(b.topic === current) - Number(a.topic === current),
    );
  const best = ranked[0];
  const second = ranked[1]?.score ?? 0;
  const choices = ranked.slice(0, 4).map((r) => r.topic);
  if (current && !choices.includes(current)) choices.push(current);
  const clear = best.score >= 1.55 && best.score - second >= 0.45;
  const switchAway = explicitSwitch && !returning;
  if (switchAway && best.topic === current) return result();
  if (
    !returning &&
    !switchAway &&
    best.score > 0 &&
    differentAssignment(question, best.hits)
  )
    return result(undefined, true, choices);
  if (clear || (returning && best.score > 0.8 && best.score - second > 0.35))
    return result(best.topic);
  if (switchAway)
    return result(
      undefined,
      best.score > 0,
      choices.filter((t) => t !== current),
    );
  if (current && referToText.test(question)) return result(current);
  if (
    current &&
    latest?.state === "answered" &&
    (latest.question.length > 180 || latest.answer.length > 180) &&
    mentionsLastTurn(query, latest)
  )
    return result(current, !!best.score && best.topic !== current, choices);
  // “你觉得她为什么走” and “你觉得北境商队如何过冬” share
  // the same opener. Only the former depends on an earlier referent.
  const standalone =
    query.size >= 4 &&
    !best.score &&
    /^(?:你觉得|你认为|为什么|能不能|如何|如果|那[，,]|还有|对了|另外|好|再写一|帮我写一|再来一)/u.test(
      question,
    ) &&
    !/他|她|它|[这那][些段句里个人一]|接着|接下来|然后|上次|刚才|之后呢|再想|再改|改成|再说|再补|一版|一个版本|原先|刚刚|前面/u.test(
      question,
    );
  if (standalone) return result(undefined, true, choices);
  const keepsGoing =
    continuation.test(question) || generic.test(question) || !query.size;
  if (current && (keepsGoing || (best.topic === current && best.score > 0)))
    return result(
      current,
      !keepsGoing || (returning && !clear && open.length > 1),
      choices,
    );
  if (returning && open.length === 1) return result(open[0], true, choices);
  if (
    current &&
    current.state === "waiting" &&
    question.length < 45 &&
    !returning &&
    (query.size < 4 ||
      !/设计|剧情|起草|写一|帮我|整理|草稿|构思|大纲|方案|讨论|查找|理由|[？?]/u.test(
        question,
      ))
  )
    return result(current, true, choices);
  // Prefer a fresh context to silently mixing two unrelated tasks.
  return result(undefined, true, choices);
}

// A provider can choose only from the authorized shortlist, never invent
// an ID or elevate a grant. Malformed or unavailable arbitration falls back.
export async function arbitrate(
  local: Resolution,
  question: string,
  active: string | null | undefined,
  decide: (input: string) => Promise<string>,
): Promise<Resolution> {
  if (!local.uncertain || !local.candidates.length) return local;
  const request = authorRequest(question);
  if (!request) return local;
  const input = JSON.stringify({
    question: compact(request, 650),
    topics: local.candidates.map((t, i) => ({
      number: i + 1,
      current: t.id === active,
      title: limit(t.title, 64),
    })),
  });
  try {
    const response = JSON.parse(await decide(input));
    const n = response?.topic;
    if (
      !Number.isInteger(n) ||
      n < 0 ||
      n > local.candidates.length ||
      Object.keys(response).length !== 1
    )
      return local;
    const topic = local.candidates[n - 1];
    return {
      ...local,
      topic,
      kind: !topic ? "new" : topic.id === active ? "continue" : "resume",
    };
  } catch {
    return local;
  }
}

import { type Mode, type Question, type Role, identify, primary } from "./plan";

import type { TopicBinding } from "../topics/book";
import type { BudgetStats } from "../topics/budget";
import { requestsNewTopic } from "../topics/intent";
export type Phase =
  "queued" | "running" | "asking" | "planned" | "done" | "stopped" | "failed";
export type JobView = {
  id: string;
  name: string;
  goal: string;
  role?: Role;
  phase: Phase;
  guides: string[];
  uses: string[];
  ask?: Question;
  error?: string;
  answer?: string;
  partial?: string;
  count: number;
  context?: BudgetStats & {
    excerpt: number;
    selection: boolean;
  };
};
export type Activity = {
  id: string;
  job: string;
  title: string;
  label: string;
  phase: Phase;
  role?: Role;
  choices?: string[];
};
export type WorkView = {
  topic?: TopicBinding;
  kind: "talk" | "single" | "team";
  planning?: { count: number; guides: string[] };
  series: boolean;
  jobs: JobView[];
  notice?: string;
  active: boolean;
  revoked?: boolean;
  count: number;
};
export const stateLabel: Record<Phase, string> = {
  queued: "排队中",
  running: "进行中",
  asking: "等你决定",
  planned: "等前一步",
  done: "已完成",
  stopped: "已停止",
  failed: "没能完成",
};
export const isLive = (phase: Phase) =>
  ["queued", "running", "asking", "planned"].includes(phase);
export type Target = { job: string; name: string };
export type InputRoute =
  | { type: "guide"; job: string; name: string }
  | { type: "new"; mode: Mode }
  | { type: "status" }
  | { type: "choose"; action: "stop" | "guide" }
  | { type: "stop"; job: string; name: string };
const direct =
  /^(?:(?:我|我们)?(?:先|想|想先|就|只)?(?:问你|跟你聊|和你聊|聊聊|只聊|讨论一下|只讨论|问个|想问)|你(?:觉得|认为|怎么看|说呢|有什么|会怎么)|为什么|能不能解释|说说你的看法|现在可以聊)/u;
const separate =
  /^(?:再开|还有一件事|换个话题|另(?:外|一件|起|开)|同时(?:也|帮我|再)|新任务|先不管|顺便|还想|还要|接着请|再帮我|再来一(?:个|份)|单独)/u;
const amend =
  /^(?:大家|你们|全都|所有任务|所有人|所有子任务|所有子对话|都|统一|一律|请|麻烦|帮我|我想|等等|等下|等一等|记得|还要|注意|还有|对了|刚才|对|给|再|先|跟|把|让|[，,]){0,4}(?:补充|要求|改成|调成|修正|更正|改为|换成|别|不要|避免|加上|减少|改一下|增加|保留|只要|去掉|小心|限制|注意|应该是|其实|强调|改|改下|改个|改一|纠正|重点|这次|不对|取消掉|还得|再短|再长|沿用)/u;
const workVerb =
  /(?:写|起草|列|拟|梳理|整理|检查|设计|规划|做|核对|查找|研究|找一下|给我|审读|读一下|查一下|分工|分头)/u;
const status =
  /^(?:请|帮我|给我|看看|看一下|说说|汇报一下|你|大家|他们|现在|目前|工作|任务|子对话|汇报|查询|查看|看下|后台|各项)*(?:进度|进展|有哪些任务|还有哪些任务|谁在做什么|在忙什么|状态|做到哪|忙什么|在干什么|在做什么|做得怎么样|有什么结果|完成了多少|还要多久|有谁在忙)(?:了|如何|怎么样|哪了|里了|了吗|了没|了嘛|呀|啊|呢|吗|情况|一下)*$/u;
const stop =
  /^(?:请|帮我|把|让|先|都|全部|所有|暂停一下|当前|这个|这项|那个|刚才的|手头的|子对话|任务|工作|后台|的|大纲|人物|时间线|设定|正文|校读|构思|写作|主对话|继续|先别){0,8}(?:停下|停掉|停止|停一停|暂停|取消|停|别做了|别写了)(?:了|吧|一下|任务|工作|全部|所有|现在的|当前|这个|这项|那项|的|后台|子对话|大纲|人物|时间线|设定|正文|校读|构思|写作|主对话){0,6}$/u;
export function compactTitle(q: string, cap = 18) {
  const clean = q.replace(/\s+/gu, " ").trim();
  return Array.from(clean).length > cap
    ? Array.from(clean).slice(0, cap).join("") + "…"
    : clean;
}
export function destination(
  text: string,
  active: Activity[],
  mode: Mode = "auto",
  target?: Target,
): InputRoute {
  const q = text
    .trim()
    .replace(/\s+/gu, "")
    .replace(/[!！。，,？?～~]+$/u, "");
  if (!target && mode !== "auto") return { type: "new", mode };
  const named = active.filter((a) => q.includes(a.label.replace(/\s+/gu, "")));
  if (q.length < 100 && status.test(q)) return { type: "status" };
  if (q.length < 100 && active.length && stop.test(q)) {
    if (/全部|所有|都停/u.test(q))
      return { type: "stop", job: "*", name: "全部任务" };
    if (target) return { type: "stop", ...target };
    const item =
      named.length === 1
        ? named[0]
        : !named.length && active.length === 1
          ? active[0]
          : undefined;
    if (item) return { type: "stop", job: item.job, name: item.label };
    return { type: "choose", action: "stop" };
  }
  if (target) return { type: "guide", ...target };
  if (direct.test(q)) return { type: "new", mode: "talk" };
  if (!active.length) return { type: "new", mode: "auto" };
  if (separate.test(q)) return { type: "new", mode: "auto" };
  const roles = identify(q);
  if (
    !amend.test(q) &&
    workVerb.test(q) &&
    (roles.length > 1 ||
      (roles.length === 1 && !active.some((a) => a.role === primary(q))))
  )
    return { type: "new", mode: "auto" };
  const asking = active.filter((a) => a.phase === "asking");
  const background = active.filter((a) => a.role);
  if (!q && active.length > 1 && !asking.length)
    return { type: "new", mode: "auto" };
  if (background.length > 1 && named.length !== 1 && amend.test(q))
    return { type: "choose", action: "guide" };
  const only =
    named.length === 1
      ? named[0]
      : asking.length === 1
        ? asking[0]
        : background.length === 1
          ? background[0]
          : active.length === 1
            ? active[0]
            : undefined;
  if (only) return { type: "guide", job: only.job, name: only.label };
  return { type: "new", mode: workVerb.test(q) ? "auto" : "talk" };
}
// An implicit edit can be routed by role, but a role (e.g. "大纲")
// can belong to multiple storylines. Explicitly targeted work remains
// authoritative. A different subject cannot cancel a suspended question.
export function inTopic(
  text: string,
  route: InputRoute,
  active: Activity[],
  resolve: () => string | undefined,
  topicOf: (turn: string) => string | undefined,
): InputRoute {
  if (
    !text.trim() ||
    !active.length ||
    route.type === "status" ||
    route.type === "stop" ||
    (route.type === "choose" && route.action === "stop")
  )
    return route;
  if (requestsNewTopic(text))
    return route.type === "new" ? route : { type: "new", mode: "auto" };
  const q = text.replace(/[\s，,。！!？?]/gu, "");
  const to = (a: Activity): InputRoute => ({
    type: "guide",
    job: a.job,
    name: a.label,
  });
  const answers = active.filter(
    (a) =>
      a.phase === "asking" &&
      a.choices?.some((c) => q === c.replace(/[\s，,。！!？?]/gu, "")),
  );
  if (answers.length) {
    // Several workers may ask the same thing. A choice belongs to a
    // question, even when the generic input router would open a chat.
    const topic = resolve();
    const here = answers.filter((a) => topicOf(a.id) === topic);
    if (here.length === 1) return to(here[0]);
    if (answers.length === 1 && !topic) return to(answers[0]);
    if (answers.length > 1) return { type: "choose", action: "guide" };
    return { type: "new", mode: "auto" };
  }
  if (
    route.type === "choose" ||
    (route.type === "new" && route.mode !== "auto")
  )
    return route;
  if (
    route.type === "guide" &&
    ((q.startsWith(route.name) && !workVerb.test(q.slice(route.name.length))) ||
      q.startsWith("给" + route.name) ||
      q.startsWith("对" + route.name))
  )
    return route;
  if (
    route.type === "new" &&
    (separate.test(q) || !active.some((a) => a.phase === "asking"))
  )
    return route;
  const topic = resolve();
  const matching = topic ? active.filter((a) => topicOf(a.id) === topic) : [];
  // “补充” by itself can target the only worker. Naming a different
  // storyline must never interrupt that worker or reuse its private reads.
  if (
    route.type === "guide" &&
    (amend.test(q) ||
      /^(?:请|再|先|提醒|给|对了|好|只|等等){0,4}(?:补充|调整|不|别|提醒|删|加个|取消|写短点|再来|重点|限制)/u.test(
        q,
      ))
  ) {
    if (!topic) return route;
    if (matching.length === 1) return to(matching[0]);
  }
  if (
    route.type === "guide" &&
    matching.some((a) => a.job === route.job || a.id === route.job)
  )
    return route;
  const waiting = matching.filter((a) => a.phase === "asking");
  if (waiting.length === 1 && !workVerb.test(q)) return to(waiting[0]);
  return route.type === "guide" ? { type: "new", mode: "auto" } : route;
}
// A group target is opt-in and refers to workers on the very same request.
export function teamTarget(active: Activity[]): Target | undefined {
  const rows = active.filter((a) => a.role);
  if (rows.length < 2 || !rows.every((a) => a.id === rows[0].id)) return;
  return { job: rows[0].id, name: "本组 " + rows.length + " 项" };
}
export function activityOf(id: string, q: string, work: WorkView): Activity[] {
  if (work.revoked) return [];
  return work.jobs
    .filter((j) => j.phase !== "planned" && isLive(j.phase))
    .map((j) => ({
      id,
      job: j.id,
      title: compactTitle(q),
      label: j.name,
      phase: j.phase,
      role: j.role,
      choices: j.ask?.choices,
    }));
}

import { newId } from "../../../host/queue";
import { explain } from "../../../host/bridge";
import type { Studio } from "../../../host/studio";
import { type Model, type Message, chat } from "../connection";
import { limit, type Access, type Place } from "../context";
import type { Profile } from "../portrait/profile";
import {
  categories,
  runTurn,
  type Suggestion,
  type WorkingMemory,
} from "../tools";
import {
  clarification,
  decodePlan,
  mergePrompt,
  planner,
  planFor,
  roleName,
  workerPrompt,
  type Assignment,
  type Mode,
  type Plan,
} from "./plan";
import {
  compactTitle,
  isLive,
  stateLabel,
  type JobView,
  type WorkView,
} from "./routing";

export type Task = {
  id: string;
  mode: Mode;
  question: string;
  access: Access;
  context: string;
  place?: Place;
  profile: Profile;
  intent: string;
};
export type Handback = {
  work: WorkView;
  answer?: string;
  drafts: Suggestion[];
  uses: string[];
  error?: string;
};
type Group = Task & {
  history: Message[];
  branch?: Message[];
  planning?: { count: number; guides: string[] };
  jobs: Job[];
  series: boolean;
  drafts: Suggestion[];
  notice?: string;
  revoked?: boolean;
};
type Job = {
  group: Group;
  kind: "plan" | "worker" | "talk" | "merge";
  state: JobView;
  memory: WorkingMemory;
  controller?: AbortController;
  proposals: Suggestion[];
};
export const MAX_OPEN = 6;
const guidesMax = 12;
function open(g: Group) {
  return (
    !g.revoked &&
    g.jobs.some((j) => j.state.phase !== "planned" && isLive(j.state.phase))
  );
}
function primary(g: Group) {
  return (
    g.jobs.find((j) => j.kind === "merge") ??
    (g.jobs.length === 1 ? g.jobs[0] : undefined)
  );
}
function report(j: Job) {
  return [
    j.state.answer,
    ...j.proposals.map(
      (o) =>
        "此前提出的" +
        categories[o.category] +
        "草稿「" +
        o.title +
        "」\n" +
        o.content,
    ),
  ]
    .filter(Boolean)
    .join("\n\n");
}
function transcript(g: Group): Message[] {
  const main = primary(g);
  if (g.revoked || open(g) || main?.state.phase !== "done") return [];
  const amendments = g.jobs.flatMap((j) =>
    j.state.guides.map((text) => j.state.name + "的补充要求：" + text),
  );
  return [
    {
      role: "user",
      content: limit([g.question, ...amendments].join("\n"), 9000),
    },
    {
      role: "assistant",
      content: limit(
        [
          report(main),
          ...g.jobs
            .filter((j) => j !== main && j.kind === "worker")
            .map(report),
        ].join("\n\n"),
        18000,
      ),
    },
  ];
}
// Model calls are stateless. Only a successful, public handback enters the
// main conversation. A sibling never sees private tool results or draft edits.
export class Coordinator {
  private groups: Group[] = [];
  private queue: Job[] = [];
  private workers = 0;
  private lead = 0;
  constructor(
    private studio: Studio,
    private model: Model,
    private publish: (id: string, result: Handback) => void,
  ) {}
  retain(recent: ReadonlySet<string>) {
    this.groups = this.groups.filter((g) => {
      if (open(g) || recent.has(g.id)) return true;
      // Drop private task state without removing its public handback or
      // leaving retry/guide controls that no longer refer to a live job.
      g.revoked = true;
      this.publish(g.id, this.snapshot(g));
      return false;
    });
  }
  // Keep a place for conversation even if the writer has filled the
  // background queue. Queuing more talk is still bounded.
  private checkCapacity(talk: boolean) {
    const live = this.groups.filter(open);
    if (live.length < MAX_OPEN) return;
    if (talk && !live.some((g) => g.jobs.some((j) => j.kind === "talk")))
      return;
    throw Error("已有多项任务在处理。请先完成或停止一项。");
  }
  private snapshot(g: Group): Handback {
    const main = primary(g);
    const jobs = g.jobs.map((j) => ({ ...j.state }));
    const team = g.jobs.length > 1;
    return {
      work: {
        kind: team ? "team" : main?.kind === "talk" ? "talk" : "single",
        jobs,
        active: open(g),
        series: g.series,
        notice: g.notice,
        revoked: g.revoked,
        planning: g.planning,
        count: jobs.reduce((n, j) => n + j.count, g.planning?.count ?? 0),
      },
      uses: jobs.flatMap((j) => j.uses),
      drafts: g.drafts,
      answer: main?.state.phase === "done" ? main.state.answer : undefined,
      error: main?.state.error,
    };
  }
  private notify(g: Group) {
    if (!g.revoked) this.publish(g.id, this.snapshot(g));
  }
  private make(g: Group, kind: Job["kind"], assignment?: Assignment): Job {
    const name = assignment
      ? roleName(assignment.role)
      : kind === "merge"
        ? "汇总"
        : kind === "plan"
          ? "安排分工"
          : "主对话";
    const job: Job = {
      group: g,
      kind,
      memory: { read: new Map() },
      proposals: [],
      state: {
        id: newId(),
        role: assignment?.role,
        name,
        goal: assignment?.goal ?? g.question,
        phase: "planned",
        count: 0,
        uses: [],
        guides: [],
      },
    };
    g.jobs.push(job);
    return job;
  }
  private enqueue(job: Job, priority = false) {
    job.state.phase = "queued";
    if (priority) this.queue.unshift(job);
    else this.queue.push(job);
  }
  private assign(g: Group, plan: Plan) {
    g.series = plan.series;
    plan.tasks.forEach((task, i) => {
      const job = this.make(g, "worker", task);
      const same = plan.tasks.filter((t) => t.role === task.role);
      if (same.length > 1) job.state.name += " " + (same.indexOf(task) + 1);
      if (!g.series || !i) this.enqueue(job);
    });
    if (plan.tasks.length > 1) this.make(g, "merge");
  }
  private find(id: string) {
    for (const g of this.groups) {
      if (g.revoked) continue;
      const job = g.jobs.find((j) => j.state.id === id);
      if (job) return job;
    }
  }
  status() {
    const groups = this.groups.filter(open);
    if (!groups.length) {
      const recent = this.groups.filter((g) => !g.revoked).at(-1);
      if (!recent) return "现在没有正在处理的任务。";
      const last = recent.jobs.at(-1)!;
      return (
        "目前没有正在处理的任务。上一项「" +
        compactTitle(recent.question) +
        "」" +
        (last.state.phase === "done"
          ? "已完成。"
          : "未完成，可以回到原问题继续。")
      );
    }
    return groups
      .map(
        (g) =>
          "「" +
          compactTitle(g.question) +
          "」\n" +
          g.jobs
            .map(({ state: s }) => {
              const use = s.uses.at(-1);
              return (
                s.name +
                " · " +
                stateLabel[s.phase] +
                (s.ask ? "，" + s.ask.text : use ? "，" + use : "")
              );
            })
            .join("\n"),
      )
      .join("\n\n");
  }
  start(task: Task, follow?: string) {
    let route = planFor(task.question, task.mode);
    const parent = follow ? this.find(follow) : undefined;
    if (follow && (!parent || parent.state.phase !== "done"))
      throw Error("这次讨论已结束，请重新提问。");
    const history = parent
      ? [
          ...(parent.group.branch ?? []).slice(-6),
          {
            role: "user" as const,
            content: limit(
              [
                parent.group.question,
                parent.state.goal,
                ...parent.state.guides,
              ].join("\n"),
              9000,
            ),
          },
          { role: "assistant" as const, content: limit(report(parent), 18000) },
        ]
      : this.groups
          .filter((g) => !g.revoked && !open(g))
          .slice(-8)
          .flatMap(transcript)
          .slice(-8);
    if (parent)
      route = parent.state.role
        ? {
            series: false,
            tasks: [{ role: parent.state.role, goal: task.question }],
          }
        : "talk";
    this.checkCapacity(route === "talk");
    const g: Group = {
      ...task,
      history,
      branch: parent ? history : undefined,
      series: false,
      jobs: [],
      drafts: [],
    };
    this.groups.push(g);
    if (route === "plan" || route === "talk") this.enqueue(this.make(g, route));
    else this.assign(g, route);
    this.notify(g);
    this.drain();
  }
  private halt(job: Job) {
    this.queue = this.queue.filter((j) => j !== job);
    const controller = job.controller;
    job.controller = undefined;
    controller?.abort();
    job.state.partial = undefined;
  }
  stop(id: string) {
    const target = id === "*" ? undefined : this.find(id);
    if (id !== "*" && !target) return false;
    let stopped = false;
    for (const g of this.groups) {
      if (!open(g)) continue;
      for (const j of g.jobs) {
        if (id !== "*" && j !== target) continue;
        if (!isLive(j.state.phase) || j.state.phase === "planned") continue;
        this.halt(j);
        j.state.phase = "stopped";
        j.state.error = "已停止。";
        stopped = true;
      }
      this.notify(g);
    }
    this.drain();
    return stopped;
  }
  // Revoking a grant invalidates its queued work as well as live HTTP
  // calls. A stale desktop event must not resurrect an old grant.
  reset(keep = false) {
    for (const g of this.groups) {
      for (const j of g.jobs) {
        this.halt(j);
        if (isLive(j.state.phase)) {
          j.state.phase = "stopped";
          j.state.error = "已停止，分享范围已变更。";
        }
      }
      g.revoked = true;
      if (keep) this.publish(g.id, this.snapshot(g));
    }
    this.queue = [];
    this.groups = [];
  }
  retry(id: string) {
    const j = this.find(id);
    if (!j || !["stopped", "failed"].includes(j.state.phase)) return false;
    if (!open(j.group)) this.checkCapacity(j.kind === "talk");
    if (j.state.ask) {
      j.state.phase = "asking";
      j.state.error = undefined;
    } else this.resume(j);
    this.notify(j.group);
    this.drain();
    return true;
  }
  private resume(j: Job) {
    const g = j.group;
    const previous = g.jobs[g.jobs.indexOf(j) - 1];
    j.state.error = undefined;
    if (
      (j.kind === "merge" &&
        g.jobs.some(
          (item) => item.kind === "worker" && item.state.phase !== "done",
        )) ||
      (g.series && previous && previous.state.phase !== "done")
    )
      j.state.phase = "planned";
    else this.enqueue(j, true);
  }
  guide(id: string, text: string) {
    const single = this.find(id);
    const targets = single
      ? [single]
      : this.groups
          .find((g) => g.id === id && !g.revoked)
          ?.jobs.filter(
            (j) =>
              j.kind === "worker" &&
              j.state.phase !== "planned" &&
              isLive(j.state.phase),
          );
    if (
      !text.trim() ||
      text.length > 8000 ||
      !targets?.length ||
      targets.some((j) => !isLive(j.state.phase) || j.state.phase === "planned")
    )
      return false;
    if (targets.some((j) => j.state.guides.length >= guidesMax))
      throw Error("这项任务已补充十二次，请另起一项。");
    for (const j of targets.toReversed()) this.revise(j, text.trim());
    this.notify(targets[0].group);
    this.drain();
    return true;
  }
  private revise(j: Job, text: string) {
    this.halt(j);
    const s = j.state;
    if (j.memory.messages) {
      if (s.ask)
        j.memory.messages.push({ role: "assistant", content: s.ask.text });
      j.memory.messages.push({
        role: "user",
        content: "作者最新补充，请据此继续原任务。\n" + text.trim(),
      });
    }
    s.guides = [...s.guides, text.trim()];
    s.ask = undefined;
    this.resume(j);
  }
  // Independent, read-only, lower-priority checks share the worker limit.
  // They have no access to the conversation history or writing tools.
  get canReview() {
    return (
      this.workers < (this.model.sequential ? 1 : 2) &&
      !this.queue.some((j) => j.kind === "worker")
    );
  }
  async review(messages: Message[], signal: AbortSignal) {
    if (!this.canReview) throw Error("子对话都在忙，稍后再检查。");
    this.workers++;
    try {
      const result = await chat(
        { ...this.model, model: this.model.worker || this.model.model },
        messages,
        [],
        signal,
      );
      return result.content ?? "";
    } finally {
      this.workers--;
      this.drain();
    }
  }
  private drain() {
    const cap = this.model.sequential ? 1 : 2;
    while (this.queue.length) {
      const index = this.queue.findIndex((j) =>
        j.kind === "worker" ? this.workers < cap : !this.lead,
      );
      if (index < 0) break;
      const job = this.queue.splice(index, 1)[0];
      if (job.kind === "worker") this.workers++;
      else this.lead++;
      void this.run(job).finally(() => {
        if (job.kind === "worker") this.workers--;
        else this.lead--;
        this.drain();
      });
    }
  }
  private advance(j: Job) {
    const g = j.group;
    if (j.kind !== "worker") return;
    const next = g.jobs[g.jobs.indexOf(j) + 1];
    if (g.series && next?.kind === "worker" && next.state.phase === "planned")
      this.enqueue(next);
    if (g.jobs.every((x) => x.kind !== "worker" || x.state.phase === "done")) {
      const merge = g.jobs.find((x) => x.kind === "merge");
      if (merge?.state.phase === "planned") this.enqueue(merge);
    }
  }

  private async run(j: Job) {
    const g = j.group,
      s = j.state;
    const controller = new AbortController();
    j.controller = controller;
    const { signal } = controller;
    const valid = () =>
      !g.revoked && !signal.aborted && j.controller === controller;
    const changed = () => {
      if (valid()) this.notify(g);
    };
    const count = () => {
      if (valid()) {
        s.count++;
        changed();
      }
    };
    const progress = (text: string) => {
      if (!valid()) return;
      // Never stream a protocol envelope or half a tool call to the author.
      s.partial = /^\s*(?:\{|\x60{3})/u.test(text) ? undefined : text;
      changed();
    };
    s.phase = "running";
    s.partial = undefined;
    s.error = undefined;
    changed();
    const guides = s.guides.length
      ? "\n\n作者的补充要求\n" + s.guides.join("\n")
      : "";
    const question = g.question + guides;
    try {
      if (j.kind === "plan") {
        count();
        const response = await chat(
          this.model,
          planner(g.profile, question, g.history),
          [],
          signal,
        );
        if (!valid()) return;
        const plan = decodePlan(response.content ?? "");
        if (!plan) g.notice = "没有收到可用的分工，已按一项任务处理。";
        g.question = question;
        g.jobs = [];
        this.assign(
          g,
          plan ?? {
            series: false,
            tasks: [{ role: "writing", goal: question }],
          },
        );
        g.planning = { count: s.count, guides: s.guides };
        changed();
        return;
      }
      if (j.kind === "merge") {
        const outputs = g.jobs
          .filter((o) => o.kind === "worker")
          .map((o) => ({
            name: o.state.name,
            goal: [o.state.goal, ...o.state.guides].join("\n"),
            answer: report(o),
          }));
        count();
        const response = await chat(
          this.model,
          mergePrompt(g.profile, question, outputs),
          [],
          signal,
          progress,
        );
        if (!valid()) return;
        s.answer = response.content ?? "";
      } else {
        const direct = j.kind === "talk";
        const proposals: Suggestion[] = [];
        const previous = g.series
          ? g.jobs
              .slice(0, g.jobs.indexOf(j))
              .map((o) => o.state.name + "\n" + limit(report(o), 5000))
              .join("\n\n")
          : "";
        const briefing = direct
          ? this.groups
              .filter((r) => r !== g && open(r))
              .map((r) => ({
                task: compactTitle(r.question, 120),
                jobs: r.jobs.map((o) => ({
                  name: o.state.name,
                  state: stateLabel[o.state.phase],
                  step: o.state.uses.at(-1),
                  result: limit(o.state.answer ?? "", 1000),
                })),
              }))
          : [];
        const instruction = direct
          ? "你是主对话协调者。只和作者交流、解答、引导下一步，不要新增任务、重做后台工作或声称控制了任务。任务状态仅供参考。"
          : workerPrompt(s.role!);
        const assignment =
          !direct && s.goal !== g.question
            ? "\n\n分给本子对话的工作\n" + s.goal
            : "";
        const result = await runTurn({
          studio: this.studio,
          profile: g.profile,
          model: direct
            ? { ...this.model, tools: false }
            : { ...this.model, model: this.model.worker || this.model.model },
          intent: direct
            ? "主对话讨论"
            : g.intent === "讨论写作"
              ? s.name + "协作"
              : g.intent,
          question:
            question +
            assignment +
            (previous ? "\n\n前一步已交回的材料，仅供参考\n" + previous : "") +
            (briefing.length
              ? "\n\n当前进度，仅供参考\n" + JSON.stringify(briefing)
              : ""),
          history: g.history,
          place: g.place,
          access: g.access,
          context: g.context,
          instruction,
          memory: j.memory,
          signal,
          onRequest: count,
          onProgress: progress,
          onDraft: (item) => {
            if (valid())
              proposals.push(
                g.jobs.length > 1 ? { ...item, source: s.name } : item,
              );
          },
          onUse: (label) => {
            if (!valid()) return;
            s.uses = [...s.uses.slice(-29), label];
            s.partial = undefined;
            changed();
          },
        });
        if (!valid()) return;
        const ask =
          !direct && !proposals.length ? clarification(result) : undefined;
        if (ask) {
          s.phase = "asking";
          s.ask = ask;
          return;
        }
        s.answer = result;
        j.proposals = proposals;
        if (proposals.length) g.drafts = [...g.drafts, ...proposals];
      }
      s.phase = "done";
      // Once a result has been handed back, a follow-up gets only the
      // public transcript. Release the original tool data and raw context.
      j.memory = { read: new Map() };
      this.advance(j);
      if (!open(g)) {
        g.context = "";
        g.history = [];
      }
    } catch (error) {
      if (!valid()) return;
      s.phase = "failed";
      s.error = explain(error);
    } finally {
      if (valid()) {
        s.partial = undefined;
        j.controller = undefined;
        this.notify(g);
      }
    }
  }
}

import type {
  ExchangeState,
  TopicHead,
  TopicTask,
} from "../../../host/protocol";
import { normal } from "../follow/intent";
import { handoff } from "../agents/history";
import { roleName, type Plan } from "../agents/plan";
import { overlap, queryTerms } from "./memory";

export type WorkPlan = Pick<
  TopicTask,
  "mode" | "series" | "merge" | "jobs" | "choices"
>;
export function schedule(
  route: Plan | "talk" | "plan" | "merge",
  merge = false,
  choices: string[] = [],
): WorkPlan {
  const jobs =
    typeof route === "string"
      ? []
      : route.tasks.map((t) => ({
          role: t.role,
          goal: handoff(t.goal.replaceAll("\0", "�"), 420),
        }));
  return {
    mode: typeof route === "string" ? route : "work",
    jobs,
    series: typeof route !== "string" && route.series,
    merge: merge || jobs.length > 1,
    choices,
  };
}

// A fresh author message may concern the same scene without answering a
// pending question. Only continue outstanding work on affirmative evidence.
export function resumeTask(question: string, tasks: TopicTask[]) {
  if (!tasks.length) return;
  const normalized = normal(question);
  const choice = tasks.filter((t) =>
    t.choices.some((c) => normal(c) === normalized),
  );
  if (choice.length === 1) return choice[0];
  const turn = normalized.match(
    /^(?:请|先|帮我)?(?:继续|接着|恢复)第(\d+)轮(?:的任务|的工作|任务)?/u,
  );
  if (turn)
    return tasks.find(
      (t) => t.ordinal === Number(turn[1]) || t.root === Number(turn[1]),
    );
  if (
    /^(?:请|先|我们|我想)?(?:只聊|聊聊|只讨论|换个|新任务|新话题|另外|另起|再开|先不|不用继续)/u.test(
      normalized,
    )
  )
    return;
  const explicit =
    /^(?:请|先|好|你|帮我|现在|我们|嗯|那|再){0,4}(?:继续|接着|恢复|接回|接着写|上次没|上次未|做完|接上|回到.+(?:继续|接着|接回)|把.+(?:做完|接上|写完))/u.test(
      normalized,
    );
  if (explicit) {
    const query = queryTerms(question);
    const scored = tasks.map((task) => ({
      task,
      score: task.jobs.reduce(
        (best, j) =>
          Math.max(
            best,
            overlap(query, j.goal) +
              (normalized.includes(roleName(j.role)) ? 5 : 0),
          ),
        0,
      ),
    }));
    return scored.sort(
      (a, b) => b.score - a.score || b.task.ordinal - a.task.ordinal,
    )[0].task;
  }
  if (
    /[？?]|帮我|起草|设计|构思|写一|分析|觉得|梳理|检查|建议|先说|为什么|另外|还有|顺便/u.test(
      question,
    )
  )
    return;
  const waiting = tasks.filter((t) => t.state === "waiting");
  if (waiting.length === 1 && question.length <= 200) return waiting[0];
}

export function workLabel(task: TopicTask) {
  if (task.mode === "talk") return "讨论";
  if (task.mode === "merge") return "汇总";
  if (task.mode === "plan") return "安排分工";
  return task.jobs
    .map((j) => roleName(j.role))
    .join(task.series ? " → " : "、");
}
export function pendingState(pending: TopicTask[]) {
  return pending.some((t) => t.state === "waiting")
    ? "waiting"
    : pending.length
      ? "paused"
      : "open";
}
export function track(
  head: TopicHead,
  id: string,
  ordinal: number,
  root: number,
  state: ExchangeState,
  plan: WorkPlan,
): TopicHead {
  const pending = (head.tasks ?? []).filter((t) => t.root !== root);
  if (state !== "answered") {
    // Checkpointing the same step may happen many times. Only a new
    // continuation moves the previous ordinal into the list of decisions.
    const previous = head.tasks?.find((t) => t.root === root);
    const trail = [...(previous?.trail ?? [])];
    if (previous && previous.ordinal > root && previous.ordinal < ordinal)
      trail.push(previous.ordinal);
    pending.unshift({
      ...plan,
      id,
      ordinal,
      root,
      state,
      trail: trail.length ? trail.slice(-8) : undefined,
    });
  }
  return { ...head, state: pendingState(pending), tasks: pending };
}

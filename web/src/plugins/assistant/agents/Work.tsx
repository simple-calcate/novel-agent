import { touchInput } from "../../../host/bridge";
import {
  useImperativeHandle,
  type RefObject,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowDown,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleDot,
  Clock3,
  CornerDownRight,
  GitBranch,
  LoaderCircle,
  MessageCircle,
  MessagesSquare,
  Pause,
  Play,
  RotateCcw,
  Route,
  Send,
  SlidersHorizontal,
  Square,
  X,
} from "lucide-react";
import { modes, planFor, roleName, type Mode } from "./plan";
import {
  teamTarget,
  compactTitle,
  isLive,
  stateLabel,
  type Activity,
  type InputRoute,
  type JobView,
  type Target,
  type WorkView,
} from "./routing";
import "./work.css";

type Actions = {
  guide: (job: Target) => void;
  stop: (job: string) => void;
  retry?: (job: string) => void;
  answer?: (job: string, text: string) => void;
  quote?: {
    question: string;
    answer?: string;
    put: (source: string, label: "原问" | "答复") => void;
  };
};
function JobLog({
  job,
  topic,
  team,
  revoked,
  guide,
  stop,
  retry,
  answer,
  quote,
  details,
}: {
  job: JobView;
  topic?: WorkView["topic"];
  team: boolean;
  revoked?: boolean;
  details?: ReactNode;
} & Actions) {
  const state = job.phase;
  const running = isLive(state);
  const [open, set] = useState(false);
  const Icon =
    state === "asking"
      ? MessageCircle
      : state === "running"
        ? LoaderCircle
        : state === "done"
          ? Check
          : state === "failed"
            ? CircleAlert
            : state === "stopped"
              ? Pause
              : Clock3;
  const heading =
    team && job.role && job.answer
      ? compactTitle(job.answer, 18)
      : state === "running" && job.uses.length
        ? job.uses.at(-1)
        : team &&
            job.role &&
            job.name !== roleName(job.role) &&
            state === "running"
          ? job.goal
          : stateLabel[state];
  const name = job.name;
  const reply = job.answer ?? (!team || !job.role ? quote?.answer : undefined);
  const last = job.guides.at(-1);
  const more =
    job.uses.length || (team && job.role) || job.guides.length || job.count;
  const follow = () => guide({ name, job: job.id });
  return (
    <div className="work-step" data-phase={state} data-job={job.id}>
      <div className="work-line">
        <button
          type="button"
          className="work-name"
          aria-expanded={open}
          aria-label={(open ? "收起" : "查看") + name + "过程"}
          disabled={!more}
          onClick={(e) => {
            // WebKit doesn't always focus a clicked button. The log uses
            // the focused disclosure as its reading position.
            e.currentTarget.focus({ preventScroll: true });
            set(!open);
          }}
        >
          <Icon
            className={state === "running" ? "spin" : undefined}
            size={13}
          />
          <b>{name}</b>
          <span>{heading}</span>
          {!!more && <ChevronRight className="work-arrow" size={12} />}
        </button>
        {!revoked && running && state !== "planned" && (
          <button
            type="button"
            className="work-action"
            onClick={follow}
            aria-label={"引导" + name}
          >
            {state === "asking" ? "回答" : "引导"}
          </button>
        )}
        {!revoked && running && state !== "planned" && (
          <button
            type="button"
            className="work-icon"
            aria-label={"停止" + name}
            title={"停止" + name}
            onClick={() => stop(job.id)}
          >
            <Square size={10} />
          </button>
        )}
        {!revoked && state === "done" && (job.role || team) && (
          <button
            type="button"
            className="work-action"
            onClick={follow}
            aria-label={"追问" + name}
          >
            追问
          </button>
        )}
        {!revoked && !running && state !== "done" && retry && (
          <button
            type="button"
            className="work-action"
            onClick={() => retry(job.id)}
            aria-label={(state === "stopped" ? "继续" : "重试") + name}
          >
            {state === "stopped" ? <Play size={11} /> : <RotateCcw size={11} />}
            {state === "stopped" ? "继续" : "重试"}
          </button>
        )}
      </div>
      {open && (
        <div className="work-detail">
          {topic && (
            <p className="work-topic">
              {topic.kind === "resume"
                ? "接回旧话题"
                : topic.kind === "new"
                  ? "新话题"
                  : topic.kind === "branch"
                    ? "单项追问"
                    : "延续话题"}{" "}
              · {topic.title}
              {topic.resumedFrom &&
                " · 接续第" + topic.resumedFrom + "轮未完工作"}
              {topic.modelChoice && " · 主模型参与判断"}
            </p>
          )}
          {team && job.role && job.goal !== job.name && <p>{job.goal}</p>}
          {job.guides.slice(0, -1).map((guide, i) => (
            <p key={i} className="guidance">
              补充 · {guide}
            </p>
          ))}
          {job.uses.map((step, i) => (
            <div key={i}>
              <Check size={11} />
              {step}
            </div>
          ))}
          {job.context && (
            <p className="work-context">
              {job.count > 1 && "最近一次 · "}
              {job.context.turns
                ? "带入 " + job.context.turns + " 轮问答"
                : job.context.quotedTurn
                  ? "带入第 " + job.context.quotedTurn + " 轮原文节选"
                  : job.context.facts || job.context.relatedTurn
                    ? "以摘要接续"
                    : job.context.pending
                      ? "仅带入待办"
                      : "未带旧问答"}
              {job.context.relatedTurn &&
                " · 补入第 " + job.context.relatedTurn + " 轮相关原文"}
              {job.context.omitted > 0 &&
                " · 整理 " + job.context.omitted + " 轮"}
              {job.context.excerpt > 0 &&
                (job.context.selection ? " · 选文 " : " · 光标附近 ") +
                  job.context.excerpt +
                  " 字"}
            </p>
          )}
          {job.context && (
            <p className="work-budget">
              约 {job.context.input} / {job.context.window} token · 预留{" "}
              {job.context.reply}
              <br />
              {job.context.encoding === "bytes"
                ? "字节估算"
                : job.context.encoding}
              {job.context.estimatedWindow && " · 窗口待确认"}
              {job.context.facts > 0 && " · " + job.context.facts + " 条摘要"}
              {job.context.pending > 0 &&
                " · " + job.context.pending + " 条待办"}
            </p>
          )}
          {job.count > 0 && (
            <div className="work-sources">
              <small>已发出 {job.count} 次模型请求</small>
              {state === "done" && quote && (
                <>
                  <button
                    type="button"
                    className="work-action"
                    title="把原来的问题放进输入框"
                    onClick={() => quote.put(quote.question, "原问")}
                  >
                    引用原问
                  </button>
                  {reply && (
                    <button
                      type="button"
                      className="work-action"
                      title="把这项答复放进输入框"
                      onClick={() => quote.put(reply, "答复")}
                    >
                      引用答复
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}
      {last && (
        <p className="guidance">
          <CornerDownRight size={13} />
          {last}
        </p>
      )}
      {state === "asking" && job.ask && (
        <div className="work-question">
          <p>{job.ask.text}</p>
          {answer && (
            <div className="work-choices">
              {job.ask.choices.map((text) => (
                <button
                  type="button"
                  key={text}
                  onClick={() => answer(job.id, text)}
                >
                  {text}
                </button>
              ))}
              <button type="button" onClick={follow}>
                自己回答
              </button>
            </div>
          )}
        </div>
      )}
      {team && job.role && job.error && (
        <div className="connection-error">{job.error}</div>
      )}
      {job.partial && state === "running" && (
        <p className="work-preview">{job.partial}</p>
      )}
      {team && job.role && job.answer && (
        <div hidden={!open} className="work-result">
          {details ?? <p>{job.answer}</p>}
        </div>
      )}
    </div>
  );
}
export function WorkLog({
  work,
  details,
  ...actions
}: { work: WorkView; details?: (job: JobView) => ReactNode } & Actions) {
  const team = work.kind === "team";
  const done = work.jobs.filter((j) => j.role && j.phase === "done").length;
  const count = work.jobs.filter((j) => j.role).length;
  return (
    <div className={"work-log" + (team ? " team" : "")}>
      {team && (
        <div className="work-heading">
          <GitBranch size={14} />
          {work.series ? "按顺序处理" : "分头处理"}
          <span>
            {done} / {count}
          </span>
          {work.count > 0 && <small>{work.count} 次请求</small>}
        </div>
      )}
      {work.planning && (
        <div className="work-arranged">
          <Check size={11} />
          主对话已分工
          {work.planning.guides.length
            ? " · " + work.planning.guides.at(-1)
            : ""}
        </div>
      )}
      {work.notice && <small>{work.notice}</small>}
      {work.jobs.map((job) => (
        <JobLog
          key={job.id}
          job={job}
          topic={work.topic}
          team={team}
          revoked={work.revoked}
          details={team && job.role && job.answer ? details?.(job) : undefined}
          {...actions}
        />
      ))}
    </div>
  );
}
function useDismiss(open: boolean, close: () => void) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [open, close]);
  return root;
}
type Navigation = { active: Activity[]; jump: (id: string) => void } & Actions;
type Entry = { id: string; question: string; work?: WorkView };

// Older jobs can finish behind a newer conversation. Keep the insertion
// point and scroll position intact, and offer a single quiet way back.
export function TaskTray({
  entries,
  ...nav
}: { entries: Entry[] } & Navigation) {
  const before = useRef<Entry[]>([]);
  const [returned, update] = useState<string[]>([]);
  useEffect(() => {
    const pending = before.current.filter((t) => t.work?.active);
    before.current = entries;
    const finished = entries.filter(
      (t) =>
        t.id !== entries.at(-1)?.id &&
        t.work &&
        !t.work.active &&
        !t.work.revoked &&
        t.work.jobs.some((j) => j.phase === "failed" || j.phase === "done") &&
        pending.some((p) => p.id === t.id),
    );
    if (finished.length)
      update((old) =>
        [...new Set([...old, ...finished.map((t) => t.id)])].slice(-6),
      );
  }, [entries]);
  const recent = returned
    .map((id) =>
      entries.find((t) => t.id === id && !t.work?.active && !t.work?.revoked),
    )
    .filter((t): t is Entry => !!t);
  const item = recent[0];
  if (!nav.active.length && !item) return null;
  const issue = item?.work?.jobs.some((j) => j.phase === "failed");
  const name = item?.work?.jobs.at(-1)?.name;
  const clear = () => update((old) => old.filter((id) => id !== item?.id));
  return (
    <div className="task-tray">
      <ActiveWork {...nav} />
      {item && (
        <div className="work-return">
          <button
            type="button"
            title={item.question}
            onClick={() => {
              clear();
              nav.jump(item.id);
            }}
          >
            {issue ? <CircleAlert size={13} /> : <Check size={13} />}
            <b>
              {issue ? "查看未完成项" : name + "已完成"}
              {recent.length > 1 ? " +" + (recent.length - 1) : ""}
            </b>
            {!nav.active.length && <span>{compactTitle(item.question)}</span>}
          </button>
          <button
            type="button"
            className="work-icon"
            aria-label="忽略这条提醒"
            onClick={clear}
          >
            <X size={12} />
          </button>
        </div>
      )}
    </div>
  );
}
function ActiveWork({ active, jump, stop, guide }: Navigation) {
  const [open, set] = useState(false);
  const close = () => set(false);
  const root = useDismiss(open, close);
  const asks = active.filter((j) => j.phase === "asking");
  const running = active.filter((j) => j.phase === "running");
  const next = asks[0] ?? running[0] ?? active[0];
  if (!next) return null;
  return (
    <div ref={root} className="work-bar">
      <button
        type="button"
        className="work-toggle"
        aria-expanded={open}
        aria-label="正在处理的任务"
        onClick={() => set(!open)}
      >
        {asks.length ? <MessageCircle size={14} /> : <CircleDot size={13} />}
        <b>
          {asks.length
            ? asks.length + " 项等你决定"
            : running.length
              ? running.length + " 项进行中"
              : "正在排队"}
        </b>
        <span>
          {next.label} · {next.title}
        </span>
        <ChevronDown size={13} />
      </button>
      {open && (
        <div className="work-pop work-list">
          {active.map((a) => (
            <div key={a.job}>
              <button
                type="button"
                aria-label={"定位" + a.label}
                onClick={() => {
                  close();
                  jump(a.id);
                }}
              >
                <ArrowDown size={13} />
                <span>
                  <b>
                    {a.label} · {stateLabel[a.phase]}
                  </b>
                  <small>{a.title}</small>
                </span>
              </button>
              <button
                type="button"
                className="work-action"
                onClick={() => {
                  close();
                  guide({ job: a.job, name: a.label });
                }}
              >
                引导
              </button>
              <button
                type="button"
                className="work-icon"
                aria-label={"停止任务 " + a.label}
                onClick={() => {
                  close();
                  stop(a.job);
                }}
              >
                <Square size={11} />
              </button>
            </div>
          ))}
          {active.length > 1 && (
            <button
              type="button"
              className="work-stop"
              onClick={() => {
                close();
                stop("*");
              }}
            >
              停止全部任务
            </button>
          )}
        </div>
      )}
    </div>
  );
}
const labels: Record<Mode, string> = {
  auto: "默认用子对话，明确的多项工作会拆开处理",
  single: "单独开一项，和其他工作互不打断",
  talk: "直接和搭档讨论，不调用工具",
  plan: "先请搭档拆解，再分头处理和汇总，可能多次计费",
};
const icons = {
  auto: GitBranch,
  single: ArrowUpRight,
  talk: MessagesSquare,
  plan: Route,
};
export function RoutePicker({
  mode,
  route,
  change,
  target,
  active,
  guide,
  compact = false,
  question,
  request,
}: {
  mode: Mode;
  route: InputRoute;
  change: (mode: Mode) => void;
  target?: Target;
  active: Activity[];
  guide: (job: Target) => void;
  compact?: boolean;
  question: string;
  request: RefObject<(() => void) | null>;
}) {
  const [open, set] = useState(false);
  const close = () => set(false);
  const root = useDismiss(open, close);
  const team = teamTarget(active);
  const choose = route.type === "choose";
  const stopping = choose && route.action === "stop";
  useImperativeHandle(request, () => () => {
    set(true);
    requestAnimationFrame(() =>
      root.current?.querySelector<HTMLButtonElement>(".route-person")?.focus(),
    );
  });
  const next = route.type === "new" ? route.mode : mode;
  const Icon =
    route.type === "guide"
      ? Send
      : route.type === "stop" || stopping
        ? Square
        : route.type === "status"
          ? SlidersHorizontal
          : icons[next];
  const plan =
    route.type === "new" && next === "auto" && question.trim()
      ? planFor(question, "auto")
      : undefined;
  const label =
    route.type === "guide"
      ? (active.some((a) => a.job === route.job || a.id === route.job)
          ? "补充给"
          : "追问") + route.name
      : route.type === "stop"
        ? "停止" + route.name
        : route.type === "status"
          ? "查看进度"
          : choose
            ? stopping
              ? "停止哪一项"
              : "补充给谁"
            : next === "single"
              ? "另开任务"
              : plan === "plan"
                ? "先安排分工"
                : plan === "talk"
                  ? modes.talk
                  : plan && plan.tasks.length > 1
                    ? (plan.series ? "按顺序 · " : "分头处理 · ") +
                      plan.tasks.length +
                      " 项"
                    : plan
                      ? "子对话 · " + roleName(plan.tasks[0].role)
                      : modes[next];
  const summary =
    plan && typeof plan === "object" && plan.tasks.length > 1
      ? plan.tasks
          .map((t) => roleName(t.role))
          .join(plan.series ? " → " : "、") +
        "，再由主对话汇总。会发送多次模型请求。"
      : "选择这句话交给谁";
  return (
    <div className={"routing" + (compact ? " compact" : "")} ref={root}>
      <button
        type="button"
        className="route-pick"
        title={summary}
        aria-label="选择发送方式"
        aria-expanded={open}
        onClick={() => set(!open)}
      >
        <Icon size={13} />
        <span>{label}</span>
        <ChevronDown size={11} />
      </button>
      {!!target && (
        <button
          type="button"
          className="work-icon"
          aria-label="取消指定对象"
          onClick={() => {
            close();
            change("single");
          }}
        >
          <X size={12} />
        </button>
      )}
      {open && (
        <div className="work-pop routing-list">
          {choose && (
            <small className="route-hint">
              {(stopping ? "选好要停止的任务" : "选好要补充的对象") +
                (touchInput ? "，再点发送" : "，再按回车")}
            </small>
          )}
          {active.map((a) => (
            <button
              className="route-person"
              type="button"
              key={a.job}
              onClick={() => {
                close();
                guide({ name: a.label, job: a.job });
              }}
            >
              <CornerDownRight size={14} />
              <span>
                <b>
                  {stopping ? "停止" : "补充给"}
                  {a.label}
                </b>
                <small>{a.title}</small>
              </span>
            </button>
          ))}
          {team && !stopping && (
            <button
              className="route-person"
              type="button"
              onClick={() => {
                close();
                guide(team);
              }}
            >
              <GitBranch size={14} />
              <span>
                <b>同时补充给{team.name}</b>
                <small>分别重发尚未完成的子任务</small>
              </span>
            </button>
          )}
          {(["auto", "single", "talk", "plan"] as const).map((key) => {
            const Mark = icons[key];
            return (
              <button
                type="button"
                key={key}
                aria-pressed={key === mode && !target}
                aria-label={key === "single" ? "另开任务" : modes[key]}
                onClick={() => {
                  close();
                  change(key);
                }}
              >
                <Mark size={15} />
                <span>
                  <b>{key === "single" ? "另开任务" : modes[key]}</b>
                  {!compact && <small>{labels[key]}</small>}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

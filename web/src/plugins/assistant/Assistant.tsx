import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useMemo,
  useCallback,
  useSyncExternalStore,
} from "react";
import {
  ArrowUp,
  ArrowDown,
  ListChecks,
  FileSearch,
  ChevronDown,
  Sparkles,
  X,
  BookOpen,
  Minus,
  Pin,
  PinOff,
  Puzzle,
  RefreshCcw,
  Settings2,
  Square,
} from "lucide-react";
import { type Props, useStudio } from "../../host/studio";
import { desktop, explain, touchInput } from "../../host/bridge";
import { newId } from "../../host/queue";
import { IconButton } from "../../shared/ui";
import { connection, useModel, type Model } from "./connection";
import { FollowPanel } from "./follow/FollowPanel";
import { useLedger } from "./follow/ledger";
import { useReview } from "./follow/pause";
import { PluginPanel, usePluginPause } from "./plugins/Panel";
import {
  pluginIntent,
  pluginPermission,
  supportsPlugins,
} from "./plugins/session";
import { respondToFollow, type FollowPage } from "./follow/commands";
import { followIntent, timing } from "./follow/intent";
import { displayAction, displayReply, type RhythmChange } from "./rhythm";
import { Coordinator } from "./agents/coordinator";
import { TopicBook } from "./topics/book";
import { TopicPanel, restoreTurns } from "./topics/TopicPanel";
import { withQuote, quoteTooLong } from "./agents/history";
import { TaskTray, RoutePicker } from "./agents/Work";
import {
  activityOf,
  destination,
  inTopic,
  type Target,
} from "./agents/routing";
import { untargetedMode, type Mode } from "./agents/plan";
import {
  cursor,
  markPlace,
  privateAccess,
  selectionText,
  type Access as Scope,
} from "./tools";
import { Perch } from "./Companion";
import { Avatar, useScene } from "./portrait/Avatar";
import { paint, type Canvas, type Reference } from "./portrait/Illustration";
import { Shelf } from "./portrait/Shelf";
import { same, type Profile } from "./portrait/profile";
import { useTailor } from "./portrait/useTailor";
import { exampleFor, design, type Offer } from "./portrait/designer";
import { floatPet, useDesktop } from "./Desktop";
import { useComposerInput, useLogPosition } from "./useLogPosition";
import { TurnView, useTurnActions, type Turn } from "./TurnView";
import { Access } from "./Access";
import "./assistant.css";

// The transcript lives for the whole session. The coordinator separately
// limits which exchanges may be retried or sent back to the model.
function appendTurn(list: Turn[], row: Turn) {
  return [...list, row];
}
const prompts = [
  [
    "找思路",
    "我在这里卡住了。请给我三个不同的推进方向，说明各自会如何改变人物选择。",
  ],
  ["写大纲", "请帮我起草一份下一章的大纲，围绕人物目标、阻力和结尾转折展开。"],
  ["补人物", "请帮我设计一位人物，写出动机、弱点和与主角的关系。"],
  ["排时间线", "请按先后梳理关键事件，指出时间冲突，提交一条时间线草稿。"],
] as const;
export default function Assistant({ studio }: Props) {
  const { project } = useStudio(studio);
  const model = useModel(studio);
  return (
    <Conversation
      key={(project?.doc.id ?? "home") + "-" + connection(studio).version}
      studio={studio}
      model={model}
    />
  );
}
function Conversation({ studio, model }: Props & { model: Model }) {
  const { project, assistantOpen, modal, busy, assistantRequest, floating } =
    useStudio(studio);
  const [text, write] = useState("");
  const [turns, show] = useState<Turn[]>([]);
  const [conversation, newConversation] = useState(newId);
  const [intent, aim] = useState("讨论写作");
  const [designId, designingId] = useState("");
  const [scope, allow] = useState<Scope>(privateAccess);
  const [mode, setMode] = useState<Mode>("auto");
  const choose = useRef<(() => void) | null>(null);
  const [target, deliver] = useState<Target>();
  const [notice, inform] = useState("");
  const { ledger, list } = useLedger(
    studio,
    project?.doc.id ?? "",
    !!project?.revision,
  );
  const [topics] = useState(() => new TopicBook(studio, model, ledger));
  const desk = useSyncExternalStore(topics.subscribe, topics.get);
  const currentTopic = desk.topics.find((t) => t.id === desk.active);
  const preparing = useRef(new Set<string>());
  const [coordinator] = useState(
    () =>
      new Coordinator(studio, model, topics, (id, result) => {
        show((list) =>
          list.map((t) =>
            t.id === id ? { ...t, resolving: false, ...result } : t,
          ),
        );
        if (
          !result.work.revoked &&
          (!result.work.active ||
            result.work.jobs.some((j) => j.phase === "asking")) &&
          !studio.get().assistantOpen
        )
          inform(id);
      }),
  );
  useLayoutEffect(
    () =>
      coordinator.retain(
        new Set(
          turns
            .filter((t) => !t.designing)
            .slice(-20)
            .map((t) => t.id),
        ),
      ),
    [coordinator, turns],
  );
  const active = useMemo(
    () =>
      turns.flatMap((t) =>
        t.work ? activityOf(t.id, t.question, t.work) : [],
      ),
    [turns],
  );
  const { review, check } = useReview(
    studio,
    project?.doc.active ?? "",
    ledger,
    coordinator,
  );
  const [panel, panelTo] = useState<FollowPage | "topics" | "plugins">();
  const pluginPause = usePluginPause(
    studio,
    project?.doc.id,
    project?.doc.active,
  );
  const lastPlugin = pluginPause.reports[0];
  const pluginLabel = lastPlugin
    ? lastPlugin.error
      ? "本书插件未完成"
      : lastPlugin.title + " · " + lastPlugin.value
    : "";
  const hasPlugins = !!project?.revision && supportsPlugins(studio);
  useEffect(() => {
    if (check.topic && check.topic !== desk.active)
      review.configure({ topic: "" });
  }, [check.topic, desk.active, review]);
  const session = useRef(0);
  useEffect(() => {
    if (!model.endpoint || !project?.doc.id || !project.revision) return;
    const version = session.current;
    let mounted = true;
    void topics
      .restore()
      .then((archive) => {
        if (
          !mounted ||
          !archive ||
          session.current !== version ||
          topics.get().active !== archive.head.id
        )
          return;
        show((rows) => (rows.length ? rows : restoreTurns(archive)));
      })
      .catch((e) => {
        if (mounted) studio.toast(explain(e), true);
      });
    return () => {
      mounted = false;
    };
  }, [topics, studio, model.endpoint, project?.doc.id, !!project?.revision]);
  const useTopic = async (
    id: string,
    action: "resume" | "close" | "forget",
    ordinal?: number,
  ) => {
    if (coordinator.hasWork(id))
      throw Error("请先停止这个话题正在进行的工作。");
    const prefix = ordinal ? "继续第" + ordinal + "轮的任务" : "";
    if (
      prefix &&
      text.length + prefix.length + 1 > 8000 &&
      !text.startsWith(prefix)
    )
      throw Error("输入框已满，请先保留或发送草稿。");
    const archive = await topics.select(id, action);
    if (action !== "resume") {
      coordinator.detach(id);
      if (action === "forget")
        show((rows) =>
          rows.filter((t) => t.archived !== id && t.work?.topic?.id !== id),
        );
      deliver(undefined);
      return;
    }
    if (archive) {
      const saved = restoreTurns(archive);
      show((rows) => {
        const ids = new Set(rows.map((row) => row.id));
        return [...rows, ...saved.filter((row) => !ids.has(row.id))];
      });
      changeMode("auto");
      openPanel();
      aim("讨论写作");
      if (prefix) {
        write((s) => (s.startsWith(prefix) ? s : prefix + (s ? "\n" + s : "")));
      }
      reveal(
        (
          archive.page.turns.find((t) => t.ordinal === ordinal) ??
          archive.page.turns.at(-1)
        )?.id ?? "",
      );
    }
  };
  const reloadTopics = async () => {
    if (active.length) throw Error("还有任务在进行，请先等它结束或停止任务。");
    await topics.reload();
    session.current++;
    coordinator.reset(true);
    review.reset();
    allow({ ...privateAccess });
    deliver(undefined);
    studio.toast("已读取最新话题。选中想接回的那一项即可。");
  };
  const outstanding = list.items.filter(
    (t) => t.status === "open" || t.status === "suggested",
  ).length;
  const due = useMemo(() => {
    if (!project) return 0;
    const ids = project.doc.chapters.map((c) => c.id);
    return list.items.filter(
      (t) =>
        t.status === "open" && timing(t, ids, project.doc.active) === "now",
    ).length;
  }, [list.items, project?.doc.chapters, project?.doc.active]);
  const [dismissed, dismiss] = useState("");
  const dueNow = due && dismissed !== project?.doc.active;
  const reviewLabel = check.running
    ? "正在核对书稿"
    : check.unread
      ? check.result!.findings.length + " 条停笔建议"
      : check.error
        ? "检查未完成"
        : check.auto
          ? "停笔检查已开启"
          : dueNow
            ? "本章有 " + due + " 项约定"
            : "";
  const waiting = !!designId || active.length > 0;
  const thinking =
    !!designId || check.running || active.some((a) => a.phase === "running");
  const pending = useRef<AbortController | undefined>(undefined);
  const visible = !!assistantOpen && !modal;
  const latest = turns.at(-1);
  const tailor = useTailor(studio, model, latest);
  const { live, manual, shelf } = tailor;
  const fullPanel = panel === "topics" || panel === "plugins";
  const input = useComposerInput(visible && !shelf && !fullPanel);
  const prefilled = useRef<string | undefined>(undefined);
  const readingChat = visible && !shelf && !panel;
  const {
    log,
    reveal,
    latest: toLatest,
    away,
  } = useLogPosition(readingChat, turns);
  const openPanel = (next?: FollowPage | "topics" | "plugins") => {
    tailor.open(false);
    if (next) {
      dismiss(project?.doc.active ?? "");
      deliver(undefined);
      setMode(untargetedMode);
      tailor.setMode(undefined);
      review.seen();
    }
    panelTo(next);
  };
  useEffect(() => {
    if (panel && visible && check.unread) review.seen();
  }, [panel, visible, check.unread, review]);
  const scene = useScene(
    thinking,
    latest?.answer || latest?.note ? latest.id : undefined,
    live,
    visible,
    project ? studio.buffer : undefined,
  );
  const resolve = (
    value: string,
    fromDesktop: boolean,
    selection: Mode,
    to?: Target,
    editing?: Profile,
  ) => {
    const base = destination(value, active, selection, to);
    const route =
      to || selection !== "auto"
        ? base
        : inTopic(
            value,
            base,
            active,
            () => topics.match(value).topic?.id,
            (turn) => coordinator.topicOf(turn),
          );
    const explicit =
      !!editing || (!fromDesktop && !!manual && manual !== "writing");
    const creating =
      !explicit &&
      !to &&
      (selection === "auto" || selection === "single") &&
      pluginIntent(value);
    if (creating)
      return {
        route: { type: "new", mode: "single" } as const,
        creating: true,
        request: undefined,
        follow: undefined,
        display: undefined,
      };
    const display =
      selection === "auto" && !explicit && !to
        ? displayAction(value, studio.get().prefs, turns.at(-1)?.display?.scope)
        : undefined;
    let request = display
      ? undefined
      : tailor.route(value, fromDesktop, editing);
    if (
      to ||
      selection !== "auto" ||
      route.type === "status" ||
      route.type === "stop" ||
      (active.length &&
        request?.type === "design" &&
        !explicit &&
        !/你自己|把你|你变|你的|叫你|搭档|桌宠|助手|造型|头像|换装|小鹭/u.test(
          value,
        ))
    )
      request = undefined;
    const intent =
      selection === "auto" &&
      !editing &&
      !explicit &&
      (!request || request.type === "design")
        ? followIntent(value)
        : undefined;
    const follow =
      !to || (intent?.type === "remember" && intent.alsoWork)
        ? intent
        : undefined;
    return {
      route,
      creating: false,
      request: follow ? undefined : request,
      follow: display ? undefined : follow,
      display,
    };
  };
  const {
    route: delivery,
    request: cue,
    follow: tracking,
    display: adjusting,
    creating,
  } = resolve(text, false, mode, target);
  const designing =
    cue || (mode === "auto" && !target && manual && manual !== "writing");
  const changeMode = (next: Mode) => {
    setMode(next);
    deliver(undefined);
    tailor.setMode(undefined);
    input.current?.focus({ preventScroll: true });
  };
  const direct = (next: Target) => {
    deliver(next);
    setMode("auto");
    tailor.setMode(undefined);
    input.current?.focus({ preventScroll: true });
  };
  const authorize = useCallback(
    (next: Scope) => {
      if (
        Object.keys(next).every(
          (k) => next[k as keyof Scope] === scope[k as keyof Scope],
        )
      )
        return;
      review.reset();
      coordinator.reset(true);
      void topics
        .split(
          next.context !== "none" ||
            next.prose ||
            next.notes ||
            next.materials ||
            !!next.followups,
        )
        .catch((e) => studio.toast(explain(e), true));
      setMode(untargetedMode);
      deliver(undefined);
      allow(next);
    },
    [scope, review, coordinator, topics, studio],
  );
  const local = designing && cue?.type !== "design" && !!cue;
  const edit = (p: Profile, suggestion?: string) => {
    tailor.open(false);
    deliver(undefined);
    setMode("auto");
    tailor.setMode(p);
    if (suggestion) write(suggestion);
    input.current?.focus();
  };
  const preview = (offer: Offer, question: string, excerpt?: string) => {
    tailor.open(false);
    tailor.setMode(undefined);
    toLatest();
    deliver(undefined);
    setMode("auto");
    const row: Turn = {
      id: newId(),
      offer,
      designing: true,
      question,
      excerpt,
      uses: [],
      drafts: [],
    };
    show((list) => appendTurn(list, row));
    input.current?.focus();
  };
  const setup = () => studio.show({ type: "settings", tab: "assistant" });
  useEffect(
    () => () => {
      session.current++;
      pending.current?.abort();
      pending.current = undefined;
      coordinator.reset();
    },
    [coordinator],
  );
  useEffect(() => {
    if (!visible || !assistantRequest || !model.endpoint) return;
    tailor.open(false);
    panelTo(undefined);
    tailor.setMode("writing");
    aim(assistantRequest.label);
    write((value) =>
      value.includes(assistantRequest.prompt)
        ? value
        : value
          ? value + "\n" + assistantRequest.prompt
          : assistantRequest.prompt,
    );
    authorize(
      assistantRequest.selection
        ? { ...privateAccess, context: "selection" }
        : privateAccess,
    );
    studio.update({ assistantRequest: undefined });
  }, [visible, assistantRequest, model.endpoint, studio]);
  // Resume a conversation after folding. Without a conversation or a
  // draft, let a writer who was reviewing a checklist stay on that page.
  useLayoutEffect(() => {
    if (!assistantOpen && (turns.length || text)) {
      panelTo(undefined);
      tailor.open(false);
    }
  }, [assistantOpen, turns.length, text]);
  useLayoutEffect(() => {
    if (!visible || shelf) return;
    // Decide on entry only, never when a draft becomes empty. Leave room
    // to read on a phone, but resume composing a pending question.
    if (
      touchInput &&
      !assistantRequest &&
      (panel || (turns.length && !text && !manual && !target))
    )
      return;
    input.current?.focus({ preventScroll: true });
  }, [visible, assistantRequest, shelf, panel]);
  // A full panel unmounts the textarea. Place the caret after a new prompt
  // only once, after React has attached the replacement field and its value.
  // Never move the selection on an ordinary edit or on reopening a draft.
  useLayoutEffect(() => {
    const field = input.current;
    if (!field || prefilled.current === undefined) return;
    const expected = prefilled.current;
    prefilled.current = undefined;
    if (visible && field.value === expected) {
      field.focus({ preventScroll: true });
      field.setSelectionRange(expected.length, expected.length);
    }
  }, [input, visible, panel, text]);
  useLayoutEffect(() => {
    if (readingChat && notice && !away) {
      reveal(notice);
      inform("");
    }
  }, [readingChat, notice, away]);
  const reset = () => {
    session.current++;
    newConversation(newId());
    pending.current?.abort();
    pending.current = undefined;
    coordinator.reset();
    void topics.split(false).catch((e) => studio.toast(explain(e), true));
    review.reset();
    panelTo(undefined);
    designingId("");
    deliver(undefined);
    setMode("auto");
    inform("");
    show([]);
    tailor.reset();
    write("");
    allow({ ...privateAccess });
    toLatest();
    aim("讨论写作");
    input.current?.focus();
  };
  const handle = (job: string, action: "retry" | "stop", response?: string) => {
    try {
      const ok = response
        ? coordinator.guide(job, response)
        : action === "stop"
          ? coordinator.stop(job)
          : coordinator.retry(job);
      if (!ok) studio.toast("这项任务的状态已变化。请查看最新进度。");
      if (target?.job === job || job === "*") deliver(undefined);
      return ok;
    } catch (e) {
      studio.toast(explain(e), true);
      return false;
    }
  };
  const stop = () => {
    if (pending.current) pending.current.abort();
    else if (active.length)
      handle(active.length === 1 ? active[0].job : "*", "stop");
  };
  const previousDisplay = turns.findLast((t) => t.display?.change);
  const forgetAdjustment = (change: RhythmChange) =>
    show((rows) =>
      rows.map((row) =>
        row.display?.change === change
          ? { ...row, display: { scope: row.display.scope } }
          : row,
      ),
    );
  const send = async (
    desktopText?: string,
    attachment?: Canvas | Reference,
    editing?: Profile,
    desktopMode: Mode = "auto",
    desktopTarget?: Target,
  ): Promise<boolean> => {
    const fromDesktop = desktopText !== undefined;
    const question = attachment
      ? "excerpt" in attachment
        ? "根据我选的人物片段再设计一版"
        : "按确认的描述画一张搭档插画"
      : (desktopText ?? text).trim();
    if (!question || busy || question.length > 8000) return false;
    const {
      request: matched,
      creating: build,
      display,
      route,
      follow,
    } = resolve(
      question,
      fromDesktop,
      fromDesktop ? desktopMode : mode,
      fromDesktop ? desktopTarget : target,
      editing,
    );
    const request = attachment ? undefined : matched;
    const id = newId();
    const epoch = session.current;
    const clear = () => {
      // Each window advances its own log on send. A question from the
      // companion must not move the writer's bookmark or dismiss alerts.
      if (fromDesktop) return;
      if (!attachment) {
        tailor.setMode(undefined);
        write((value) => (value.trim() === question ? "" : value));
        aim("讨论写作");
        deliver(undefined);
        setMode("auto");
      }
      panelTo(undefined);
      toLatest();
      inform("");
    };
    const localReply = (
      note: string,
      link?: Turn["follow"],
      display?: Turn["display"],
    ) => {
      clear();
      show((list) =>
        appendTurn(list, {
          id,
          question,
          designing: false,
          uses: [],
          drafts: [],
          note,
          follow: link,
          display,
        }),
      );
      return true;
    };
    // The writer may have attached a commitment to either a fresh request
    // or a change of direction halfway through a task. Save it once the
    // destination has actually accepted the message.
    const remember = (turn: string) => {
      if (follow?.type !== "remember") return;
      const done = (feedback: string) => {
        if (epoch !== session.current) return;
        show((rows) =>
          rows.map((r) =>
            r.id === turn ? { ...r, feedback, follow: "items" } : r,
          ),
        );
      };
      void ledger
        .add(follow.items.map((text) => ({ text })))
        .then(async (added) => {
          const topic = coordinator.topicOf(turn);
          if (topic) await topics.link(topic, ledger.references(follow.items));
          done(
            added.length
              ? "记入跟进 · " + added.map((i) => i.text).join("、")
              : "这件事已在跟进。",
          );
        })
        .catch((e) => done(explain(e)));
    };
    if (!request && !attachment) {
      if (build) {
        if (!hasPlugins)
          return localReply("请打开一本已保存的作品，再为这本书编写插件。");
        if (!model.endpoint || !model.tools)
          return localReply(
            "请在助手设置里连接支持工具调用的模型，并开启「工具调用」。",
          );
      }
      if (display) {
        const previous = previousDisplay?.display?.change;
        const state = studio.get();
        const result = displayReply(
          display,
          state.prefs,
          previous,
          state.growth?.enabled,
        );
        if (result.apply) studio.preferences(result.apply);
        if (result.undone && previous) forgetAdjustment(previous);
        return localReply(result.note, undefined, {
          scope: result.scope,
          change: result.change,
        });
      }
      if (follow && !project)
        return localReply(
          "请先打开要跟进的作品，再把这句话告诉我。还没有保存或发送给模型。",
        );
      if (
        follow &&
        !(follow.type === "remember" && follow.alsoWork && model.endpoint)
      ) {
        try {
          const matched =
            follow.type === "remember" ? topics.match(question) : undefined;
          const answer = await respondToFollow(
            follow,
            ledger,
            review,
            !!model.endpoint,
          );
          if (epoch !== session.current) return true;
          if (
            matched?.topic &&
            !matched.uncertain &&
            follow.type === "remember"
          ) {
            await topics
              .link(matched.topic.id, ledger.references(follow.items))
              .catch((e) =>
                studio.toast("事项已保存，未能关联话题。" + explain(e), true),
              );
          }
          const offline = follow.type === "remember" && follow.alsoWork;
          localReply(
            answer.note +
              (offline ? "连接写作模型后可以继续处理写作要求。" : ""),
            answer.link,
          );
          if (answer.show && !fromDesktop) openPanel(answer.link);
          return true;
        } catch (e) {
          studio.toast(explain(e), true);
          return false;
        }
      }
      if (route.type === "choose") {
        if (!fromDesktop) choose.current?.();
        return false;
      }
      if (route.type === "status")
        return localReply(
          [
            coordinator.status(),
            ...(check.running
              ? ["正在检查正文和跟进事项。"]
              : check.waiting
                ? ["本次写入已排入停笔检查。"]
                : []),
          ].join("\n"),
        );
      if (
        (check.running || check.waiting) &&
        !active.length &&
        /^(?:先)?(?:停下|停止|停|取消)(?:检查|一下)?[。！!]?$/u.test(question)
      ) {
        review.cancel();
        return localReply("已停止这次检查。");
      }
      if (route.type === "stop") {
        if (route.job === "*") review.cancel();
        if (!handle(route.job, "stop")) return false;
        return localReply("已停止" + route.name + "。已完成的内容还在。");
      }
      if (
        route.type === "guide" &&
        active.some((a) => a.job === route.job || a.id === route.job)
      ) {
        if (!handle(route.job, "retry", question)) return false;
        clear();
        const origin = active.find(
          (a) => a.job === route.job || a.id === route.job,
        );
        if (origin) {
          remember(origin.id);
          if (!fromDesktop && origin.id !== latest?.id) reveal(origin.id);
        }
        return true;
      }
      if (!model.endpoint) {
        if (!fromDesktop && manual === "writing") {
          setup();
          return false;
        }
        return localReply(
          "在砚舟里连接模型后就能讨论写作。现在可以直接说「变成一只戴眼镜的黑猫」。",
        );
      }
      if (project) studio.buffer.finishComposition();
      const now = cursor(studio);
      const context = now ? selectionText(now, scope) : "";
      if (scope.context !== "none" && !context) {
        studio.toast("没有可分享的节选。请重新选文，或选择不附文稿。", true);
        return false;
      }
      if (preparing.current.has(question)) return false;
      preparing.current.add(question);
      const place = now && markPlace(now);
      const row: Turn = {
        id,
        resolving: true,
        question,
        designing: false,
        uses: [],
        drafts: [],
        place,
      };
      show((list) => appendTurn(list, row));
      try {
        await coordinator.start(
          {
            id,
            mode: route.type === "new" ? route.mode : "single",
            authoring:
              hasPlugins &&
              (build || !!scope.plugins) &&
              pluginPermission(question),
            question,
            profile: live,
            place,
            context,
            access: scope,
            intent: fromDesktop ? "桌面讨论" : intent,
          },
          route.type === "guide" ? route.job : undefined,
        );
        if (session.current !== epoch) return false;
        remember(id);
      } catch (e) {
        show((list) => list.filter((t) => t.id !== id));
        if (!(e instanceof DOMException && e.name === "AbortError"))
          studio.toast(explain(e), true);
        return false;
      } finally {
        preparing.current.delete(question);
      }
      clear();
      return true;
    }
    if (pending.current) {
      studio.toast("还在处理上一版造型，可以先讨论写作。");
      return false;
    }
    const controller = new AbortController();
    pending.current = controller;
    designingId(id);
    clear();
    show((list) =>
      appendTurn(list, { id, question, designing: true, uses: [], drafts: [] }),
    );
    const update = (patch: Partial<Turn>) => {
      if (pending.current === controller)
        show((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    };
    const renderDesign = async () => {
      try {
        const result = attachment
          ? "excerpt" in attachment
            ? await design(
                attachment.base,
                question,
                model,
                controller.signal,
                attachment.excerpt,
              )
            : { offer: await paint(model, attachment, controller.signal) }
          : await tailor.respond(request!, question, controller.signal);
        controller.signal.throwIfAborted();
        update(result);
      } catch (e) {
        update({ error: controller.signal.aborted ? "已停止。" : explain(e) });
      } finally {
        if (pending.current === controller) {
          pending.current = undefined;
          designingId("");
        }
      }
    };
    void renderDesign();
    return true;
  };
  useDesktop(studio, {
    conversation,
    live,
    scene,
    adopt: (id) => {
      const offer = turns.find((t) => t.id === id)?.offer;
      if (offer) tailor.wear(offer.p);
    },
    model: model.endpoint ? model.model : "",
    scope,
    waiting,
    turns,
    active,
    designId,
    send: (q, base, delivery, to) => send(q, undefined, base, delivery, to),
    reviewLabel,
    reviewAlert: check.unread || !!dueNow,
    reveal: (id) => {
      tailor.open(false);
      const link = turns.find((t) => t.id === id)?.follow;
      if (id === "follow" || link) openPanel(link ?? "check");
      else {
        panelTo(undefined);
        reveal(id);
      }
    },
    stop,
    handle,
  });
  const rememberAnswer = (raw: string) => {
    if (text.trim()) {
      studio.toast("输入框里还有话没发，先保留你的输入。");
      return;
    }
    const compact = raw.replace(/\s+/gu, " ").trim();
    if (Array.from(compact).length > 500)
      studio.toast("这段答复较长，已取前 500 字。可以改成一句话再记。");
    changeMode("auto");
    write("记住，" + Array.from(compact).slice(0, 500).join(""));
  };
  const prompt = (message: string, label: string) => {
    changeMode("auto");
    if (!input.current) prefilled.current = message;
    write(message);
    aim(label);
    input.current?.focus();
  };
  const actions = useTurnActions({
    plugins: () => openPanel("plugins"),
    direct,
    handle,
    rememberAnswer,
    quote: (source, label) => {
      const value = withQuote(text, source, label);
      if (!value) return studio.toast(quoteTooLong);
      changeMode("talk");
      aim("讨论写作");
      write(value);
    },
    openPanel,
    preview,
    edit,
    prompt,
    undoDisplay: () => void send("撤销刚才的显示设置"),
    shelf: () => tailor.open(true),
    wear: (p) => {
      if (tailor.wear(p)) input.current?.focus();
    },
    save: tailor.save,
    undoWear: () => tailor.undo?.(),
    draw: (canvas) => void send(undefined, canvas),
  });
  return (
    <>
      <Perch
        studio={studio}
        busy={thinking}
        visit={() => {
          if (turns.length || text) return;
          if (check.unread) openPanel("check");
          else if (pluginLabel) openPanel("plugins");
          else if (!notice && dueNow) openPanel("items");
        }}
        note={
          check.unread
            ? reviewLabel
            : notice
              ? active.some((a) => a.phase === "asking")
                ? "需要你决定"
                : "有新回复"
              : pluginLabel ||
                (dueNow ? "本章有 " + due + " 项约定" : undefined)
        }
        p={live}
        scene={scene}
      />
      {/* Keep edited suggestions and acceptance state while the writer is
          thinking, typing, or using the floating window. */}
      {(assistantOpen || turns.length > 0) && (
        <aside
          className="assistant-window"
          data-writing="companion"
          data-touch={touchInput || undefined}
          aria-label={live.name + "对话"}
          hidden={!visible}
          inert={busy}
        >
          <header>
            <button
              type="button"
              className="pet-profile"
              title="设计与更换搭档"
              aria-label="设计与更换搭档"
              aria-expanded={shelf}
              disabled={!!designId}
              onClick={() => {
                panelTo(undefined);
                tailor.open(!shelf);
              }}
            >
              <Avatar p={live} scene={scene} />
              {(!currentTopic || !project) && (
                <>
                  <span className="assistant-title">
                    <b>{live.name}</b>
                    <small
                      title={
                        model.endpoint
                          ? model.model + " · " + new URL(model.endpoint).host
                          : "未连接模型"
                      }
                    >
                      {model.model ? "主对话 · " + model.model : "写作助手"}
                    </small>
                  </span>
                  <ChevronDown size={13} />
                </>
              )}
            </button>
            {currentTopic && project && (
              <button
                type="button"
                className="topic-switch"
                aria-label="切换本书话题"
                aria-expanded={panel === "topics"}
                disabled={!!designId}
                title={
                  currentTopic.title +
                  " · " +
                  model.model +
                  " · " +
                  new URL(model.endpoint).host
                }
                onClick={() =>
                  openPanel(panel === "topics" ? undefined : "topics")
                }
              >
                <span className="assistant-title">
                  <b>{live.name}</b>
                  <small>{currentTopic.title}</small>
                </span>
                <ChevronDown size={13} />
              </button>
            )}
            <span className="spacer" />
            {project && (
              <button
                type="button"
                className="follow-toggle"
                aria-expanded={!!panel}
                aria-label="创作跟进"
                title={"创作跟进 · " + outstanding + " 项待跟进"}
                onClick={() => openPanel(panel ? undefined : "items")}
              >
                <ListChecks size={17} />
                {!!outstanding && <i />}
              </button>
            )}
            {desktop && (
              <IconButton
                icon={floating ? PinOff : Pin}
                label={floating ? "收回桌面" + live.name : "悬浮到桌面"}
                size={16}
                onClick={() => void floatPet(studio, !floating)}
              />
            )}
            {turns.length > 0 && (
              <IconButton
                icon={RefreshCcw}
                size={16}
                label="新对话"
                onClick={reset}
              />
            )}
            <IconButton
              icon={Settings2}
              size={17}
              label="助手设置"
              onClick={setup}
            />
            <IconButton
              icon={Minus}
              label={"收起" + live.name}
              onClick={() => studio.assistant(false)}
            />
          </header>
          {panel === "topics" && project && (
            <TopicPanel
              store={topics}
              back={() => openPanel("items")}
              chat={() => openPanel()}
              operate={useTopic}
              reload={reloadTopics}
              working={(id) => coordinator.hasWork(id)}
              items={list.items}
              persistent={model.remember !== false}
            />
          )}
          {panel === "plugins" && project && (
            <PluginPanel
              studio={studio}
              book={project.doc.id}
              model={model}
              back={() => openPanel()}
              setup={setup}
              {...pluginPause}
              compose={(q) => {
                if (text.trim())
                  return studio.toast(
                    "输入框里还有内容，请先返回对话保留或发送。",
                  );
                openPanel();
                prompt(q, "制作本书插件");
              }}
            />
          )}
          {panel && !fullPanel && project && (
            <FollowPanel
              plugins={hasPlugins ? () => openPanel("plugins") : undefined}
              topics={model.endpoint ? () => openPanel("topics") : undefined}
              ledger={ledger}
              review={review}
              model={model}
              setup={setup}
              chapter={project.doc.active}
              checking={panel === "check"}
              names={new Map(project.doc.chapters.map((c) => [c.id, c.title]))}
              back={() => openPanel()}
              add={() => {
                openPanel();
                changeMode("auto");
                write((v) => (v.startsWith("记住，") ? v : "记住，" + v));
              }}
              discuss={(message) => {
                openPanel();
                changeMode("talk");
                write((q) => (q.trim() ? q + "\n" + message : message));
              }}
            />
          )}
          {!shelf && !panel && !!pluginLabel && (
            <button
              className="follow-status"
              type="button"
              onClick={() => openPanel("plugins")}
            >
              <Puzzle size={14} />
              {pluginLabel}
              {pluginPause.reports.length > 1
                ? " · 另 " + (pluginPause.reports.length - 1) + " 项"
                : ""}
              <ChevronDown size={13} />
            </button>
          )}
          {!shelf && !panel && !!reviewLabel && (
            <button
              className="follow-status"
              type="button"
              onClick={() =>
                openPanel(
                  dueNow && !check.unread && !check.auto ? "items" : "check",
                )
              }
            >
              <FileSearch size={14} />
              {reviewLabel}
              <ChevronDown size={13} />
            </button>
          )}
          {!shelf && !panel && desk.error && project && (
            <button
              className="follow-status"
              type="button"
              onClick={() => openPanel("topics")}
            >
              话题记录未同步，查看并重新读取
            </button>
          )}
          {!shelf && !panel && visible && (
            <TaskTray
              entries={turns}
              active={active}
              jump={reveal}
              stop={(job) => handle(job, "stop")}
              guide={direct}
            />
          )}
          {shelf && (
            <Shelf
              studio={studio}
              live={live}
              base={tailor.last ?? live}
              saved={tailor.saved}
              close={() => tailor.open(false)}
              edit={edit}
              show={preview}
              save={tailor.save}
            />
          )}
          <div
            hidden={shelf || !!panel}
            ref={log}
            className="conversation"
            role="log"
            aria-live="polite"
          >
            {!model.endpoint && !turns.length ? (
              <div className="connection-prompt">
                <h3>陪你想想下一句。</h3>
                <p>
                  {project
                    ? "可以直接说「记住，下一章让阿禾出场」。连上模型后，我还能在你停笔时帮你核对正文。"
                    : "连上自己的模型，可以聊情节、查设定，也能一起起草大纲和人物。"}
                </p>
                <button className="btn primary" onClick={setup}>
                  连接写作模型
                </button>
                {project && (
                  <button
                    className="link"
                    onClick={() => {
                      studio.assistant(false);
                      studio.materials("");
                    }}
                  >
                    <BookOpen size={15} />
                    先查本书的素材
                  </button>
                )}
                <button
                  type="button"
                  className="design-line"
                  onClick={() => edit(live, exampleFor(live))}
                >
                  <Sparkles size={15} />
                  <span>
                    离线也能换搭档<small>试试说「变成一只戴眼镜的黑猫」</small>
                  </span>
                </button>
              </div>
            ) : !turns.length ? (
              <div className="conversation-start">
                <h3>写到哪儿卡住了？</h3>
                <p>
                  {project
                    ? "写大纲、理人物，交给我在后台做。想到什么随时补充，也能说「记住，下一章让阿禾出场」。"
                    : "可以先聊灵感。打开作品后，就能查资料、起草人物和大纲。"}
                </p>
                <div className="chips">
                  {prompts.map(([label, message]) => (
                    <button key={label} onClick={() => prompt(message, label)}>
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="link"
                  onClick={() => tailor.open(true)}
                >
                  <Sparkles size={14} />
                  设计我的搭档
                </button>
              </div>
            ) : null}
            {turns.map((turn) => (
              <TurnView
                key={turn.id}
                turn={turn}
                studio={studio}
                model={model}
                actions={actions}
                project={!!project}
                canUndoDisplay={turn.id === previousDisplay?.id}
                designing={turn.id === designId}
                locked={!!designId && !!(turn.offer || turn.choose)}
                worn={!!turn.offer && same(live, turn.offer.p)}
                saved={!!turn.offer && tailor.isSaved(turn.offer.p)}
                canUndoWear={!!turn.offer && !!tailor.undo}
              />
            ))}
          </div>
          {!shelf && !fullPanel && (
            <>
              {designing ? (
                <div className="design-cue">
                  <Sparkles size={13} />
                  <span>
                    {!model.endpoint || local
                      ? "本机调整 · 不发送文稿"
                      : "设计搭档 · 只发描述和造型"}
                  </span>
                  <button
                    type="button"
                    aria-label="改为讨论写作"
                    title="改为讨论写作"
                    onClick={() => {
                      tailor.setMode("writing");
                      input.current?.focus();
                    }}
                  >
                    <X size={13} />
                  </button>
                </div>
              ) : (
                model.endpoint &&
                !adjusting &&
                project &&
                !panel &&
                visible && (
                  <Access
                    studio={studio}
                    scope={scope}
                    locked={!!designId}
                    tools={model.tools}
                    onChange={authorize}
                  />
                )
              )}
              <form
                className="ask"
                onSubmit={(e) => {
                  e.preventDefault();
                  void send();
                }}
              >
                <textarea
                  ref={input}
                  rows={3}
                  maxLength={8000}
                  value={text}
                  onChange={(e) => write(e.target.value)}
                  aria-label={"问" + live.name}
                  placeholder={
                    panel
                      ? "记住，下一章…"
                      : target
                        ? "给" + target.name + "补充一句…"
                        : manual && manual !== "writing"
                          ? "想怎么改" +
                            manual.name +
                            "？外观、动作、口吻都可以…"
                          : !model.endpoint
                            ? project
                              ? "记一件事，或换个搭档…"
                              : "和我说说你想要的搭档…"
                            : active.length
                              ? "补充要求，或另开一项…"
                              : "和" + live.name + "说说…"
                  }
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      !e.shiftKey &&
                      !e.nativeEvent.isComposing &&
                      e.nativeEvent.keyCode !== 229
                    ) {
                      e.preventDefault();
                      void send();
                    }
                  }}
                />
                <div>
                  {creating ? (
                    <button
                      type="button"
                      className="link follow-shortcut"
                      onClick={() => changeMode("talk")}
                      title="切换为只聊聊"
                    >
                      <Puzzle size={13} />
                      本书插件 ·{" "}
                      {pluginPermission(text) === "test"
                        ? "仅测试"
                        : "测试后启用"}
                      <X size={12} />
                    </button>
                  ) : adjusting ? (
                    <button
                      type="button"
                      className="link follow-shortcut"
                      title="切换为只聊聊"
                      onClick={() => changeMode("talk")}
                    >
                      <Settings2 size={13} />
                      显示偏好 · 本机
                      <X size={12} />
                    </button>
                  ) : tracking &&
                    !(
                      tracking.type === "remember" &&
                      tracking.alsoWork &&
                      model.endpoint &&
                      project
                    ) ? (
                    <button
                      type="button"
                      className="link follow-shortcut"
                      onClick={() => changeMode("talk")}
                      title="切换为只聊聊"
                    >
                      <ListChecks size={13} />
                      {!project
                        ? "请先打开作品"
                        : tracking.type === "remember"
                          ? "记入本书 · 本机"
                          : "创作跟进"}
                      <X size={12} />
                    </button>
                  ) : model.endpoint ? (
                    !designing ? (
                      <RoutePicker
                        question={text}
                        request={choose}
                        mode={mode}
                        route={delivery}
                        target={target}
                        active={active}
                        change={changeMode}
                        guide={direct}
                      />
                    ) : (
                      <small title={model.endpoint}>
                        {local ? "本机" : new URL(model.endpoint).host}
                      </small>
                    )
                  ) : turns.length ? (
                    <button type="button" className="link" onClick={setup}>
                      连接写作模型
                    </button>
                  ) : (
                    <small>
                      {project ? "本机记事 · 试装" : "本机试装 · 未连接模型"}
                    </small>
                  )}
                  <span className="spacer" />
                  {readingChat && away && (
                    <IconButton
                      icon={ArrowDown}
                      size={16}
                      className={notice ? "unread-reply" : ""}
                      label={notice ? "跳到新回复" : "回到最新消息"}
                      onClick={() => {
                        if (notice) {
                          reveal(notice);
                          inform("");
                        } else toLatest();
                      }}
                    />
                  )}
                  {waiting && (
                    <button
                      type="button"
                      aria-label={
                        active.length > 1 && !designId
                          ? "停止全部任务"
                          : "停止回复"
                      }
                      title={
                        designId
                          ? "停止设计"
                          : active.length > 1
                            ? "停止全部任务"
                            : "停止回复"
                      }
                      className="ask-stop"
                      onClick={stop}
                    >
                      <Square size={12} />
                    </button>
                  )}
                  <button
                    className="ask-send"
                    aria-label="发送问题"
                    disabled={!text.trim() || !!(designId && designing)}
                    type="submit"
                  >
                    <ArrowUp size={18} />
                  </button>
                </div>
              </form>
            </>
          )}
        </aside>
      )}
    </>
  );
}

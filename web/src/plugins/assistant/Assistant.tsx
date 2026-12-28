import { useEffect, useLayoutEffect, useRef, useState, useMemo } from "react";
import {
  ArrowUp,
  ListChecks,
  FileSearch,
  ChevronDown,
  Sparkles,
  X,
  BookOpen,
  Check,
  LoaderCircle,
  Minus,
  Pin,
  PinOff,
  RefreshCcw,
  Settings2,
  Square,
} from "lucide-react";
import { type Props, useStudio } from "../../host/studio";
import { desktop, explain } from "../../host/bridge";
import { newId } from "../../host/queue";
import { IconButton } from "../../shared/ui";
import { connection, useModel, type Model } from "./connection";
import { FollowPanel } from "./follow/FollowPanel";
import { useLedger } from "./follow/ledger";
import { useReview } from "./follow/pause";
import { respondToFollow, type FollowPage } from "./follow/commands";
import { followIntent, timing } from "./follow/intent";
import {
  displayAction,
  displayReply,
  type DisplayReply,
  type RhythmChange,
} from "./rhythm";
import { Coordinator } from "./agents/coordinator";
import { TaskTray, RoutePicker, WorkLog } from "./agents/Work";
import {
  activityOf,
  destination,
  type Target,
  type WorkView,
} from "./agents/routing";
import type { Mode } from "./agents/plan";
import {
  cursor,
  privateAccess,
  selectionText,
  type Suggestion,
  type Access as Scope,
  type Place,
} from "./tools";
import { Perch } from "./Companion";
import { Avatar, useScene } from "./portrait/Avatar";
import {
  Illustration,
  paint,
  type Canvas,
  type Reference,
} from "./portrait/Illustration";
import { Fitting } from "./portrait/Fitting";
import { Shelf, Cast } from "./portrait/Shelf";
import { same, original, type Profile } from "./portrait/profile";
import { useTailor } from "./portrait/useTailor";
import {
  personOffer,
  exampleFor,
  design,
  type LocalDesignTurn,
  type Offer,
} from "./portrait/designer";
import { floatPet, useDesktop } from "./Desktop";
import { Answer, Proposal } from "./Draft";
import { Access } from "./Access";
import "./assistant.css";

type Turn = LocalDesignTurn & {
  designing: boolean;
  id: string;
  question: string;
  answer?: string;
  error?: string;
  uses: string[];
  drafts: Suggestion[];
  place?: Place;
  work?: WorkView;
  follow?: FollowPage;
  feedback?: string;
  display?: Pick<DisplayReply, "scope" | "change">;
};
// Keep a run of costume experiments from evicting an edited writing
// proposal. Only the latest writing exchanges go to the text model.
function appendTurn(list: Turn[], row: Turn) {
  const sameKind = list.filter((t) => t.designing === row.designing);
  const evict =
    sameKind.length >= 20 ? sameKind.find((t) => !t.work?.active) : undefined;
  return [...(evict ? list.filter((t) => t !== evict) : list), row];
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
  const [targetTurn, reveal] = useState("");
  const [intent, aim] = useState("讨论写作");
  const [designId, designingId] = useState("");
  const [scope, allow] = useState<Scope>(privateAccess);
  const [mode, setMode] = useState<Mode>("auto");
  const choose = useRef<(() => void) | null>(null);
  const [target, deliver] = useState<Target>();
  const [notice, inform] = useState("");
  const [coordinator] = useState(
    () =>
      new Coordinator(studio, model, (id, result) => {
        show((list) =>
          list.map((t) => (t.id === id ? { ...t, ...result } : t)),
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
    () => coordinator.retain(new Set(turns.map((t) => t.id))),
    [coordinator, turns],
  );
  const active = useMemo(
    () =>
      turns.flatMap((t) =>
        t.work ? activityOf(t.id, t.question, t.work) : [],
      ),
    [turns],
  );
  const { ledger, list } = useLedger(
    studio,
    project?.doc.id ?? "",
    !!project?.revision,
  );
  const { review, check } = useReview(
    studio,
    project?.doc.active ?? "",
    ledger,
    coordinator,
  );
  const [panel, panelTo] = useState<FollowPage>();
  const session = useRef(0);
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
  const pinned = useRef(true);
  const input = useRef<HTMLTextAreaElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const pending = useRef<AbortController | undefined>(undefined);
  const visible = !!assistantOpen && !modal;
  const latest = turns.at(-1);
  const tailor = useTailor(studio, model, latest);
  const { live, manual, shelf } = tailor;
  const openPanel = (next?: FollowPage) => {
    tailor.open(false);
    if (next) {
      dismiss(project?.doc.active ?? "");
      deliver(undefined);
      setMode("auto");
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
    const route = destination(value, active, selection, to);
    const explicit =
      !!editing || (!fromDesktop && !!manual && manual !== "writing");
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
  const authorize = (next: Scope) => {
    if (
      Object.keys(next).every(
        (k) => next[k as keyof Scope] === scope[k as keyof Scope],
      )
    )
      return;
    review.reset();
    coordinator.reset(true);
    setMode("auto");
    deliver(undefined);
    allow(next);
  };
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
    reveal("");
    deliver(undefined);
    setMode("auto");
    pinned.current = true;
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
  // A delayed focus can steal the first keystroke after the writer
  // immediately clicks back into the manuscript.
  useLayoutEffect(() => {
    if (visible && !shelf) {
      pinned.current = true;
      input.current?.focus({ preventScroll: true });
      if (notice) {
        reveal(notice);
        inform("");
      }
    }
  }, [visible, assistantRequest, shelf]);
  useEffect(() => {
    if (!visible || shelf) {
      reveal("");
      return;
    }
    const log = body.current;
    if (!log) return;
    const target =
      targetTurn &&
      Array.from(log.querySelectorAll<HTMLElement>(".conversation-turn")).find(
        (el) => el.dataset.turn === targetTurn,
      );
    if (target) {
      (
        target.querySelector(
          ".agent-proposal,.ai-draft,.draft-result,.try-on",
        ) ?? target
      ).scrollIntoView({ block: "nearest" });
      pinned.current = false;
      reveal("");
    } else if (pinned.current && !log.contains(document.activeElement))
      log.scrollTop = log.scrollHeight;
  }, [turns, visible, targetTurn, shelf]);
  useLayoutEffect(() => {
    const log = body.current;
    if (!visible || shelf || !log || !latest?.offer) return;
    let pinned = true;
    // Shrinking the window can trigger scroll anchoring before a resize
    // observer runs. Only an intentional scroll should unpin the preview.
    const unpin = () => {
      pinned = false;
    };
    const track = () => {
      if (log.scrollTop + log.clientHeight >= log.scrollHeight - 5)
        pinned = true;
    };
    const resize = new ResizeObserver(() => {
      if (pinned) log.scrollTop = log.scrollHeight;
    });
    log.addEventListener("scroll", track);
    log.addEventListener("wheel", unpin, { passive: true });
    log.addEventListener("touchmove", unpin, { passive: true });
    resize.observe(log);
    if (log.lastElementChild) resize.observe(log.lastElementChild);
    return () => {
      resize.disconnect();
      log.removeEventListener("scroll", track);
      log.removeEventListener("wheel", unpin);
      log.removeEventListener("touchmove", unpin);
    };
  }, [visible, shelf, latest]);
  const reset = () => {
    session.current++;
    pending.current?.abort();
    pending.current = undefined;
    coordinator.reset();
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
    reveal("");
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
      if (!fromDesktop && !attachment) {
        tailor.setMode(undefined);
        write((value) => (value.trim() === question ? "" : value));
        aim("讨论写作");
        deliver(undefined);
        setMode("auto");
      }
      if (!fromDesktop) panelTo(undefined);
      pinned.current = true;
      reveal("");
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
        .then((added) =>
          done(
            added.length
              ? "记入跟进 · " + added.map((i) => i.text).join("、")
              : "这件事已在跟进。",
          ),
        )
        .catch((e) => done(explain(e)));
    };
    if (!request && !attachment) {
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
          const answer = await respondToFollow(
            follow,
            ledger,
            review,
            !!model.endpoint,
          );
          if (epoch !== session.current) return true;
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
          if (origin.id !== latest?.id) reveal(origin.id);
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
      const place = cursor(studio);
      const context = place ? selectionText(place, scope) : "";
      if (scope.context !== "none" && !context) {
        studio.toast("没有可分享的节选。请重新选文，或选择不附文稿。", true);
        return false;
      }
      const row: Turn = {
        id,
        question,
        designing: false,
        uses: [],
        drafts: [],
        place,
      };
      show((list) => appendTurn(list, row));
      try {
        coordinator.start(
          {
            id,
            mode: route.type === "new" ? route.mode : "single",
            question,
            profile: live,
            place,
            context,
            access: scope,
            intent: fromDesktop ? "桌面讨论" : intent,
          },
          route.type === "guide" ? route.job : undefined,
        );
        remember(id);
      } catch (e) {
        show((list) => list.filter((t) => t.id !== id));
        studio.toast(explain(e), true);
        return false;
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
    live,
    scene,
    adopt: (id) => {
      const offer = turns.slice(-5).find((t) => t.id === id)?.offer;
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
    write(message);
    aim(label);
    input.current?.focus();
  };
  return (
    <>
      <Perch
        studio={studio}
        busy={thinking}
        visit={() => {
          if (check.unread) openPanel("check");
          else if (!notice && dueNow) openPanel("items");
        }}
        note={
          check.unread
            ? reviewLabel
            : notice
              ? active.some((a) => a.phase === "asking")
                ? "需要你决定"
                : "有新回复"
              : dueNow
                ? "本章有 " + due + " 项约定"
                : undefined
        }
        p={live}
        scene={scene}
      />
      {/* Keep edited suggestions and acceptance state while the writer is
          thinking, typing, or using the floating window. */}
      {(assistantOpen || turns.length > 0) && (
        <aside
          className="assistant-window"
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
            </button>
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
          {panel && project && (
            <FollowPanel
              ledger={ledger}
              review={review}
              model={model}
              setup={setup}
              chapter={project.doc.active}
              checking={panel === "check"}
              names={new Map(project.doc.chapters.map((c) => [c.id, c.title]))}
              back={() => {
                openPanel();
                input.current?.focus();
              }}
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
          {!shelf && !panel && visible && (
            <TaskTray
              entries={turns}
              active={active}
              jump={(id) => {
                reveal(id);
                pinned.current = false;
              }}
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
            ref={body}
            onWheel={(e) => {
              if (e.deltaY < 0) {
                pinned.current = false;
                reveal("");
              }
            }}
            onTouchMove={() => {
              pinned.current = false;
              reveal("");
            }}
            onScroll={(e) => {
              const el = e.currentTarget;
              if (el.scrollTop + el.clientHeight >= el.scrollHeight - 5)
                pinned.current = true;
            }}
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
              <section
                key={turn.id}
                data-turn={turn.id}
                className="conversation-turn"
              >
                <p className="author-question">{turn.question}</p>
                {turn.work && (
                  <WorkLog
                    work={turn.work}
                    guide={direct}
                    stop={(job) => handle(job, "stop")}
                    retry={(job) => handle(job, "retry")}
                    answer={(job, text) => handle(job, "retry", text)}
                    details={(job) => (
                      <Answer
                        studio={studio}
                        content={job.answer!}
                        place={turn.place}
                        follow={rememberAnswer}
                      />
                    )}
                  />
                )}
                {!turn.work && turn.uses.length > 0 && (
                  <div className="assistant-steps">
                    {turn.uses.map((text, i) => (
                      <span key={i}>
                        <Check size={13} />
                        {text}
                      </span>
                    ))}
                  </div>
                )}
                {turn.drafts.map((item, i) => (
                  <Proposal studio={studio} key={i} item={item} />
                ))}
                {turn.note && <p className="tailor-note">{turn.note}</p>}
                {turn.display && (
                  <div className="display-actions">
                    {turn.id === previousDisplay?.id && turn.display.change && (
                      <button
                        className="link"
                        type="button"
                        onClick={() => void send("撤销刚才的显示设置")}
                      >
                        撤销设置
                      </button>
                    )}
                    <button
                      className="link"
                      type="button"
                      onClick={() =>
                        studio.show({ type: "settings", tab: "writing" })
                      }
                    >
                      写作偏好
                    </button>
                  </div>
                )}
                {turn.feedback && (
                  <p className="follow-feedback">{turn.feedback}</p>
                )}
                {turn.follow && (
                  <button
                    className="follow-shortcut"
                    type="button"
                    onClick={() => openPanel(turn.follow)}
                  >
                    <ListChecks size={14} />
                    {turn.follow === "check" ? "查看停笔检查" : "查看创作跟进"}
                  </button>
                )}
                {turn.choose === "cast" && project && (
                  <Cast
                    studio={studio}
                    question={turn.question}
                    locked={!!designId}
                    pick={(c) =>
                      preview(
                        personOffer(c, turn.question),
                        "请「" + c.name + "」来陪写",
                        c.text.slice(0, 1800),
                      )
                    }
                  />
                )}
                {turn.choose === "shelf" && (
                  <button
                    className="link"
                    type="button"
                    onClick={() => tailor.open(true)}
                  >
                    我的搭档
                  </button>
                )}
                {turn.offer && (
                  <Fitting
                    offer={turn.offer}
                    locked={!!designId}
                    worn={same(live, turn.offer.p)}
                    saved={tailor.isSaved(turn.offer.p)}
                    wear={() => {
                      if (tailor.wear(turn.offer!.p)) input.current?.focus();
                    }}
                    save={
                      same(turn.offer.p, original)
                        ? undefined
                        : () => tailor.save(turn.offer!.p)
                    }
                    edit={() => edit(turn.offer!.p)}
                    undo={tailor.undo}
                    extra={
                      model.endpoint &&
                      (model.painter || turn.excerpt) && (
                        <Illustration
                          model={model}
                          excerpt={turn.excerpt}
                          p={turn.offer.p}
                          disabled={!!designId}
                          draw={(canvas) => void send(undefined, canvas)}
                        />
                      )
                    }
                  />
                )}
                {turn.answer && (
                  <Answer
                    studio={studio}
                    content={turn.answer}
                    follow={rememberAnswer}
                    place={turn.drafts.length ? undefined : turn.place}
                  />
                )}
                {turn.error && (
                  <div className="connection-error" role="alert">
                    {turn.error}{" "}
                    <button
                      className="link"
                      onClick={() => prompt(turn.question, "讨论写作")}
                    >
                      重新编辑
                    </button>
                  </div>
                )}
                {designId === turn.id && (
                  <span className="assistant-wait">
                    <LoaderCircle className="spin" size={14} />
                    正在想…
                  </span>
                )}
              </section>
            ))}
          </div>
          {!shelf && (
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
                  {adjusting ? (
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

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import {
  ArrowUp,
  ArrowUpRight,
  ArrowDown,
  GripHorizontal,
  Minus,
  Square,
  X,
} from "lucide-react";
import { receive, type Delivery } from "./transcript";
import { useComposerInput, useLogPosition } from "./useLogPosition";
import { control, observe, type ConversationView } from "./floating";
import { Avatar } from "./portrait/Avatar";
import { original, same } from "./portrait/profile";
import { Fitting } from "./portrait/Fitting";
import { TaskTray, WorkLog, RoutePicker } from "./agents/Work";
import { withQuote, quoteTooLong } from "./agents/history";
import { destination, type Target } from "./agents/routing";
import { untargetedMode, type Mode } from "./agents/plan";
import { newId } from "../../host/queue";
import "./float.css";
import "./follow/follow.css";
import { followIntent } from "./follow/intent";

// The native "open" command can finish before WebKit has left the 76 px
// icon frame. Measuring chat rows there wraps text at just a few characters,
// then the first resize overwrites both the bookmark and a reader's scroll.
// Allow for pixel rounding at fractional desktop scale factors.
function hasChatSpace() {
  return window.innerWidth > 80 && window.innerHeight > 80;
}
function watchFrame(notify: () => void) {
  window.addEventListener("resize", notify);
  return () => window.removeEventListener("resize", notify);
}

function FloatView() {
  const [requested, expand] = useState(false);
  const ready = useSyncExternalStore(watchFrame, hasChatSpace);
  const expanded = requested && ready;
  const [state, apply] = useState<ConversationView>();
  const [text, write] = useState("");
  const [editing, edit] = useState("");
  const [mode, setMode] = useState<Mode>("auto");
  const choose = useRef<(() => void) | null>(null);
  const [target, direct] = useState<Target>();
  const route = destination(text, state?.active ?? [], mode, target);
  const tracking =
    !editing && !target && mode === "auto" ? followIntent(text) : undefined;
  const guide = (job: Target) => {
    edit("");
    setMode("auto");
    direct(job);
    input.current?.focus();
  };
  const base = state?.turns.find((t) => t.id === editing)?.offer;
  const [error, fail] = useState("");
  const input = useComposerInput(expanded);
  const { log, latest, away, reveal } = useLogPosition(
    expanded,
    state?.turns,
    state?.conversation,
  );
  const start = useRef<{ x: number; y: number; dragging: boolean } | undefined>(
    undefined,
  );
  const inflight = useRef<
    { token: string; question: string; fill: boolean } | undefined
  >(undefined);
  const previous = useRef<ConversationView | undefined>(undefined);
  const failed = () => fail("主窗口没有响应，请回到砚舟。");
  useEffect(() => {
    if (!isTauri()) return;
    return observe<ConversationView & Delivery>(
      "egret-state",
      (view) => {
        const turns = receive(previous.current, view);
        if (turns === "stale") return;
        if (turns === "resync") {
          void control("ready").catch(failed);
          return;
        }
        if (previous.current?.session !== view.session) {
          const changed = previous.current?.conversation !== view.conversation;
          if (changed) write("");
          edit("");
          inflight.current = undefined;
          setMode(changed ? "auto" : untargetedMode);
          direct(undefined);
          fail("");
        }
        const accepted = inflight.current;
        if (accepted && accepted.token === view.received?.token) {
          if (view.received.ok) {
            if (accepted.fill)
              write((t) => (t.trim() === accepted.question ? "" : t));
            setMode("auto");
            direct(undefined);
            edit("");
            fail("");
          } else fail("消息没能提交。请核对任务或回到砚舟。");
          inflight.current = undefined;
        }
        previous.current = { ...view, turns };
        apply(previous.current);
      },
      failed,
      () => void control("ready").catch(failed),
    );
  }, []);
  useEffect(() => {
    if (expanded) input.current?.focus();
  }, [expanded, state?.conversation]);
  const change = (open: boolean, back = false, turn?: string) => {
    if (!isTauri()) return;
    const frame = {
      x: Math.round(window.screenX),
      y: Math.round(window.screenY),
      width: window.innerWidth,
      height: window.innerHeight,
    };
    void control(back ? "return" : open ? "open" : "fold", {
      frame,
      session: state?.session,
      turn,
    })
      .then(() => expand(open))
      .catch(failed);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing && expanded) change(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [expanded]);
  // A native move can consume pointerup. WebKitGTK may then deliver
  // mousedown without pointerdown on the very next click.
  const down = (event: PointerEvent | MouseEvent) => {
    if (event.button === 0 && (!("isPrimary" in event) || event.isPrimary))
      start.current = { x: event.screenX, y: event.screenY, dragging: false };
  };
  const move = (event: PointerEvent) => {
    const s = start.current;
    if (
      !s ||
      s.dragging ||
      !event.buttons ||
      Math.hypot(event.screenX - s.x, event.screenY - s.y) < 4
    )
      return;
    s.dragging = true;
    void control("drag").catch(failed);
  };
  const submit = (job?: string, chosen?: string) => {
    const question = (chosen ?? text).trim();
    if (
      !question ||
      !state ||
      state.disabled ||
      state.review ||
      inflight.current
    )
      return;
    const local =
      tracking &&
      !(
        tracking.type === "remember" &&
        tracking.alsoWork &&
        state.hasBook &&
        state.model
      );
    if (!job && !editing && !local && route.type === "choose") {
      choose.current?.();
      return;
    }
    fail("");
    const token = newId();
    if (editing && !base) {
      edit("");
      fail("这次试装已经结束，请重新选择造型。");
      return;
    }
    latest();
    inflight.current = { token, question, fill: !chosen };
    void control("ask", {
      text: question,
      token,
      mode: job ? "auto" : mode,
      job: job ?? target?.job,
      session: state.session,
      turn: job ? undefined : editing || undefined,
    }).catch(() => {
      if (inflight.current?.token !== token) return;
      inflight.current = undefined;
      failed();
    });
  };
  const live = state?.live ?? original;
  useEffect(() => {
    document.title = live.name + " · 砚舟";
  }, [live.name]);
  if (!expanded)
    return (
      <button
        className={"bird" + (state?.waiting ? " waiting" : "")}
        onPointerDown={down}
        onMouseDown={down}
        onPointerMove={move}
        title={
          state?.reviewAlert
            ? state.reviewLabel
            : live.name + " · 点一下聊聊，按住拖动"
        }
        aria-label={"展开桌面" + live.name}
        onClick={(e) => {
          if (!start.current?.dragging || !e.detail) change(true);
          start.current = undefined;
        }}
      >
        <Avatar p={live} scene={state?.scene} />
        {state?.reviewAlert && <i className="float-alert" />}
      </button>
    );
  const connected = !!state?.model;
  const locked = state?.disabled || state?.review;
  return (
    <main className="float-chat" data-theme={state?.theme}>
      <header>
        <div
          className="grip"
          onPointerDown={down}
          onMouseDown={down}
          onPointerMove={move}
        >
          <Avatar p={live} scene={state?.scene} />
          <div>
            <b>{live.name}</b>
            <small>{state?.book || "砚舟"}</small>
          </div>
          <GripHorizontal size={15} />
        </div>
        {away && (
          <button
            title="回到最新消息"
            aria-label="回到最新消息"
            onClick={latest}
          >
            <ArrowDown size={17} />
          </button>
        )}
        <button
          title="回到砚舟"
          aria-label="回到砚舟"
          onClick={() => change(false, true)}
        >
          <ArrowUpRight size={17} />
        </button>
        <button
          title="收起对话"
          aria-label="收起对话"
          onClick={() => change(false)}
        >
          <Minus size={17} />
        </button>
        <button
          title="结束桌面悬浮"
          aria-label="结束桌面悬浮"
          onClick={() => void control("close").catch(failed)}
        >
          <X size={16} />
        </button>
      </header>
      {state?.reviewLabel && (
        <button
          type="button"
          className="follow-status"
          onClick={() => change(false, true, "follow")}
        >
          {state.reviewLabel}
          <ArrowUpRight size={13} />
        </button>
      )}
      {state && !locked && (
        <TaskTray
          entries={state.turns}
          active={state.active}
          guide={guide}
          jump={reveal}
          stop={(job) =>
            void control("stop", {
              job: job === "*" ? undefined : job,
              session: state.session,
            }).catch(failed)
          }
        />
      )}
      <div className="float-log" ref={log} role="log" aria-live="polite">
        {state && !state.turns.length && (
          <div className="hello">
            <h3>想到什么了？</h3>
            <p>
              {connected
                ? "可以接着聊刚才那一段。需要参考原稿或采纳建议时，回到砚舟就能继续。"
                : "可以先说「变成一只小狐狸，叫你阿绯」。在砚舟连接模型后，也能一起聊写作。"}
            </p>
          </div>
        )}
        {state?.turns.map((t) => (
          <section key={t.id} data-turn={t.id}>
            <p className="question">{t.question}</p>
            {t.work && (
              <WorkLog
                work={t.work}
                quote={
                  locked
                    ? undefined
                    : {
                        question: t.question,
                        answer: t.answer,
                        put: (source, label) => {
                          const value = withQuote(text, source, label);
                          if (!value) return fail(quoteTooLong);
                          fail("");
                          direct(undefined);
                          edit("");
                          setMode("talk");
                          write(value);
                          input.current?.focus({ preventScroll: true });
                        },
                      }
                }
                guide={(job) =>
                  locked ? change(false, true, t.id) : guide(job)
                }
                stop={(job) =>
                  void control("stop", { job, session: state.session }).catch(
                    failed,
                  )
                }
                retry={
                  locked
                    ? undefined
                    : (job) =>
                        void control("retry", {
                          job,
                          session: state.session,
                        }).catch(failed)
                }
                answer={locked ? undefined : submit}
              />
            )}
            {!t.work && t.uses.map((s, i) => <small key={i}>{s}</small>)}
            {t.answer && <p className="answer">{t.answer}</p>}
            {t.note && <p className="answer">{t.note}</p>}
            {t.offer && (
              <Fitting
                offer={t.offer}
                worn={same(t.offer.p, live)}
                locked={state.disabled || state.designing}
                wear={() =>
                  void control("wear", {
                    turn: t.id,
                    session: state.session,
                  }).catch(failed)
                }
                edit={
                  state.review
                    ? undefined
                    : () => {
                        direct(undefined);
                        setMode("auto");
                        edit(t.id);
                        input.current?.focus();
                      }
                }
              />
            )}
            {t.choose && (
              <button
                type="button"
                className="return"
                onClick={() => change(false, true, t.id)}
              >
                {t.choose === "cast" ? "回砚舟选人物" : "回砚舟看收藏"}
                <ArrowUpRight size={14} />
              </button>
            )}
            {t.feedback && <small>{t.feedback}</small>}
            {t.follow && (
              <button
                className="return"
                type="button"
                onClick={() => change(false, true, t.id)}
              >
                查看创作跟进 <ArrowUpRight size={13} />
              </button>
            )}
            {t.error && <p className="warning">{t.error}</p>}
            {!!t.drafts && (
              <button
                className="return"
                onClick={() => change(false, true, t.id)}
              >
                回稿纸查看建议 <ArrowUpRight size={14} />
              </button>
            )}
          </section>
        ))}
        {state?.designing && <small>{live.name}正在想…</small>}
        {error && <p className="warning">{error}</p>}
      </div>
      <footer>
        {state && !locked ? (
          <>
            {base ? (
              <button
                className="scope editing-profile"
                type="button"
                title="取消修改搭档"
                onClick={() => {
                  edit("");
                  input.current?.focus();
                }}
              >
                调整{base.p.name} · {connected ? "只发描述和造型" : "本机试装"}
                <X size={12} />
              </button>
            ) : (
              <div className="float-options">
                {tracking &&
                !(
                  tracking.type === "remember" &&
                  tracking.alsoWork &&
                  state.hasBook &&
                  connected
                ) ? (
                  <button
                    className="link"
                    type="button"
                    onClick={() => setMode("talk")}
                  >
                    {!state.hasBook
                      ? "请先打开作品"
                      : tracking.type === "remember"
                        ? "记入本书 · 本机"
                        : "创作跟进"}{" "}
                    ×
                  </button>
                ) : (
                  connected && (
                    <RoutePicker
                      question={text}
                      request={choose}
                      compact
                      route={route}
                      mode={mode}
                      target={target}
                      active={state.active}
                      change={(mode) => {
                        setMode(mode);
                        direct(undefined);
                        input.current?.focus();
                      }}
                      guide={guide}
                    />
                  )
                )}
                <button
                  className="scope"
                  title="回到稿纸调整授权"
                  onClick={() => change(false, true)}
                >
                  {connected
                    ? state.scope + " · " + state.model
                    : "本机试装 · 回砚舟连接模型"}{" "}
                  <ArrowUpRight size={12} />
                </button>
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <textarea
                ref={input}
                aria-label="桌面提问"
                rows={2}
                maxLength={8000}
                placeholder={
                  base
                    ? "想怎么改" + base.p.name + "？"
                    : "和" + live.name + "说说…"
                }
                value={text}
                onChange={(e) => write(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing &&
                    e.nativeEvent.keyCode !== 229
                  ) {
                    e.preventDefault();
                    submit();
                  }
                }}
              />
              {state?.waiting && (
                <button
                  className="ask-stop"
                  type="button"
                  aria-label={
                    state.active.length > 1 && !state.designing
                      ? "停止全部任务"
                      : "停止回复"
                  }
                  onClick={(e) => {
                    e.preventDefault();
                    void control("stop", { session: state.session }).catch(
                      failed,
                    );
                  }}
                >
                  <Square size={14} />
                </button>
              )}
              <button
                className="send"
                type="submit"
                disabled={!text.trim()}
                aria-label="发送问题"
              >
                <ArrowUp size={17} />
              </button>
            </form>
          </>
        ) : (
          <button className="return" onClick={() => change(false, true)}>
            {!connected
              ? "去砚舟连接模型"
              : state?.review
                ? "回稿纸核对节选"
                : "回到砚舟继续"}{" "}
            <ArrowUpRight size={15} />
          </button>
        )}
      </footer>
    </main>
  );
}
createRoot(document.getElementById("egret")!).render(<FloatView />);

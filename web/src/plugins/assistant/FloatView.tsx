import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import {
  ArrowUp,
  ArrowUpRight,
  GripHorizontal,
  Minus,
  Square,
  X,
} from "lucide-react";
import { control, observe, type ConversationView } from "./floating";
import { Avatar } from "./portrait/Avatar";
import { original, same } from "./portrait/profile";
import { Fitting } from "./portrait/Fitting";
import "./float.css";

function FloatView() {
  const [expanded, expand] = useState(false);
  const [state, apply] = useState<ConversationView>();
  const [text, write] = useState("");
  const [editing, edit] = useState("");
  const base = state?.turns.find((t) => t.id === editing)?.offer;
  const latest = state?.turns.at(-1);
  const [error, fail] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number; dragging: boolean } | undefined>(
    undefined,
  );
  const inflight = useRef("");
  const session = useRef("");
  const failed = () => fail("主窗口没有响应，请回到砚舟。");
  useEffect(() => {
    if (!isTauri()) return;
    return observe<ConversationView>(
      "egret-state",
      (view) => {
        if (session.current !== view.session) {
          write("");
          edit("");
          inflight.current = "";
          session.current = view.session;
        }
        const accepted = inflight.current;
        if (accepted && accepted === view.turns.at(-1)?.question) {
          write((t) => (t.trim() === accepted ? "" : t));
          edit("");
          inflight.current = "";
        }
        fail("");
        apply(view);
      },
      failed,
      () => void control("ready").catch(failed),
    );
  }, []);
  useEffect(() => {
    if (!expanded) return;
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [
    expanded,
    latest?.id,
    latest?.answer,
    latest?.note,
    latest?.error,
    latest?.uses.length,
    !!latest?.offer,
    state?.waiting,
  ]);
  useEffect(() => {
    if (expanded) input.current?.focus();
  }, [expanded, state?.session]);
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
  const submit = () => {
    if (
      !text.trim() ||
      !state ||
      state.disabled ||
      state.review ||
      state.waiting
    )
      return;
    inflight.current = text.trim();
    const question = inflight.current;
    if (editing && !base) {
      edit("");
      fail("这一版已经滑出小窗，请回到砚舟继续改。");
      return;
    }
    void control("ask", {
      text: question,
      session: state.session,
      turn: editing || undefined,
    }).catch(failed);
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
        title={live.name + " · 点一下聊聊，按住拖动"}
        aria-label={"展开桌面" + live.name}
        onClick={(e) => {
          if (!start.current?.dragging || !e.detail) change(true);
          start.current = undefined;
        }}
      >
        <Avatar p={live} scene={state?.scene} />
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
      <div className="float-log" ref={scroll} role="log" aria-live="polite">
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
          <section key={t.id}>
            <p className="question">{t.question}</p>
            {t.uses.map((s, i) => (
              <small key={i}>{s}</small>
            ))}
            {t.answer && <p className="answer">{t.answer}</p>}
            {t.note && <p className="answer">{t.note}</p>}
            {t.offer && (
              <Fitting
                offer={t.offer}
                worn={same(t.offer.p, live)}
                locked={state.disabled || state.waiting}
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
        {state?.waiting && <small>{live.name}正在想…</small>}
        {error && <p className="warning">{error}</p>}
      </div>
      <footer>
        {state && (!locked || state.waiting) ? (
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
              {state?.waiting ? (
                <button
                  className="send"
                  type="button"
                  aria-label="停止回复"
                  onClick={(e) => {
                    e.preventDefault();
                    void control("stop", { session: state.session }).catch(
                      failed,
                    );
                  }}
                >
                  <Square size={14} />
                </button>
              ) : (
                <button
                  className="send"
                  type="submit"
                  disabled={!text.trim()}
                  aria-label="发送问题"
                >
                  <ArrowUp size={17} />
                </button>
              )}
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

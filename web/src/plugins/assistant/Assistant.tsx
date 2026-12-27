import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUp,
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
import { native, explain } from "../../host/bridge";
import { newId } from "../../host/queue";
import { IconButton } from "../../shared/ui";
import { connection, useModel, type Message, type Model } from "./connection";
import {
  categories,
  cursor,
  privateAccess,
  runTurn,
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
import { Answer, Draft } from "./Draft";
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
};
// Keep a run of costume experiments from evicting an edited writing
// proposal. Only the latest writing exchanges go to the text model.
function appendTurn(list: Turn[], row: Turn) {
  const sameKind = list.filter((t) => t.designing === row.designing);
  return [
    ...(sameKind.length >= 20 ? list.filter((t) => t !== sameKind[0]) : list),
    row,
  ];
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
  const [waiting, wait] = useState(false);
  const [scope, allow] = useState<Scope>(privateAccess);
  const history = useRef<Message[]>([]);
  const input = useRef<HTMLTextAreaElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const pending = useRef<AbortController | undefined>(undefined);
  const visible = !!assistantOpen && !modal;
  const latest = turns.at(-1);
  const tailor = useTailor(studio, model, latest);
  const { live, manual, shelf } = tailor;
  const scene = useScene(
    waiting,
    latest?.answer || latest?.note ? latest.id : undefined,
    live,
    visible,
    project ? studio.buffer : undefined,
  );
  const cue = tailor.route(text);
  const designing = cue || (manual && manual !== "writing");
  const local = designing && cue?.type !== "design" && !!cue;
  const edit = (p: Profile, suggestion?: string) => {
    tailor.open(false);
    tailor.setMode(p);
    if (suggestion) write(suggestion);
    input.current?.focus();
  };
  const preview = (offer: Offer, question: string, excerpt?: string) => {
    tailor.open(false);
    tailor.setMode(undefined);
    reveal("");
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
      pending.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (!visible || !assistantRequest || !model.endpoint || waiting) return;
    tailor.open(false);
    tailor.setMode("writing");
    aim(assistantRequest.label);
    write((value) =>
      value.includes(assistantRequest.prompt)
        ? value
        : value
          ? value + "\n" + assistantRequest.prompt
          : assistantRequest.prompt,
    );
    allow(
      assistantRequest.selection
        ? { ...privateAccess, context: "selection" }
        : privateAccess,
    );
    history.current = [];
    studio.update({ assistantRequest: undefined });
  }, [visible, assistantRequest, model.endpoint, studio, waiting]);
  // A delayed focus can steal the first keystroke after the writer
  // immediately clicks back into the manuscript.
  useLayoutEffect(() => {
    if (visible && !shelf) input.current?.focus({ preventScroll: true });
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
    if (target)
      (
        target.querySelector(".ai-draft,.draft-result,.try-on") ?? target
      ).scrollIntoView({ block: "nearest" });
    else log.scrollTop = log.scrollHeight;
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
    pending.current?.abort();
    pending.current = undefined;
    history.current = [];
    wait(false);
    show([]);
    tailor.reset();
    write("");
    allow({ ...privateAccess });
    reveal("");
    aim("讨论写作");
    input.current?.focus();
  };
  const send = async (
    desktopText?: string,
    attachment?: Canvas | Reference,
    editing?: Profile,
  ) => {
    const question = attachment
      ? "excerpt" in attachment
        ? "根据我选的人物片段再设计一版"
        : "按确认的描述画一张搭档插画"
      : (desktopText ?? text).trim();
    if (!question || busy || waiting || pending.current) return;
    const request = attachment
      ? undefined
      : tailor.route(question, desktopText !== undefined, editing);
    if (!model.endpoint && !request) {
      if (!desktopText && manual === "writing") {
        setup();
        return;
      }
      if (!desktopText) write("");
      const row: Turn = {
        designing: false,
        id: newId(),
        question,
        note: "在砚舟里连接模型后就能讨论写作。现在可以直接说「变成一只戴眼镜的黑猫」。",
        uses: [],
        drafts: [],
      };
      show((list) => appendTurn(list, row));
      return;
    }
    if (project) studio.buffer.finishComposition();
    const place = request || attachment ? undefined : cursor(studio);
    const context = place ? selectionText(place, scope) : "";
    if (!request && !attachment && scope.context !== "none" && !context) {
      studio.toast("没有可分享的节选。请重新选文，或选择不附文稿。", true);
      return;
    }
    const id = newId();
    const controller = new AbortController();
    pending.current = controller;
    reveal("");
    wait(true);
    if (!desktopText && !attachment) {
      tailor.setMode(undefined);
      write("");
      aim("讨论写作");
    }
    const row: Turn = {
      id,
      question,
      uses: [],
      drafts: [],
      place,
      designing: !!(attachment || request),
    };
    show((list) => appendTurn(list, row));
    const update = (fn: (turn: Turn) => Partial<Turn>) => {
      if (pending.current === controller)
        show((list) => list.map((t) => (t.id === id ? { ...t, ...fn(t) } : t)));
    };
    // A follow-up like “把第二幕改得再慢一点” needs the model's own
    // proposed draft. Keep the original text, never local unsent edits.
    const proposals: string[] = [];
    try {
      if (attachment && "excerpt" in attachment) {
        const result = await design(
          attachment.base,
          question,
          model,
          controller.signal,
          attachment.excerpt,
        );
        controller.signal.throwIfAborted();
        update(() => result);
        return;
      }
      if (attachment) {
        const offer = await paint(model, attachment, controller.signal);
        update(() => ({ offer }));
        return;
      }
      if (request) {
        const result = await tailor.respond(
          request,
          question,
          controller.signal,
        );
        controller.signal.throwIfAborted();
        update(() => result);
        return;
      }
      const answer = await runTurn({
        profile: live,
        studio,
        model,
        question,
        signal: controller.signal,
        place,
        context,
        access: scope,
        intent: desktopText ? "桌面讨论" : intent,
        history: history.current,
        onUse: (label) => update((t) => ({ uses: [...t.uses, label] })),
        onDraft: (item) => {
          proposals.push(
            "此前提出的" +
              categories[item.category] +
              "草稿「" +
              item.title +
              "」\n" +
              item.content,
          );
          update((t) => ({ drafts: [...t.drafts, item] }));
        },
      });
      if (controller.signal.aborted) return;
      history.current = [
        ...history.current.slice(-6),
        { role: "user", content: question },
        {
          role: "assistant",
          content: [answer, ...proposals].join("\n\n").slice(0, 18000),
        },
      ];
      update(() => ({ answer }));
    } catch (e) {
      update(() => ({
        error: controller.signal.aborted ? "已停止。" : explain(e),
      }));
    } finally {
      if (pending.current === controller) {
        pending.current = undefined;
        wait(false);
      }
    }
  };
  useDesktop(studio, {
    live,
    scene,
    adopt: (id) => {
      const offer = turns.slice(-5).find((t) => t.id === id)?.offer;
      if (offer) tailor.wear(offer.p);
    },
    model: model.endpoint ? model.model : "",
    waiting,
    scope,
    turns,
    send: (text, base) => send(text, undefined, base),
    reveal: (id) => {
      tailor.open(false);
      reveal(id);
    },
    stop: () => pending.current?.abort(),
  });
  const prompt = (message: string, label: string) => {
    tailor.setMode(undefined);
    write(message);
    aim(label);
    input.current?.focus();
  };
  return (
    <>
      <Perch studio={studio} busy={waiting} p={live} scene={scene} />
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
              disabled={waiting}
              onClick={() => tailor.open(!shelf)}
            >
              <Avatar p={live} scene={scene} />
              <span className="assistant-title">
                <b>{live.name}</b>
                <small title={model.model || "未连接模型"}>
                  {model.model || "写作助手"}
                </small>
              </span>
              <ChevronDown size={13} />
            </button>
            <span className="spacer" />
            {native && (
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
            hidden={shelf}
            ref={body}
            className="conversation"
            role="log"
            aria-live="polite"
          >
            {!model.endpoint && !turns.length ? (
              <div className="connection-prompt">
                <h3>陪你想想下一句。</h3>
                <p>
                  连上自己的模型，可以聊情节、查设定，也能一起起草大纲和人物。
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
                    ? "可以聊一句对白，也可以一起理顺一章。先在下方选好要分享的范围。"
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
            {turns.map((turn, i) => (
              <section
                key={turn.id}
                data-turn={turn.id}
                className="conversation-turn"
              >
                <p className="author-question">{turn.question}</p>
                {turn.uses.length > 0 && (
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
                  <Draft studio={studio} key={i} item={item} />
                ))}
                {turn.note && <p className="tailor-note">{turn.note}</p>}
                {turn.choose === "cast" && project && (
                  <Cast
                    studio={studio}
                    question={turn.question}
                    locked={waiting}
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
                    locked={waiting}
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
                          disabled={waiting}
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
                {waiting && i === turns.length - 1 && (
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
                project &&
                visible && (
                  <Access
                    studio={studio}
                    scope={scope}
                    locked={waiting}
                    tools={model.tools}
                    onChange={(next) => {
                      history.current = [];
                      allow(next);
                    }}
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
                    manual && manual !== "writing"
                      ? "想怎么改" + manual.name + "？外观、动作、口吻都可以…"
                      : !model.endpoint
                        ? "和我说说你想要的搭档…"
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
                  {model.endpoint ? (
                    <small title={model.endpoint}>
                      {local ? "本机" : new URL(model.endpoint).host}
                    </small>
                  ) : turns.length ? (
                    <button type="button" className="link" onClick={setup}>
                      连接写作模型
                    </button>
                  ) : (
                    <small>本机试装 · 未连接模型</small>
                  )}
                  <span className="spacer" />
                  {waiting ? (
                    <button
                      type="button"
                      aria-label="停止回复"
                      className="ask-send"
                      onClick={(e) => {
                        e.preventDefault();
                        pending.current?.abort();
                      }}
                    >
                      <Square size={14} />
                    </button>
                  ) : (
                    <button
                      className="ask-send"
                      aria-label="发送问题"
                      disabled={!text.trim()}
                      type="submit"
                    >
                      <ArrowUp size={18} />
                    </button>
                  )}
                </div>
              </form>
            </>
          )}
        </aside>
      )}
    </>
  );
}

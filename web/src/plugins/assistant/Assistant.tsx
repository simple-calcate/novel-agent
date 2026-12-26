import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUp,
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
import { Egret } from "./Egret";
import { floatPet, useDesktop } from "./Desktop";
import { Answer, Draft } from "./Draft";
import { Access } from "./Access";
import "./assistant.css";

type Turn = {
  id: string;
  question: string;
  answer?: string;
  error?: string;
  uses: string[];
  drafts: Suggestion[];
  place?: Place;
};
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
  const visible = assistantOpen && !modal;
  const setup = () => studio.show({ type: "settings", tab: "assistant" });
  useEffect(
    () => () => {
      pending.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (!visible || !assistantRequest || !model.endpoint || waiting) return;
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
    if (visible) input.current?.focus({ preventScroll: true });
  }, [visible, assistantRequest]);
  useEffect(() => {
    if (!visible) {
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
        target.querySelector(".ai-draft,.draft-result") ?? target
      ).scrollIntoView({ block: "nearest" });
    else log.scrollTop = log.scrollHeight;
  }, [turns, visible, targetTurn]);
  const reset = () => {
    pending.current?.abort();
    pending.current = undefined;
    history.current = [];
    wait(false);
    show([]);
    write("");
    allow({ ...privateAccess });
    reveal("");
    aim("讨论写作");
    input.current?.focus();
  };
  const send = async (desktopText?: string) => {
    const question = (desktopText ?? text).trim();
    if (!question || busy || waiting || pending.current) return;
    if (!model.endpoint) {
      setup();
      return;
    }
    if (project) studio.buffer.finishComposition();
    const place = cursor(studio);
    const context = place ? selectionText(place, scope) : "";
    if (scope.context !== "none" && !context) {
      studio.toast("没有可分享的节选。请重新选文，或选择不附文稿。", true);
      return;
    }
    const id = newId();
    const controller = new AbortController();
    pending.current = controller;
    reveal("");
    wait(true);
    if (!desktopText) {
      write("");
      aim("讨论写作");
    }
    const row: Turn = { id, question, uses: [], drafts: [], place };
    show((list) => [...list.slice(-19), row]);
    const update = (fn: (turn: Turn) => Partial<Turn>) => {
      if (pending.current === controller)
        show((list) => list.map((t) => (t.id === id ? { ...t, ...fn(t) } : t)));
    };
    // A follow-up like “把第二幕改得再慢一点” needs the model's own
    // proposed draft. Keep the original text, never local unsent edits.
    const proposals: string[] = [];
    try {
      const answer = await runTurn({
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
    model: model.endpoint ? model.model : "",
    waiting,
    scope,
    turns,
    send,
    reveal,
    stop: () => pending.current?.abort(),
  });
  const prompt = (message: string, label: string) => {
    write(message);
    aim(label);
    input.current?.focus();
  };
  return (
    <>
      <Perch studio={studio} busy={waiting} />
      {/* Keep edited suggestions and acceptance state while the writer is
          thinking, typing, or using the floating window. */}
      {(assistantOpen || turns.length > 0) && (
        <aside
          className="assistant-window"
          aria-label="小鹭对话"
          hidden={!visible}
          inert={busy}
        >
          <header>
            <Egret />
            <div className="assistant-title">
              <b>小鹭</b>
              <small title={model.model || "未连接模型"}>
                {model.model || "写作助手"}
              </small>
            </div>
            <span className="spacer" />
            {native && (
              <IconButton
                icon={floating ? PinOff : Pin}
                label={floating ? "收回桌面小鹭" : "悬浮到桌面"}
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
              label="收起小鹭"
              onClick={() => studio.assistant(false)}
            />
          </header>
          <div
            ref={body}
            className="conversation"
            role="log"
            aria-live="polite"
          >
            {!model.endpoint ? (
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
                <small>未连接时，文稿留在本机。</small>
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
          {model.endpoint && (
            <>
              {project && visible && (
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
                  aria-label="问小鹭"
                  placeholder="和小鹭说说…"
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
                  <small title={model.endpoint}>
                    {new URL(model.endpoint).host}
                  </small>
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

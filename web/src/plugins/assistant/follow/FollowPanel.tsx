import { useState, useEffect, useRef, type ReactNode } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Clock3,
  CornerUpLeft,
  FileSearch,
  LoaderCircle,
  Pencil,
  Plus,
  Puzzle,
  Trash2,
  X,
} from "lucide-react";
import { explain } from "../../../host/bridge";
import type {
  FollowItem,
  FollowKind,
  FollowStatus,
} from "../../../host/protocol";
import { type Model } from "../connection";
import { labels, timing, when, type Timing } from "./intent";
import type { Ledger } from "./ledger";
import type { PauseReview } from "./pause";
import { issues, type Finding } from "./review";
import "./follow.css";

type Change = (
  item: FollowItem,
  data: "remove" | Partial<Pick<FollowItem, "text" | "kind" | "status">>,
) => Promise<boolean>;
function Item({
  item,
  change,
  discuss,
  chapter,
  period,
}: {
  item: FollowItem;
  change: Change;
  discuss?: (text: string) => void;
  chapter?: string;
  period: Timing;
}) {
  const [open, set] = useState<"edit" | "remove">();
  const [text, write] = useState(item.text);
  const [kind, select] = useState(item.kind);
  const closed = item.status === "done" || item.status === "later";
  const suggested = item.status === "suggested";
  return (
    <li className="follow-item" data-source={item.source}>
      <div className="follow-line">
        <span>{suggested ? "新线索" : labels[item.kind]}</span>
        <small>
          {period === "unspecified" || closed ? chapter : when[period]}
        </small>
        <button
          type="button"
          aria-label={"编辑跟进 " + item.text}
          title="编辑"
          onClick={() => {
            write(item.text);
            select(item.kind);
            set("edit");
          }}
        >
          <Pencil size={12} />
        </button>
        <button
          type="button"
          aria-label={"移除跟进 " + item.text}
          title="移除"
          onClick={() => set("remove")}
        >
          <Trash2 size={13} />
        </button>
      </div>
      {open === "edit" ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void change(item, { text, kind }).then((ok) => {
              if (ok) set(undefined);
            });
          }}
        >
          <textarea
            className="field"
            aria-label="跟进内容"
            rows={2}
            maxLength={500}
            value={text}
            onChange={(e) => write(e.target.value)}
          />
          <div className="follow-buttons">
            <select
              aria-label="事项类型"
              value={kind}
              onChange={(e) => select(e.target.value as FollowKind)}
            >
              {Object.entries(labels).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => set(undefined)}>
              取消
            </button>
            <button type="submit" disabled={!text.trim()}>
              保存修改
            </button>
          </div>
        </form>
      ) : (
        <>
          <p>{item.text}</p>
          <div className="follow-buttons">
            {open === "remove" ? (
              <>
                <button type="button" onClick={() => set(undefined)}>
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void change(item, "remove")}
                >
                  确认移除
                </button>
              </>
            ) : closed ? (
              <button
                type="button"
                onClick={() => void change(item, { status: "open" })}
              >
                <CornerUpLeft size={12} />
                重新跟进
              </button>
            ) : (
              <>
                {discuss && (
                  <button
                    type="button"
                    title="把这条事项带进输入框，检查后再发送"
                    onClick={() =>
                      discuss(
                        "想讨论一下「" +
                          item.text +
                          "」。这件事怎么自然地写进故事？",
                      )
                    }
                  >
                    聊聊这条
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void change(item, { status: "later" })}
                >
                  <Clock3 size={12} />
                  暂缓
                </button>
                {suggested ? (
                  <button
                    type="button"
                    onClick={() => void change(item, { status: "open" })}
                  >
                    <Plus size={13} />
                    继续跟进
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void change(item, { status: "done" })}
                  >
                    <Check size={13} />
                    标为已落实
                  </button>
                )}
              </>
            )}
          </div>
        </>
      )}
    </li>
  );
}

function Advice({
  f,
  children,
  review,
  discuss,
}: {
  f: Finding;
  children: ReactNode;
  review: PauseReview;
  discuss: (text: string) => void;
}) {
  return (
    <article className="review-advice">
      <div className="follow-line">
        <span>{issues[f.type]}</span>
        <button
          type="button"
          aria-label={"略过建议 " + f.title}
          title="本章自动检查不再提醒同一处，手动检查时仍可查看"
          onClick={() => review.skip(f)}
        >
          <X size={14} />
        </button>
      </div>
      <strong>{f.item?.text ?? f.title}</strong>
      {f.quote && (
        <button
          type="button"
          className="source-quote"
          title="在正文中定位"
          onClick={() => review.jump(f)}
        >
          <FileSearch size={14} />
          <span>
            第 {f.line} 行 · {f.quote}
          </span>
        </button>
      )}
      {f.basis && (
        <small>
          {f.source} · {f.basis}
        </small>
      )}
      <p>{f.advice}</p>
      <div className="follow-buttons">
        <button
          type="button"
          onClick={() =>
            discuss(
              "想讨论一下「" +
                (f.item?.text ?? f.title) +
                "」。" +
                f.advice +
                " 还有什么写法？",
            )
          }
        >
          聊聊这条
        </button>
        {children}
      </div>
    </article>
  );
}

type Props = {
  ledger: Ledger;
  review: PauseReview;
  model: Model;
  names: Map<string, string>;
  back: () => void;
  topics?: () => void;
  plugins?: () => void;
  setup: () => void;
  discuss: (q: string) => void;
  add: () => void;
  checking: boolean;
  chapter: string;
};
export function FollowPanel({
  ledger,
  review,
  model,
  names,
  back,
  topics,
  plugins,
  setup,
  discuss,
  add,
  checking,
  chapter,
}: Props) {
  const { items, error, ready } = ledger.get();
  const {
    result,
    running,
    auto,
    materials,
    topic,
    earlier,
    seconds,
    waiting,
    error: problem,
  } = review.get();
  const [tab, choose] = useState<"open" | "done" | "later">("open");
  const [fault, fail] = useState("");
  const [showSettings, options] = useState(checking && !result);
  const [reporting, showReport] = useState(!!result && checking);
  const lastReport = useRef(result?.at);
  useEffect(() => {
    if (result?.at && lastReport.current !== result.at) {
      options(false);
      showReport(true);
    }
    lastReport.current = result?.at;
  }, [result?.at]);
  useEffect(() => {
    void ledger.fetch(true).catch(() => {});
  }, [ledger]);
  const unsaved =
    result?.findings.filter((f) => f.type === "thread" && !f.item).length ?? 0;
  const ids = [...names.keys()];
  const due = (i: FollowItem) => timing(i, ids, chapter);
  const by = (key: FollowStatus) =>
    items.filter(
      (i) => i.status === key || (key === "open" && i.status === "suggested"),
    );
  const list = by(tab).sort(
    (a, b) => Number(due(b) === "now") - Number(due(a) === "now"),
  );
  const change: Change = async (item, data) => {
    fail("");
    try {
      await ledger.amend(item.id, data);
      for (const f of result?.findings ?? [])
        if (f.item?.id === item.id) review.dismiss(f);
      return true;
    } catch (e) {
      fail(explain(e));
      return false;
    }
  };
  return (
    <section className="follow-panel" aria-label="本书创作跟进">
      <div className="follow-title">
        <button type="button" onClick={back}>
          <ArrowLeft size={15} />
          回到对话
        </button>
        {topics && (
          <button type="button" onClick={topics}>
            本书话题
          </button>
        )}
        {result ? (
          <button type="button" onClick={() => showReport(!reporting)}>
            {reporting
              ? "查看跟进清单"
              : "停笔建议 · " + result.findings.length}
          </button>
        ) : (
          <button type="button" onClick={add}>
            <Plus size={14} />
            记一件事
          </button>
        )}
      </div>
      {plugins && (
        <button className="plugin-door" type="button" onClick={plugins}>
          <Puzzle size={16} />
          <strong>本书插件</strong>
          <small>编写与管理</small>
        </button>
      )}
      {model.endpoint ? (
        <div className="review-controls">
          <button
            className="review-head"
            type="button"
            aria-expanded={showSettings}
            onClick={() => options(!showSettings)}
          >
            {running ? (
              <LoaderCircle className="spin" size={15} />
            ) : (
              <FileSearch size={16} />
            )}
            <strong>停笔检查</strong>
            <small>
              {running
                ? "正在核对"
                : auto
                  ? waiting
                    ? "等这一段写完"
                    : "已开启"
                  : "按需检查"}
            </small>
            <ChevronDown size={14} />
          </button>
          {showSettings && (
            <div className="review-settings">
              <p>
                交给 {model.worker || model.model} ·{" "}
                {new URL(model.endpoint).host}。每次发送本章改动附近最多 1
                万字、上章末尾最多 1200 字、最多 24
                条待跟进事项。窗口较小时会缩短取样。默认不带随文思路或聊天记录。
              </p>
              {review.currentTopic && (
                <label>
                  <input
                    type="checkbox"
                    checked={topic === review.currentTopic.id}
                    onChange={(e) =>
                      review.configure({
                        topic: e.target.checked
                          ? (review.currentTopic?.id ?? "")
                          : "",
                      })
                    }
                  />
                  一并参考「{review.currentTopic.title}」里作者写下的约定（最多
                  6 条）
                </label>
              )}
              <label>
                <input
                  type="checkbox"
                  checked={materials}
                  onChange={(e) =>
                    review.configure({ materials: e.target.checked })
                  }
                />
                一并参考本书人物、设定、大纲和时间线（最多 10 条）
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={earlier}
                  onChange={(e) =>
                    review.configure({ earlier: e.target.checked })
                  }
                />
                查找更早章节的同名人物或地点
              </label>
              {earlier && (
                <small>
                  按本次事项和已勾选素材中的名字查找，最多补充 6 段前文，每段
                  240 字。
                </small>
              )}
              <small>
                每次检查请求一次模型，可能计费。新发现的未完事件会在本书保存简短标题，等你确认。不会自动改稿。
              </small>
              <label>
                <input
                  type="checkbox"
                  checked={auto}
                  onChange={(e) => review.configure({ auto: e.target.checked })}
                />
                本次对话停笔后自动检查
              </label>
              {auto && (
                <div className="review-timing">
                  <select
                    aria-label="停笔时长"
                    value={seconds}
                    onChange={(e) =>
                      review.configure({ seconds: Number(e.target.value) })
                    }
                  >
                    <option value={30}>停笔 30 秒</option>
                    <option value={60}>停笔 1 分钟</option>
                    <option value={120}>停笔 2 分钟</option>
                    <option value={300}>停笔 5 分钟</option>
                  </select>
                  <small>保存后检查，至少间隔 3 分钟。</small>
                </div>
              )}
              {!running && (
                <button
                  type="button"
                  className="check-now"
                  onClick={() => void review.run()}
                >
                  发送并检查一次
                </button>
              )}
            </div>
          )}
          {running && (
            <button
              type="button"
              className="check-now"
              onClick={() => review.cancel()}
            >
              停止检查
            </button>
          )}
          {problem && (
            <p className="review-error" role="alert">
              {problem}
            </p>
          )}
        </div>
      ) : (
        <button className="review-offline" type="button" onClick={setup}>
          <FileSearch size={15} />
          连接模型后可开启停笔检查
        </button>
      )}
      {result && reporting && (
        <div className="review-report">
          <small>
            {result.name} · {result.omitted ? "节选" : "本章"} · 核对了{" "}
            {result.count} 项
            {result.remaining
              ? "，另 " + result.remaining + " 项将轮流检查"
              : ""}
          </small>
          {unsaved > 0 && (
            <p className="review-error">
              跟进清单已满，{unsaved}{" "}
              条新线索暂时只在这份建议里。可先移除不用的事项再加入跟进。
            </p>
          )}
          {!result.findings.length && <p>本次没有待处理的建议。</p>}
          {result.discarded > 0 && (
            <small>已略过 {result.discarded} 条重复或无法核实的回复。</small>
          )}
          {result.findings.map((f, i) => (
            <Advice key={i} f={f} discuss={discuss} review={review}>
              {f.type === "seen" && f.item ? (
                <button
                  type="button"
                  onClick={() => void change(f.item!, { status: "done" })}
                >
                  <Check size={13} />
                  确认已落实
                </button>
              ) : f.type === "thread" && f.item ? (
                <button
                  type="button"
                  onClick={() => void change(f.item!, { status: "open" })}
                >
                  确认跟进
                </button>
              ) : (
                !f.item && (
                  <button
                    type="button"
                    onClick={() =>
                      void ledger
                        .add([
                          {
                            text: f.title,
                            kind: f.type === "thread" ? "thread" : undefined,
                          },
                        ])
                        .then(() => review.dismiss(f))
                        .catch((e) => fail(explain(e)))
                    }
                  >
                    加入跟进
                  </button>
                )
              )}
            </Advice>
          ))}
        </div>
      )}
      <div className="follow-filter">
        {(["open", "later", "done"] as const).map((key) => (
          <button
            type="button"
            aria-pressed={tab === key}
            key={key}
            onClick={() => choose(key)}
          >
            {{ open: "待跟进", later: "暂缓", done: "已落实" }[key]}{" "}
            {by(key).length}
          </button>
        ))}
      </div>
      {(fault || error) && (
        <p className="review-error" role="alert">
          {fault || error}
          {!ready && error && (
            <button
              type="button"
              onClick={() => void ledger.fetch().catch(() => {})}
            >
              重试
            </button>
          )}
        </p>
      )}
      {list.length ? (
        <ul>
          {list.map((item) => (
            <Item
              key={item.id}
              item={item}
              change={change}
              discuss={model.endpoint ? discuss : undefined}
              period={due(item)}
              chapter={names.get(item.chapter)}
            />
          ))}
        </ul>
      ) : (
        <p className="follow-empty">
          {tab === "open"
            ? "直接说「记住，下一章让阿禾去渡口」。这些约定会随本书保存在本机。"
            : tab === "later"
              ? "暂缓的事项会暂停检查，随时能再接着跟进。"
              : "只有你确认过的事项才会放在这里。"}
        </p>
      )}
    </section>
  );
}

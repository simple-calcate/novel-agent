import { useState, useSyncExternalStore } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  CornerUpLeft,
  Trash2,
} from "lucide-react";
import type { FollowItem, TopicHead } from "../../../host/protocol";
import { explain } from "../../../host/bridge";
import type { Archive, TopicBook } from "./book";
import { highlights, labels } from "./memory";
import { normal } from "../follow/intent";
import { workLabel } from "./work";
import type { Turn } from "../TurnView";
import "./topics.css";

export function restoreTurns(archive: Archive): Turn[] {
  return archive.page.turns.map((t, i, rows) => {
    const task = archive.head.tasks?.find((r) => r.id === t.id);
    const unresolved =
      task ||
      (!archive.head.tasks && i === rows.length - 1 && t.state !== "answered");
    return {
      id: t.id,
      archived: archive.head.id,
      designing: false,
      question: t.question,
      answer: t.answer,
      note: unresolved
        ? t.state === "waiting"
          ? "上次停在这里，等你决定。" + (task?.choices.join(" / ") ?? "")
          : "上次没有完成。说「继续」可接着做。"
        : i === rows.length - 1
          ? "已接回「" + archive.head.title + "」"
          : undefined,
      drafts: [],
      uses: [],
    };
  });
}

const stateNames = {
  closed: "已结束",
  paused: "未完成",
  waiting: "等你决定",
  open: "可继续",
};
const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
type Props = {
  store: TopicBook;
  back: () => void;
  chat: () => void;
  operate: (
    id: string,
    action: "resume" | "close" | "forget",
    ordinal?: number,
  ) => Promise<void>;
  working: (id: string) => boolean;
  items: FollowItem[];
  persistent: boolean;
  reload: () => Promise<void>;
};

export function TopicPanel({
  store,
  back,
  chat,
  operate,
  working,
  items,
  persistent,
  reload,
}: Props) {
  const { topics, lane, active, error } = useSyncExternalStore(
    store.subscribe,
    store.get,
  );
  const [opened, open] = useState("");
  const [query, search] = useState("");
  const [forget, confirm] = useState("");
  const [archive, show] = useState<Archive>();
  const [failed, fail] = useState("");
  const [pending, setPending] = useState(false);
  const task = async (run: () => Promise<void>) => {
    if (pending) return;
    fail("");
    setPending(true);
    try {
      await run();
    } catch (e) {
      fail(explain(e));
    } finally {
      setPending(false);
    }
  };
  const read = (head: TopicHead, before?: number) =>
    task(async () => {
      const page = await store.inspect(head.id, before);
      if (before && archive) page.page.turns.push(...archive.page.turns);
      show(page);
    });
  const key = normal(query);
  const ordered = topics
    .filter(
      (t) =>
        !key ||
        normal(t.title).includes(key) ||
        t.memories.some((m) => normal(m.text).includes(key)),
    )
    .sort(
      (a, b) =>
        Number(b.id === active) - Number(a.id === active) ||
        Number(a.state === "closed") - Number(b.state === "closed"),
    );
  return (
    <section className="follow-panel topics-panel" aria-label="本书话题记忆">
      <div className="follow-title">
        <button type="button" onClick={back}>
          <ArrowLeft size={15} />
          创作跟进
        </button>
        <button type="button" onClick={chat}>
          回到对话
        </button>
      </div>
      <p className="topic-privacy">
        {persistent ? "问答和摘记保存在本机。" : "退出后不会保留本次话题。"}
        结束后不再自动带入。接回只恢复讨论内容，等你发问才会联系模型。
      </p>
      {(failed || error) && (
        <p className="connection-error" role="alert">
          {failed || error}
        </p>
      )}
      {error && persistent && (
        <p>
          保留当前窗口的文字，重新读取后需选择话题并确认分享范围。
          <button
            type="button"
            className="link"
            disabled={pending}
            onClick={() =>
              void task(async () => {
                await reload();
                open("");
                show(undefined);
                search("");
                confirm("");
              })
            }
          >
            重新读取本书话题
          </button>
        </p>
      )}
      {!topics.length && <p>在稿纸上问一个写作问题，之后可以从这里接着聊。</p>}
      {(topics.length > 5 || !!query) && (
        <input
          type="search"
          className="field"
          value={query}
          onChange={(e) => search(e.target.value)}
          aria-label="查找话题"
          placeholder="查找标题和近期摘记"
        />
      )}
      {!!topics.length && !ordered.length && <p>没有匹配的话题。</p>}
      <ul>
        {ordered.map((head) => {
          const visible = opened === head.id;
          const activeNow = working(head.id);
          const previous = head.lane !== lane;
          const current = head.id === active;
          const linked = items.filter((i) => head.linked.includes(i.id));
          const notes = highlights(head);
          return (
            <li
              className="topic-line"
              key={head.id}
              data-current={current || undefined}
            >
              <button
                type="button"
                className="topic-name"
                aria-expanded={visible}
                onClick={() => {
                  open(visible ? "" : head.id);
                  show(undefined);
                  confirm("");
                  fail("");
                }}
              >
                <span>
                  {head.title}
                  <small>
                    {current ? "当前 · " : ""}
                    {activeNow ? "处理中" : stateNames[head.state]} ·{" "}
                    {head.turns} 轮
                    {previous
                      ? " · 需手动接回"
                      : " · " + dateFormat.format(head.updatedAt)}
                  </small>
                </span>
                <ChevronDown size={15} />
              </button>
              {visible && (
                <div className="topic-info">
                  {head.tasks?.map((t) => (
                    <p key={t.id} className="topic-pending">
                      <span>
                        第{t.ordinal}轮 · {workLabel(t)} ·{" "}
                        {t.state === "waiting"
                          ? "等你决定"
                          : activeNow
                            ? "处理中"
                            : "未完成"}
                      </span>
                      {!activeNow && (
                        <button
                          type="button"
                          className="link"
                          disabled={pending}
                          title="接回后由你发送，保留未发的文字"
                          onClick={() =>
                            void task(() =>
                              operate(head.id, "resume", t.ordinal),
                            )
                          }
                        >
                          继续这项
                        </button>
                      )}
                    </p>
                  ))}
                  {notes.map((m, i) => (
                    <p key={i}>
                      <small>
                        第{m.ordinal}轮 · {labels[m.kind]}
                      </small>{" "}
                      {m.text}
                    </p>
                  ))}
                  {linked.map((i) => (
                    <p key={i.id}>
                      <small>
                        {i.status === "done"
                          ? "已落实"
                          : i.status === "later"
                            ? "已搁置"
                            : "跟进"}
                      </small>{" "}
                      {i.text}
                    </p>
                  ))}
                  {previous && (
                    <p className="topic-privacy">
                      此话题来自之前的对话、授权范围或连接。接回后，旧问答可能随下一条消息发送到当前模型。原读稿权限不会恢复。
                    </p>
                  )}
                  {forget === head.id ? (
                    <div>
                      <p>
                        删除本机保存的这个话题和全部问答？书稿和跟进事项保留。
                      </p>
                      <div className="follow-buttons">
                        <button type="button" onClick={() => confirm("")}>
                          取消
                        </button>
                        <button
                          type="button"
                          disabled={pending || activeNow}
                          onClick={() =>
                            void task(() => operate(head.id, "forget"))
                          }
                        >
                          确认删除话题
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="follow-buttons topic-actions">
                      {!activeNow && (
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() =>
                            void task(() => operate(head.id, "resume"))
                          }
                        >
                          <CornerUpLeft size={13} />
                          接回话题
                        </button>
                      )}
                      {!activeNow && head.state !== "closed" && (
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() =>
                            void task(() => operate(head.id, "close"))
                          }
                        >
                          <Check size={13} />
                          结束话题
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() =>
                          archive ? show(undefined) : void read(head)
                        }
                      >
                        {archive ? "收起原文" : "查看原文"}
                      </button>
                      {!activeNow && (
                        <button
                          aria-label="删除话题"
                          type="button"
                          onClick={() => confirm(head.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  )}
                  {archive?.head.id === head.id && (
                    <div className="topic-originals">
                      {archive.page.more && (
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() =>
                            void read(head, archive.page.turns[0]?.ordinal)
                          }
                        >
                          读取更早问答
                        </button>
                      )}
                      {archive.page.turns.map((t) => (
                        <article key={t.id}>
                          <p>
                            <small>第{t.ordinal}轮 · 作者</small> {t.question}
                          </p>
                          {t.answer && (
                            <p>
                              <small>助手</small> {t.answer}
                            </p>
                          )}
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

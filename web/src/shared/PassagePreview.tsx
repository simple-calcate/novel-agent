import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpRight, BookOpen } from "lucide-react";
import { type BookRef, bookVersion, type Props } from "../host/studio";
import { call, explain } from "../host/bridge";
import type {
  HistoryFilter,
  HistoryItem,
  HistoryPassage,
} from "../host/protocol";
import { visibleSource, commentAt } from "../editor/notation";

export function PassagePreview({
  studio,
  book,
  item,
  filter,
}: Props & { book: BookRef; item: HistoryItem; filter: HistoryFilter }) {
  const { id } = bookVersion(book);
  const { seq } = item;
  const [passage, show] = useState<HistoryPassage>();
  const [error, fail] = useState("");
  const focus = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    let live = true;
    // Holding an arrow key should only replay the row where the author stops.
    const timer = setTimeout(() => {
      void call("history.passage", { id, seq, filter })
        .then((data) => {
          if (live) show(data);
        })
        .catch((e) => {
          if (live) fail(explain(e));
        });
    }, 90);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [id, seq, filter]);
  useLayoutEffect(() => {
    const node = focus.current;
    if (node?.parentElement)
      node.parentElement.scrollTop =
        node.offsetTop - node.parentElement.clientHeight * 0.26;
  }, [passage]);
  const line = passage?.lines.find((l) => l.line === passage.selected);
  const locate = async () => {
    if (!passage || !line) return;
    await studio.open(id, passage.chapter);
    const open = studio.get().project?.doc;
    if (open?.id === id && open.active === passage.chapter)
      await studio.jumpLine(
        passage.chapter,
        line.line,
        line.truncated ? undefined : line.text,
      );
  };
  return (
    <aside className="passage-preview" aria-label="当时的稿纸">
      <div className="passage-meta">
        <span>{item.description}</span>
        <time>
          {new Date(item.savedAt).toLocaleString("zh-CN", {
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          })}
        </time>
      </div>
      <div className="passage-text" aria-busy={!passage && !error}>
        {error && <p role="alert">{error}</p>}
        {!passage && !error && <p className="tip">正在读取这一段…</p>}
        {passage && (
          <>
            {passage.material && (
              <blockquote>
                <strong>{passage.materialTitle}</strong>
                <p>
                  {passage.material.text}
                  {passage.material.truncated ? "…" : ""}
                </p>
              </blockquote>
            )}
            <h3>{passage.title}</h3>
            {passage.lines.map((l) => (
              <p
                key={l.line}
                data-thought={commentAt(l.text) >= 0 || undefined}
                ref={l === line ? focus : null}
                aria-current={l === line ? "true" : undefined}
              >
                {visibleSource(l.text) || "　"}
                {l.truncated ? "…" : ""}
              </p>
            ))}
          </>
        )}
      </div>
      <div className="passage-links">
        <button
          className="link"
          onClick={() => studio.show({ type: "replay", book, seq, filter })}
        >
          <BookOpen size={15} />
          查看完整版本
        </button>
        {line && (
          <button className="btn small" onClick={() => void locate()}>
            回到这段 <ArrowUpRight size={15} />
          </button>
        )}
      </div>
    </aside>
  );
}

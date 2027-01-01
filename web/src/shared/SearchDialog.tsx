import {
  BookOpen,
  ChevronRight,
  FileText,
  Lightbulb,
  LoaderCircle,
  Search,
} from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { call, explain, touchInput } from "../host/bridge";
import type { Hit } from "../host/protocol";
import type { Props, Studio } from "../host/studio";
import { Dialog, Empty } from "./ui";

function open(studio: Studio, hit: Hit, query: string) {
  void studio.open(hit.id, hit.chapter, hit.card, hit.card ? undefined : query);
}

type Answer = { hits: Hit[]; error?: string };

// Keep the same byte-preserving ASCII case rule as the engine. A full
// Unicode case conversion can change the length before the match.
const fold = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
function highlight(text: string, query: string) {
  if (!query) return text;
  const at = fold(text).indexOf(fold(query));
  if (at < 0) return text;
  const end = at + query.length;
  return (
    <>
      {at > 0 && (
        <bdi className="hit-context" dir="rtl">
          <bdi>{text.slice(0, at)}</bdi>
        </bdi>
      )}
      <mark>{text.slice(at, end)}</mark>
      {end < text.length && <bdi>{text.slice(end)}</bdi>}
    </>
  );
}

export function SearchDialog({ studio }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const submit = useRef<(() => void) | null>(null);
  const [recent] = useState(() => studio.recentHits());
  const [text, set] = useState("");
  const [composing, compose] = useState(false);
  const [answer, show] = useState<Answer>();
  const [index, move] = useState(0);
  const query = text.trim();
  const hits = composing ? undefined : query ? answer?.hits : recent;
  const busy = !composing && !hits;

  // Invalidate the buttons in the same render as their query. In particular,
  // the first tap after typing must never open a previously selected book.
  function change(next: string) {
    if (next.trim() !== query) {
      show(undefined);
      move(0);
    }
    set(next);
  }

  useLayoutEffect(() => {
    if (!query || composing || answer) return;
    let active = true;
    let confirmed = false;
    let timer: number | undefined;
    async function run() {
      timer = undefined;
      try {
        await studio.flush();
        if (!active) return;
        const hits = await call("library.search", { query });
        if (!active) return;
        show({ hits });
        if (
          confirmed &&
          hits[0] &&
          document.activeElement === input.current &&
          !document.hidden
        )
          open(studio, hits[0], query);
      } catch (error) {
        if (active) show({ hits: [], error: explain(error) });
      }
    }
    timer = window.setTimeout(run, 140);
    // Enter expedites this request or joins it in flight. A new term, IME
    // composition or unmount cancels both the results and the pending jump.
    submit.current = () => {
      confirmed = true;
      if (timer !== undefined) {
        clearTimeout(timer);
        void run();
      }
    };
    return () => {
      active = false;
      submit.current = null;
      clearTimeout(timer);
    };
  }, [query, composing, answer, studio]);

  useLayoutEffect(() => {
    const box = list.current;
    if (!box) return;
    if (index === 0) box.scrollTop = 0;
    else
      box.querySelector(".hit.selected")?.scrollIntoView({ block: "nearest" });
  }, [index, hits]);

  const retry = () => {
    show(undefined);
    input.current?.focus();
  };

  return (
    <Dialog studio={studio} title="搜索书房" className="search-dialog">
      <div className="dialog-body">
        <div className="search-input">
          <Search size={18} />
          <input
            ref={input}
            data-first
            value={text}
            maxLength={160}
            enterKeyHint="go"
            autoComplete="off"
            onChange={(e) => change(e.currentTarget.value)}
            onCompositionStart={() => {
              compose(true);
              move(0);
              show(undefined);
            }}
            onCompositionEnd={(e) => {
              change(e.currentTarget.value);
              compose(false);
            }}
            placeholder="搜索作品、章节、正文或素材…"
            aria-label="搜索书房"
            aria-controls={id}
            onKeyDown={(e) => {
              if (
                composing ||
                e.nativeEvent.isComposing ||
                e.nativeEvent.keyCode === 229
              )
                return;
              if (e.key === "Enter") {
                e.preventDefault();
                if (e.repeat) return;
                if (answer?.error) retry();
                else if (hits?.[index]) open(studio, hits[index], query);
                else submit.current?.();
              }
              if (!hits?.length) return;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                move(
                  (index + (e.key === "ArrowDown" ? 1 : -1) + hits.length) %
                    hits.length,
                );
              }
            }}
          />
          {busy && <LoaderCircle size={17} className="spin" />}
        </div>
        <div className="search-hits" ref={list} id={id} aria-busy={busy}>
          {!composing && !query && recent.length > 0 && (
            <div className="menu-label">
              {touchInput ? "最近读写" : "最近读写　↑ ↓ 选择，回车打开"}
            </div>
          )}
          {answer?.error ? (
            <div className="search-error">
              <p role="alert">{answer.error}</p>
              <button className="btn small" onClick={retry}>
                重新搜索
              </button>
            </div>
          ) : hits?.length === 0 ? (
            query ? (
              <Empty
                icon={Search}
                title="没有找到相关内容"
                info="试试更短的关键词。"
              />
            ) : (
              <p className="tip">
                {touchInput
                  ? "输入关键词，轻点结果打开。"
                  : "输入关键词查找。按 ↑ ↓ 选择，回车打开。"}
              </p>
            )
          ) : (
            hits?.map((hit, i) => (
              <button
                className={"hit" + (i === index ? " selected" : "")}
                key={i}
                aria-current={i === index || undefined}
                onClick={() => open(studio, hit, query)}
              >
                {hit.card ? (
                  <Lightbulb size={17} />
                ) : hit.chapter ? (
                  <FileText size={17} />
                ) : (
                  <BookOpen size={17} />
                )}
                <span>
                  <strong title={hit.title}>
                    {highlight(hit.title, query)}
                  </strong>
                  {hit.excerpt && (
                    <small>{highlight(hit.excerpt, query)}</small>
                  )}
                </span>
                <ChevronRight size={15} />
              </button>
            ))
          )}
        </div>
      </div>
    </Dialog>
  );
}

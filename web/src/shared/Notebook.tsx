import "./notebook.css";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type KeyboardEvent,
} from "react";
import { flushSync } from "react-dom";
import {
  BookOpen,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  CirclePause,
  Download,
  FilePenLine,
  History as HistoryIcon,
  Lightbulb,
  MessageSquareText,
  LoaderCircle,
  Play,
  Plus,
  Quote,
  Trash2,
} from "lucide-react";
import { call, explain, touchInput } from "../host/bridge";
import type {
  Card,
  CardEntry,
  History,
  HistoryFilter,
  Margin,
  Review,
} from "../host/protocol";
import {
  bookVersion,
  type BookRef,
  type Props,
  useStudio,
} from "../host/studio";
import { humanDate, number } from "../host/text";
import { Dialog, Empty, IconButton } from "./ui";
import { Title } from "./Library";
import { PassagePreview } from "./PassagePreview";
import { definition, visibleSource } from "../editor/notation";
import { newId } from "../host/queue";
import { chord, matchCommand } from "../host/shortcuts";

function label({ studio }: Props, id: string) {
  return (
    studio.boot.plan.contributions.cards.find((c) => c.id === id)?.label ?? id
  );
}
function CardView({
  studio,
  card,
  book,
  chapter,
  onOpen,
  highlight,
}: Props & {
  card: Card;
  book?: string;
  chapter?: string | null;
  onOpen: () => void;
  highlight?: boolean;
}) {
  return (
    <button
      className="note-item"
      data-lookup-row=""
      data-recent={highlight || undefined}
      onClick={onOpen}
    >
      <div className="note-meta">
        <span>{label({ studio }, card.category)}</span>
        <time>{humanDate(card.updatedAt)}</time>
      </div>
      <strong>{card.title}</strong>
      {card.anchor?.quote && (
        <blockquote>
          <Quote size={13} />
          {card.anchor.quote.slice(0, 90)}
        </blockquote>
      )}
      {card.content !== card.title && <p>{card.content}</p>}
      {(book || chapter) && (
        <small>
          <BookOpen size={13} />
          {[book, chapter].filter(Boolean).join(" · ")}
        </small>
      )}
    </button>
  );
}
function CategoryFilter({
  studio,
  onChange,
  category,
}: Props & { category: string; onChange: (id: string) => void }) {
  return (
    <div className="chips">
      {[{ id: "", label: "全部" }, ...studio.boot.plan.contributions.cards].map(
        (c) => (
          <button
            key={c.id}
            aria-pressed={category === c.id}
            onClick={() => onChange(c.id)}
          >
            {c.label}
          </button>
        ),
      )}
    </div>
  );
}
type IndexedNote = { id: string; book: string; title: string; note: Margin };
function belongs(note: Margin, category: string) {
  if (!note.text) return false;
  const kind = definition(note.text)?.kind;
  return (
    !category ||
    kind === category ||
    (category === "idea" && (!kind || kind === "extra"))
  );
}
export function AllCards({ studio }: Props) {
  const { books } = useStudio(studio);
  const [cards, setCards] = useState<CardEntry[]>([]);
  const [category, filter] = useState("");
  const [project, choose] = useState(
    () => studio.deskBook()?.id ?? books.find((b) => !b.trashed)?.id ?? "",
  );
  const [notes, showNotes] = useState<IndexedNote[]>([]);
  const [limit, expand] = useState(50);
  const [query, search] = useState("");
  const q = query.trim().toLowerCase();
  useEffect(() => {
    let live = true;
    showNotes([]);
    expand(50);
    const collect = async () => {
      const data: IndexedNote[] = [];
      for (const book of books) {
        if (book.trashed || (project && book.id !== project)) continue;
        const source = await call("manuscript.notes", { id: book.id });
        if (!live) return;
        for (const note of source.notes)
          data.push({
            id: book.id,
            book: book.details.title,
            title: source.titles[note.chapter] ?? "",
            note,
          });
      }
      if (live) showNotes(data);
    };
    void collect().catch((e) => {
      if (live) studio.toast(explain(e), true);
    });
    return () => {
      live = false;
    };
  }, [studio, project, books]);
  const [loading, wait] = useState(true);
  useEffect(() => {
    let live = true;
    call("card.list", {})
      .then((entries) => {
        if (live) setCards(entries);
      })
      .catch((e) => studio.toast(explain(e), true))
      .finally(() => wait(false));
    return () => {
      live = false;
    };
  }, [studio, books]);
  const matched = notes.filter(
    (row) =>
      belongs(row.note, category) &&
      (!q || (row.note.text + " " + row.title).toLowerCase().includes(q)),
  );
  const shown = cards.filter(
    (c) =>
      (!project || c.project === project) &&
      (!category || c.card.category === category) &&
      (!q || (c.card.title + " " + c.card.content).toLowerCase().includes(q)),
  );
  return (
    <section className="secondary-page">
      <div className="section-heading">
        <Title count={shown.length + matched.length}>作品素材</Title>
        <div className="heading-actions">
          <select
            className="select"
            aria-label="按作品筛选"
            value={project}
            onChange={(e) => {
              choose(e.target.value);
              if (e.target.value) studio.update({ deskId: e.target.value });
            }}
          >
            <option value="">全部作品</option>
            {books
              .filter((b) => !b.trashed)
              .map((b) => (
                <option key={b.id} value={b.id}>
                  {b.details.title}
                </option>
              ))}
          </select>
          <button
            className="btn primary small"
            onClick={() =>
              studio.show({
                type: "card",
                category: category || "idea",
                target: project || undefined,
              })
            }
          >
            <Plus size={16} />
            添加素材
          </button>
        </div>
      </div>
      <div className="shelf-filters">
        <CategoryFilter
          studio={studio}
          category={category}
          onChange={(next) => {
            filter(next);
            if (next !== category && project)
              void studio.consultShelf(project, next);
          }}
        />
        <input
          className="field"
          aria-label="查找随文注释和素材"
          value={query}
          placeholder="查人物、大纲或一句注释"
          onChange={(e) => search(e.target.value)}
        />
      </div>
      {matched.length > 0 && (
        <div className="inline-list work-index">
          <h4>随文注释　点击回到原句</h4>
          {matched.slice(0, limit).map(({ id, book, note, title }) => (
            <button
              key={id + "-" + note.chapter + "-" + note.from}
              onClick={() => void studio.openNote(id, note)}
            >
              <small>
                {!project && book + " · "}
                {title} · 第 {note.line} 段
              </small>
              <span>{note.text}</span>
            </button>
          ))}
          {matched.length > limit && (
            <button className="link" onClick={() => expand(limit + 50)}>
              继续查看
            </button>
          )}
        </div>
      )}
      {loading ? (
        <LoaderCircle className="spin" />
      ) : shown.length ? (
        <div className="notes-grid">
          {shown.map((c) => (
            <CardView
              key={c.project + c.card.id}
              studio={studio}
              card={c.card}
              book={c.bookTitle}
              chapter={c.chapterTitle}
              onOpen={() =>
                void studio.consultShelf(c.project, c.card.category, c.card)
              }
            />
          ))}
        </div>
      ) : matched.length ? null : (
        <Empty
          icon={Lightbulb}
          title={
            q
              ? "没有相符的内容"
              : category
                ? "这个分类还没有素材"
                : "还没有整理过素材"
          }
          info="可以在这里维护人物、大纲和设定。写作时直接输入 @、# 或 & 就能查到。"
        />
      )}
    </section>
  );
}
const assistantPrompts: Record<string, string> = {
  outline: "请帮我梳理下一章的冲突和转折，起草一份大纲。",
  person: "请帮我设计一个能推动当前情节的人物，写出动机和两难之处。",
  world: "请帮我整理故事里的设定，指出矛盾和可利用的限制。",
  time: "请帮我整理故事的事件顺序，核对时间间隔，起草时间线。",
  idea: "请帮我找三个能推动故事的方向。",
};
// Keep the surrounding source order, even when an entry chosen from
// the desk is thousands of paragraphs away from the first page.
function MaterialWindow<T>({
  items,
  hint,
  label,
  children,
}: {
  items: T[];
  hint?: string;
  label: (row: T) => string | undefined;
  children: (row: T, index: number, first: boolean) => ReactNode;
}) {
  const [above, earlier] = useState(0);
  const [below, later] = useState(0);
  const target = hint ? items.findIndex((row) => label(row) === hint) : -1;
  const base = target >= 60 ? Math.max(0, target - 4) : 0;
  const start = Math.max(0, base - above);
  const end = base + 60 + below;
  return (
    <>
      {start > 0 && (
        <button
          className="link"
          data-lookup-page=""
          onClick={() => earlier(above + 60)}
        >
          查看前面的条目
        </button>
      )}
      {items
        .slice(start, end)
        .map((row, i) => children(row, start + i, i === 0))}
      {end < items.length && (
        <button
          className="link"
          data-lookup-page=""
          onClick={() => later(below + 60)}
        >
          继续查看
        </button>
      )}
    </>
  );
}
function StoryTime({
  studio,
  lines,
  cards,
  hint,
}: Props & {
  lines: Margin[];
  cards: Card[];
  hint?: string;
}) {
  const doc = studio.get().project!.doc;
  const chapter = new Map(
    doc.chapters.map((c, i) => [c.id, { i, title: c.title }]),
  );
  const order = (id?: string | null) =>
    chapter.get(id ?? "")?.i ?? doc.chapters.length;
  const entries = [
    ...lines.map((note) => ({
      kind: "note" as const,
      chapter: note.chapter,
      at: note.from,
      note,
    })),
    ...cards.map((card) => ({
      kind: "card" as const,
      chapter: card.chapter,
      at: card.anchor?.selection.head ?? Number.MAX_SAFE_INTEGER,
      card,
    })),
  ].sort((a, b) => order(a.chapter) - order(b.chapter) || a.at - b.at);
  return (
    <section className="inline-list story-time">
      <h4>
        按章节与段落排列 <small>{entries.length}</small>
      </h4>
      <MaterialWindow
        items={entries}
        hint={hint}
        label={(item) =>
          item.kind === "note"
            ? definition(item.note.text)?.label
            : item.card.title
        }
      >
        {(item, i, first) => {
          const n = item.kind === "note" ? item.note : undefined;
          const title = n
            ? definition(n.text)?.label
            : item.kind === "card"
              ? item.card.title
              : undefined;
          const text = n
            ? definition(n.text)?.content || n.text
            : item.kind === "card"
              ? item.card.content
              : "";
          const group = chapter.get(item.chapter ?? "");
          const key =
            item.kind === "card"
              ? item.card.id
              : item.note.chapter + "-" + item.note.from;
          return (
            <div className="time-entry" key={key}>
              {(first || item.chapter !== entries[i - 1].chapter) && (
                <h5>{group?.title ?? "全书"}</h5>
              )}
              <button
                data-lookup-row=""
                data-recent={(!!hint && hint === title) || undefined}
                onClick={() =>
                  item.kind === "note"
                    ? void studio.study(item.note)
                    : studio.show({ type: "card", card: item.card })
                }
              >
                <small>
                  {title || "事件"}
                  {n ? " · 第 " + n.line + " 段" : ""}
                </small>
                <span>{text}</span>
              </button>
            </div>
          );
        }}
      </MaterialWindow>
    </section>
  );
}
// Keep the input focused while moving through results. Arrows follow the
// visible order, including chapter-sorted timelines and paged note groups.
function MaterialSearch({
  studio,
  query,
  search,
}: Props & {
  query: string;
  search: (text: string) => void;
}) {
  const { materialSearch, activeCategory, prefs } = useStudio(studio);
  const field = useRef<HTMLInputElement>(null);
  const applied = useRef<typeof materialSearch>(undefined);
  const [picked, pick] = useState<HTMLButtonElement>();
  useLayoutEffect(() => {
    if (!materialSearch || applied.current === materialSearch) return;
    if (query !== materialSearch.text) {
      search(materialSearch.text);
      return;
    }
    applied.current = materialSearch;
    const input = field.current!;
    input.focus({ preventScroll: true });
    input.closest(".note-panel")?.scrollTo(0, 0);
    input.select();
    pick(undefined);
  }, [materialSearch, query, search]);
  useLayoutEffect(() => {
    if (!picked) return;
    picked.dataset.picked = "";
    picked.scrollIntoView({ block: "nearest" });
    return () => {
      delete picked.dataset.picked;
    };
  }, [picked]);
  function navigate(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const key = matchCommand(prefs.shortcuts, chord(e.nativeEvent));
    const panel = e.currentTarget.closest(".note-panel")!;
    if (key === "materials") {
      e.preventDefault();
      studio.panel("none");
      return;
    }
    if (key && ["person", "outline", "world", "time", "extra"].includes(key)) {
      e.preventDefault();
      const category = key === "extra" ? "" : key;
      if (category !== activeCategory) studio.materials(category);
      pick(undefined);
      panel.scrollTop = 0;
      return;
    }
    if (
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey ||
      !["Enter", "ArrowDown", "ArrowUp"].includes(e.key)
    )
      return;
    e.preventDefault();
    const current = picked && panel.contains(picked) ? picked : undefined;
    if (e.key === "Enter") {
      (
        current ?? panel.querySelector<HTMLButtonElement>("[data-lookup-row]")
      )?.click();
      return;
    }
    const move = () => {
      const rows = Array.from(
        panel.querySelectorAll<HTMLButtonElement>(
          current
            ? "[data-lookup-row], [data-lookup-page]"
            : "[data-lookup-row]",
        ),
      );
      const delta = e.key === "ArrowDown" ? 1 : -1;
      const i = current
        ? rows.indexOf(current) + delta
        : delta > 0
          ? 0
          : rows.length - 1;
      return rows[i] ?? current;
    };
    let next = move();
    if (next?.hasAttribute("data-lookup-page")) {
      flushSync(() => next?.click());
      next = move();
    }
    if (next?.hasAttribute("data-lookup-row")) pick(next);
  }
  return (
    <div className="material-search">
      <input
        ref={field}
        className="field"
        aria-label="筛选素材与注释"
        aria-describedby="lookup-keys"
        placeholder="查人物、大纲或一句注释"
        autoComplete="off"
        value={query}
        onKeyDown={navigate}
        onBlur={() => pick(undefined)}
        onChange={(e) => {
          pick(undefined);
          e.currentTarget.closest(".note-panel")?.scrollTo(0, 0);
          search(e.target.value);
        }}
      />
      <small id="lookup-keys">
        {touchInput
          ? "轻点查看，点右上角收起素材"
          : "↑↓ 选择　Enter 查看　Esc 回到稿纸"}
      </small>
      <span className="lookup-announcement" role="status">
        {picked?.textContent?.trim().slice(0, 120)}
      </span>
    </div>
  );
}
export function CardPanel({ studio }: Props) {
  const { project, activeCategory, materialHint, materialSearch } =
    useStudio(studio);
  const refs = studio.buffer.references;
  const notes = useSyncExternalStore(refs.subscribe, refs.notes);
  const [query, search] = useState(materialSearch?.text ?? "");
  const q = query.trim().toLowerCase();
  const windowKey = activeCategory + "-" + q;
  const container = useRef<HTMLDivElement>(null);
  const located = useRef<string>("");
  useEffect(() => {
    if (
      !materialHint ||
      q ||
      !container.current ||
      located.current === materialHint
    )
      return;
    const target =
      container.current.querySelector<HTMLElement>("[data-recent]");
    if (target) {
      located.current = materialHint;
      target.scrollIntoView({ block: "nearest" });
    }
  }, [materialHint, q, notes]);
  if (!project) return null;
  const order = new Map(project.doc.chapters.map((c, i) => [c.id, i]));
  const rank = (id?: string | null) => order.get(id ?? "") ?? Infinity;
  const list = project.doc.cards
    .filter(
      (c) =>
        (!activeCategory || c.category === activeCategory) &&
        (!q || (c.title + " " + c.content).toLowerCase().includes(q)),
    )
    .sort((a, b) =>
      activeCategory === "time" || activeCategory === "outline"
        ? rank(a.chapter) - rank(b.chapter) || a.updatedAt - b.updatedAt
        : b.updatedAt - a.updatedAt,
    );
  const lines = notes.filter(
    (n) =>
      belongs(n, activeCategory) && (!q || n.text.toLowerCase().includes(q)),
  );
  if (activeCategory === "time" || activeCategory === "outline")
    lines.sort((a, b) => rank(a.chapter) - rank(b.chapter) || a.line - b.line);
  const labels = new Map(project.doc.chapters.map((c) => [c.id, c.title]));
  const label = studio.boot.plan.contributions.cards.find(
    (c) => c.id === activeCategory,
  )?.label;
  return (
    <div className="panel-content note-panel" ref={container}>
      <MaterialSearch studio={studio} query={query} search={search} />
      <CategoryFilter
        studio={studio}
        category={activeCategory}
        onChange={(v) => {
          if (activeCategory !== v) {
            studio.materials(v);
          }
        }}
      />
      {activeCategory && assistantPrompts[activeCategory] && (
        <div className="material-actions">
          <button
            className="link"
            onClick={() =>
              studio.askAbout("整理" + label, assistantPrompts[activeCategory])
            }
          >
            <MessageSquareText size={14} />和
            {studio.get().assistantName ?? "小鹭"}聊{label}
          </button>
          <button
            className="link"
            onClick={() => studio.newCard(activeCategory)}
          >
            <Plus size={14} />
            添加{label}
          </button>
        </div>
      )}
      {activeCategory === "time" && (list.length > 0 || lines.length > 0) && (
        <StoryTime
          studio={studio}
          cards={list}
          lines={lines}
          key={windowKey}
          hint={q ? undefined : materialHint}
        />
      )}
      {activeCategory !== "time" && lines.length > 0 && (
        <section className="inline-list">
          <h4>
            随文注释 <small>{lines.length}</small>
          </h4>
          <MaterialWindow
            key={windowKey}
            items={lines}
            hint={q ? undefined : materialHint}
            label={(n) => definition(n.text)?.label}
          >
            {(n) => (
              <button
                key={n.chapter + "-" + n.from}
                data-lookup-row=""
                data-recent={
                  (!!materialHint &&
                    definition(n.text)?.label === materialHint) ||
                  undefined
                }
                onClick={() => void studio.study(n)}
              >
                <small>
                  {labels.get(n.chapter)} · 第 {n.line} 段
                </small>
                <span>{n.text}</span>
              </button>
            )}
          </MaterialWindow>
        </section>
      )}
      {!list.length && !lines.length && (
        <div className="ref-tips">
          {q ? (
            <p>没有相符的文字。</p>
          ) : (
            <>
              <strong>在文中写下设定</strong>
              <p>在思路里给名字加上标记，往后输入同样的标记就能查到。</p>
              <p className="example-lines">
                @沈砚：不识水性
                <br />
                #渡口：先让船空着
                <br />
                &amp;云州：入夜后禁渡
                <br />
                ~初雪夜：沈砚抵达云州
              </p>
            </>
          )}
        </div>
      )}
      {activeCategory !== "time" && (
        <MaterialWindow
          key={windowKey}
          items={list}
          hint={q ? undefined : materialHint}
          label={(c) => c.title}
        >
          {(c) => (
            <CardView
              highlight={!!materialHint && c.title === materialHint}
              key={c.id}
              studio={studio}
              card={c}
              chapter={c.chapter ? labels.get(c.chapter) : undefined}
              onOpen={() => studio.show({ type: "card", card: c })}
            />
          )}
        </MaterialWindow>
      )}
      {(!activeCategory || !assistantPrompts[activeCategory]) && (
        <button
          className="btn ghost"
          onClick={() => studio.newCard(activeCategory || "idea")}
        >
          <Plus size={15} />
          添加{label || "素材"}
        </button>
      )}
    </div>
  );
}
export function HistoryPage({ studio }: Props) {
  const { books, historyId } = useStudio(studio);
  const options = books.filter((b) => !b.trashed);
  const book =
    options.find((b) => b.id === historyId) ?? studio.deskBook() ?? options[0];
  return (
    <section className="secondary-page history-page">
      <div className="section-heading">
        <Title>创作轨迹</Title>
        {book && (
          <select
            className="select"
            aria-label="查看作品轨迹"
            value={book.id}
            onChange={(e) =>
              studio.update({
                historyId: e.target.value,
                deskId: e.target.value,
              })
            }
          >
            {options.map((b) => (
              <option key={b.id} value={b.id}>
                {b.details.title}
              </option>
            ))}
          </select>
        )}
      </div>
      {book ? (
        <Timeline key={book.id} studio={studio} book={book} />
      ) : (
        <Empty icon={HistoryIcon} title="还没有可查看的作品">
          <button
            className="btn primary"
            onClick={() => studio.show({ type: "create" })}
          >
            新建作品
          </button>
        </Empty>
      )}
    </section>
  );
}
const eventClock = new Intl.DateTimeFormat("zh-CN", {
  hour12: false,
  hour: "2-digit",
  minute: "2-digit",
});
const eventDate = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "long",
  day: "numeric",
});
const pageSize = 120;
type TimelinePages = History & { source: string; expanded?: boolean };
function refreshTimeline(
  source: string,
  fresh: History,
  prev: TimelinePages,
): TimelinePages {
  // Only the newest activity can grow. Join the freshly queried page to
  // older pages on a shared sequence, never over a gap or across a filter.
  if (prev.source === source && prev.expanded && fresh.more) {
    const border = fresh.items.at(-1)?.seq;
    const index = prev.items.findIndex((item) => item.seq === border);
    if (index >= 0)
      return {
        source,
        expanded: true,
        total: fresh.total,
        more: prev.more,
        items: fresh.items.concat(prev.items.slice(index + 1)),
      };
  }
  return { ...fresh, source };
}
export function Timeline({
  studio,
  book,
  compact = false,
}: Props & { book: BookRef; compact?: boolean }) {
  const [history, setHistory] = useState<TimelinePages>({
    source: "",
    total: 0,
    items: [],
    more: false,
  });
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<HistoryFilter>("flow");
  const version = useRef(0);
  const { id, revision } = bookVersion(book);
  const source = id + ":" + filter;
  const [chosen, pick] = useState<number>();
  const [wide, setWide] = useState(
    () => matchMedia("(min-width: 860px)").matches,
  );
  useEffect(() => {
    if (compact) return;
    const mq = matchMedia("(min-width: 860px)");
    const sync = () => setWide(mq.matches);
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [compact]);
  const split =
    wide &&
    !compact &&
    studio.currentView.timeline === "split" &&
    filter !== "edits";
  useEffect(() => {
    version.current++;
    setBusy(false);
    return () => {
      version.current++;
    };
  }, [source]);
  useEffect(() => {
    let live = true;
    call("history.list", { id, filter, limit: pageSize })
      .then((h) => {
        if (live) setHistory((prev) => refreshTimeline(source, h, prev));
      })
      .catch((e) => {
        if (live) studio.toast(explain(e), true);
      });
    return () => {
      live = false;
    };
  }, [studio, id, revision, filter, source]);
  const more = async () => {
    const before = history.items.at(-1)?.seq;
    if (busy || history.source !== source || !before) return;
    setBusy(true);
    setHistory((prev) => ({ ...prev, expanded: true }));
    const expected = version.current;
    try {
      const h = await call("history.list", {
        id,
        filter,
        limit: pageSize,
        before,
      });
      if (version.current !== expected) return;
      setHistory((prev) =>
        prev.source === source && prev.items.at(-1)?.seq === before
          ? { ...prev, more: h.more, items: prev.items.concat(h.items) }
          : prev,
      );
    } catch (e) {
      if (version.current === expected) studio.toast(explain(e), true);
    } finally {
      if (version.current === expected) setBusy(false);
    }
  };
  const current = history.source === source;
  const items = current ? history.items : [];
  const selected = split
    ? (items.find((i) => i.seq === chosen) ?? items[0])
    : undefined;
  return (
    <div className={"timeline" + (compact ? " panel-content" : "")}>
      <div className="tracking-summary">
        <div className="tracking-name">
          <i className={"dot" + (book.recording ? "" : " off")} />
          <strong>{book.recording ? "正在记录" : "记录已关闭"}</strong>
        </div>
        <button className="link" onClick={() => studio.confirmTracking(book)}>
          {book.recording ? <CirclePause size={15} /> : <Play size={14} />}
          {book.recording ? "暂停记录" : "开启记录"}
        </button>
        {compact && book.recording && (
          <button
            className="btn small"
            onClick={() => studio.show({ type: "checkpoint" })}
          >
            <Bookmark size={15} />
            标记版本
          </button>
        )}
        {!compact && (
          <button className="btn small" onClick={() => void studio.open(id)}>
            <FilePenLine size={15} />
            打开作品
          </button>
        )}
      </div>
      {history.total > 0 ? (
        <>
          <div className="timeline-tools">
            <span>
              {!current
                ? "读取中…"
                : filter === "flow"
                  ? "共 " + number(history.total) + " 条轨迹"
                  : (history.more ? "已显示 " : "共 ") +
                    number(items.length) +
                    " 条"}
            </span>
            <select
              className="select"
              aria-label="筛选轨迹"
              value={filter}
              onChange={(e) => setFilter(e.target.value as HistoryFilter)}
            >
              <option value="flow">创作过程</option>
              <option value="writing">写正文</option>
              <option value="thinking">写思路</option>
              <option value="research">查阅与素材</option>
              <option value="assistance">写作助手</option>
              <option value="checkpoints">版本标记</option>
              <optgroup label="逐次校对">
                <option value="edits">原始编辑差异</option>
              </optgroup>
            </select>
            <span className="spacer" />
            <IconButton
              icon={Download}
              label="导出创作轨迹"
              size={16}
              onClick={() =>
                studio.show({ type: "export", book, format: "activities" })
              }
            />
            {!book.recording && (
              <IconButton
                icon={Trash2}
                label="清除创作轨迹"
                size={16}
                onClick={() => studio.clearHistory(book)}
              />
            )}
          </div>
          <div className={split ? "passage-layout" : undefined}>
            <div className="timeline-items" aria-busy={!current || busy}>
              {items.map((item, i) => {
                const d = new Date(item.savedAt);
                const a = item.activity;
                const meta = a
                  ? [
                      a.chapterTitle,
                      a.line ? "第 " + a.line + " 段" : null,
                      a.delta
                        ? (a.delta > 0 ? "+" : "") + number(a.delta) + " 字"
                        : null,
                      a.endedAt - a.startedAt >= 60000
                        ? Math.ceil((a.endedAt - a.startedAt) / 60000) + " 分钟"
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : "";
                const first =
                  !i ||
                  new Date(items[i - 1].savedAt).toDateString() !==
                    d.toDateString();
                return (
                  <div key={a?.first ?? item.seq}>
                    {first && <h4>{eventDate.format(d)}</h4>}
                    <button
                      className={"event-row event-" + item.kind}
                      title={item.description}
                      aria-pressed={split ? item === selected : undefined}
                      onKeyDown={(e) => {
                        if (!split || !["ArrowUp", "ArrowDown"].includes(e.key))
                          return;
                        e.preventDefault();
                        const row = e.currentTarget.parentElement;
                        const target = (
                          e.key === "ArrowUp"
                            ? row?.previousElementSibling
                            : row?.nextElementSibling
                        )?.querySelector<HTMLButtonElement>(".event-row");
                        target?.focus();
                        target?.click();
                      }}
                      onClick={() =>
                        split
                          ? pick(item.seq)
                          : studio.show({
                              type: "replay",
                              book,
                              seq: item.seq,
                              filter,
                            })
                      }
                    >
                      <time>{eventClock.format(d)}</time>
                      <i />
                      <span className="action-copy">
                        <strong>{item.description}</strong>
                        {a?.excerpt && <em>{a.excerpt}</em>}
                        {meta && <small>{meta}</small>}
                      </span>
                      <ChevronRight size={14} />
                    </button>
                  </div>
                );
              })}
              {current && !items.length && (
                <p className="tip">
                  这里还没有记录，可切换到「创作过程」查看。
                </p>
              )}
              {current && history.more && (
                <button
                  className="btn small more"
                  disabled={busy}
                  onClick={() => void more()}
                >
                  {busy ? "读取中…" : "查看更早的轨迹"}
                </button>
              )}
            </div>
            {selected && (
              <PassagePreview
                key={source + ":" + selected.seq}
                studio={studio}
                book={book}
                item={selected}
                filter={filter}
              />
            )}
          </div>
        </>
      ) : (
        <Empty
          icon={HistoryIcon}
          title="从第一笔开始回看"
          info="按段回看写作、思路与查阅过的资料。原始改动留在本机用于恢复，可随时暂停或清除。"
        />
      )}
    </div>
  );
}
export function ReplayDialog({
  studio,
  book,
  seq,
  filter,
}: Props & { book: BookRef; seq: number; filter: HistoryFilter }) {
  const { project } = useStudio(studio);
  const [review, set] = useState<Review>();
  const [error, fail] = useState("");
  const [active, select] = useState("");
  const [changeIndex, choose] = useState(0);
  const marker = useRef<HTMLElement>(null);
  const id = bookVersion(book).id;
  useEffect(() => {
    let live = true;
    call("history.inspect", { id, seq, filter })
      .then((r) => {
        if (!live) return;
        const {
          item: { chapter },
          snapshot: s,
        } = r;
        set(r);
        select(
          chapter && s.doc.chapters.some((c) => c.id === chapter)
            ? chapter
            : s.doc.active,
        );
      })
      .catch((e) => fail(explain(e)));
    return () => {
      live = false;
    };
  }, [id, seq, filter]);
  const snap = review?.snapshot;
  const title = snap?.doc.chapters.find((c) => c.id === active)?.title ?? "";
  const body = snap?.bodies[active] ?? "";
  const activity = review?.item.activity;
  const currentLine =
    active === review?.item.chapter ? activity?.line : undefined;
  const lines = currentLine ? body.split("\n") : undefined;
  const material = snap?.doc.cards.find((c) => c.id === activity?.target);
  const op = review?.step?.op;
  const changes =
    op?.type === "edit" && op.chapter === active ? op.changes : [];
  const change = changes[changeIndex];
  // Change positions refer to the document before the entire transaction.
  const start = change
    ? change.from +
      changes
        .slice(0, changeIndex)
        .reduce((n, c) => n + c.inserted.length - c.removed.length, 0)
    : 0;
  const end = start + (change?.inserted.length ?? 0);
  useEffect(() => {
    const el = marker.current;
    if (el?.parentElement)
      el.parentElement.scrollTop =
        el.offsetTop - el.parentElement.clientHeight / 3;
  }, [start, review, active, changeIndex]);
  const navigate = (n: number) =>
    studio.show({ type: "replay", book, seq: n, filter });
  const at = review?.step?.at ?? review?.item.savedAt;
  return (
    <Dialog
      studio={studio}
      title="回看历史版本"
      sub={
        (activity ? review?.item.description : "轨迹 #" + seq) +
        (at
          ? " · " + new Date(at).toLocaleString("zh-CN", { hour12: false })
          : "") +
        " · 只读预览"
      }
      className="wide"
    >
      <div className="dialog-body replay">
        {error ? (
          <p>{error}</p>
        ) : !snap || !review ? (
          <LoaderCircle className="spin" />
        ) : (
          <>
            <div className="review-tools">
              <select
                className="select"
                aria-label="预览章节"
                value={active}
                onChange={(e) => {
                  select(e.target.value);
                  choose(0);
                }}
              >
                {snap.doc.chapters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
              <span className="spacer" />
              <IconButton
                label="上一条轨迹"
                icon={ChevronLeft}
                disabled={!review.previous}
                onClick={() => navigate(review.previous!)}
              />
              <IconButton
                label="下一条轨迹"
                icon={ChevronRight}
                disabled={!review.next}
                onClick={() => navigate(review.next!)}
              />
            </div>
            {change ? (
              <div className="review-diff">
                {changes.length > 1 && (
                  <div className="review-tools">
                    <span>
                      第 {changeIndex + 1} 处修改，共 {changes.length} 处
                    </span>
                    <span className="spacer" />
                    <IconButton
                      label="上一处修改"
                      icon={ChevronLeft}
                      disabled={changeIndex === 0}
                      onClick={() => choose(changeIndex - 1)}
                    />
                    <IconButton
                      label="下一处修改"
                      icon={ChevronRight}
                      disabled={changeIndex + 1 === changes.length}
                      onClick={() => choose(changeIndex + 1)}
                    />
                  </div>
                )}
                {change.removed && (
                  <div className="removed">
                    <small>删去</small>
                    <del>{change.removed}</del>
                  </div>
                )}
                {change.inserted && (
                  <div className="inserted">
                    <small>写入</small>
                    <ins>{change.inserted}</ins>
                  </div>
                )}
              </div>
            ) : (
              <div className="review-action">
                {material ? (
                  <>
                    <b>{material.title}</b>
                    <p>{material.content}</p>
                  </>
                ) : (
                  <p>
                    {[
                      activity?.chapterTitle,
                      currentLine && "第 " + currentLine + " 段",
                      activity?.delta
                        ? (activity.delta > 0 ? "+" : "") +
                          number(activity.delta) +
                          " 字"
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ") || review.item.description}
                  </p>
                )}
              </div>
            )}
            <div className="replay-content">
              <h3>{title}</h3>
              {change ? (
                <>
                  {body.slice(0, start)}
                  <mark ref={marker}>{change.inserted}</mark>
                  {body.slice(end)}
                </>
              ) : lines && currentLine && currentLine <= lines.length ? (
                <>
                  {currentLine > 1
                    ? visibleSource(
                        lines.slice(0, currentLine - 1).join("\n"),
                      ) + "\n"
                    : ""}
                  <mark ref={marker}>
                    {visibleSource(lines[currentLine - 1]) || "　"}
                  </mark>
                  {lines.length > currentLine
                    ? "\n" + visibleSource(lines.slice(currentLine).join("\n"))
                    : ""}
                </>
              ) : (
                visibleSource(body) || "（空白章节）"
              )}
            </div>
            {!!snap.doc.cards.length && (
              <details>
                <summary>当时的素材 · {snap.doc.cards.length}</summary>
                {snap.doc.cards.map((c) => (
                  <p key={c.id}>
                    <b>{c.title}</b>　{c.content}
                  </p>
                ))}
              </details>
            )}
          </>
        )}
      </div>
      <footer className="dialog-footer">
        <button className="btn" onClick={() => studio.close()}>
          关闭预览
        </button>
        {currentLine &&
          project &&
          project.doc.id === id &&
          project.doc.chapters.some((c) => c.id === active) && (
            <button
              className="btn"
              onClick={() => {
                studio.close();
                void studio.jumpLine(
                  active,
                  currentLine,
                  lines?.[currentLine - 1],
                );
              }}
            >
              回到这段
            </button>
          )}
        <span className="spacer" />
        {snap && (
          <button
            className="btn primary"
            onClick={() =>
              void studio.guard(async () => {
                const op = {
                  type: "add" as const,
                  id: newId(),
                  title: Array.from("回看 · " + title)
                    .slice(0, 160)
                    .join(""),
                  body,
                };
                await studio.change(op, book);
                studio.close();
                studio.toast("已另存为新章节");
              })
            }
          >
            另存为新章
          </button>
        )}
        {snap && project?.doc.id === id && project.doc.active === active && (
          <button
            className="btn"
            onClick={() =>
              studio.show({
                type: "confirm",
                title: "将本章正文恢复到此时？",
                info: "这次替换会作为一次新编辑保存，可以在编辑器中撤销。其他章节和素材保持不变。",
                button: "恢复正文",
                action: async () => {
                  studio.buffer.restore(body);
                  await studio.flush();
                  studio.toast("已恢复本章正文");
                },
              })
            }
          >
            恢复本章正文
          </button>
        )}
      </footer>
    </Dialog>
  );
}

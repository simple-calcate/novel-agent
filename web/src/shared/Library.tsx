import "./desk.css";
import { call, explain, RpcError } from "../host/bridge";
import { useEffect, useState } from "react";
import {
  ArchiveRestore,
  ArrowDownWideNarrow,
  ArrowRight,
  BookOpen,
  ChevronDown,
  Download,
  FilePenLine,
  History,
  LayoutGrid,
  ListTree,
  UsersRound,
  Waypoints,
  LibraryBig,
  List,
  MoreHorizontal,
  Plus,
  Settings2,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { type Props, useStudio } from "../host/studio";
import type { Summary, Desk } from "../host/protocol";
import { humanDate, number } from "../host/text";
import { Cover, Empty, IconButton, ImportButton, Menu, MenuItem } from "./ui";

export function BookMenu({ studio, book }: Props & { book: Summary }) {
  return (
    <Menu
      label={"管理《" + book.details.title + "》"}
      trigger={<MoreHorizontal size={19} />}
    >
      {book.trashed ? (
        <>
          <MenuItem icon={ArchiveRestore} onClick={() => studio.recycle(book)}>
            恢复作品
          </MenuItem>
          <MenuItem icon={Trash2} danger onClick={() => studio.erase(book)}>
            永久删除
          </MenuItem>
        </>
      ) : (
        <>
          <MenuItem icon={BookOpen} onClick={() => void studio.open(book.id)}>
            打开作品
          </MenuItem>
          <MenuItem
            icon={Settings2}
            onClick={() => studio.show({ type: "details", book })}
          >
            作品信息
          </MenuItem>
          <MenuItem
            icon={History}
            onClick={() => void studio.go("history", book.id)}
          >
            创作轨迹
          </MenuItem>
          <MenuItem
            icon={Download}
            onClick={() => studio.show({ type: "export", book })}
          >
            导出作品
          </MenuItem>
          <hr />
          <MenuItem icon={Trash2} danger onClick={() => studio.recycle(book)}>
            移入回收站
          </MenuItem>
        </>
      )}
    </Menu>
  );
}
const actions = [
  ["write", "写正文", FilePenLine],
  ["outline", "大纲", ListTree],
  ["person", "人物", UsersRound],
  ["time", "时间线", Waypoints],
  ["history", "创作轨迹", History],
] as const;
export function useDesk(studio: Props["studio"], book?: Summary) {
  const [desk, setDesk] = useState<Desk>();
  const { busy } = useStudio(studio);
  useEffect(() => {
    // Leaving a chapter commits its last gestures before refreshing summaries.
    // Never render a transient, already-obsolete revision as a conflict.
    if (!book || busy) return;
    let mounted = true;
    void call("book.desk", { id: book.id, revision: book.revision })
      .then((data) => {
        if (mounted) setDesk(data);
      })
      .catch((e) => {
        if (!mounted || studio.get().page !== "library" || studio.get().busy)
          return;
        if (
          e instanceof RpcError &&
          (e.code === "conflict" || e.code === "missing")
        ) {
          void studio
            .refresh()
            .catch((err) => studio.toast(explain(err), true));
          return;
        }
        studio.toast(explain(e), true);
      });
    return () => {
      mounted = false;
    };
  }, [book, studio, busy]);
  return desk;
}
function DeskPage({ studio, book }: Props & { book?: Summary }) {
  const desk = useDesk(studio, book);
  const copy = book?.details.synopsis.trim() || desk?.excerpt;
  const info = (kind: (typeof actions)[number][0]) => {
    if (kind === "write") return book?.lastChapter ?? "第一章";
    if (kind === "history")
      return book?.recording === false ? "记录已关闭" : desk?.lastAction;
    return desk?.materials[kind];
  };
  const open = async (kind: (typeof actions)[number][0]) => {
    if (book) return studio.work(book.id, kind, desk?.materials[kind]);
    await studio.blank();
    if (!studio.get().project) return;
    if (kind === "history") studio.panel("history");
    else if (kind !== "write") studio.materials(kind);
  };
  return (
    <section className="hero open-book">
      <div className="book-leaf">
        <div className="leaf-art" />
        <div className="leaf-tools">
          <div className="leaf-tag">
            {book ? book.details.genre : "空白稿纸"}
            <i />
            {book ? number(book.words) + " 字" : "落笔后自动保存"}
          </div>
          {book && <BookMenu studio={studio} book={book} />}
        </div>
        <h1 title={book?.details.title}>
          {book?.details.title ?? "今天，写点什么？"}
        </h1>
        {book ? (
          <button
            className="leaf-synopsis"
            title="编辑书名与简介"
            onClick={() => studio.show({ type: "details", book })}
          >
            {copy || "添一段简介…"}
          </button>
        ) : (
          <p className="leaf-synopsis">
            从第一句话开始，或先理一理故事的脉络。
          </p>
        )}
        <div className="leaf-foot">
          {book && (
            <span>
              {book.chapters} 章　·　{humanDate(book.updatedAt)}
            </span>
          )}
        </div>
      </div>
      <nav className="desk-actions" aria-label="继续创作">
        {actions.map(([kind, label, Icon], i) => (
          <button
            className={i === 0 ? "desk-action primary" : "desk-action"}
            style={{ animationDelay: i * 36 + "ms" }}
            key={kind}
            onClick={() => void open(kind)}
            aria-label={label}
          >
            <span className="action-point">
              <Icon size={i === 0 ? 21 : 17} strokeWidth={1.65} />
            </span>
            <span className="action-name">{label}</span>
            <small>{info(kind)}</small>
            <ArrowRight size={17} className="action-arrow" />
          </button>
        ))}
      </nav>
    </section>
  );
}
function DeskBooks({ studio }: Props) {
  useStudio(studio);
  const recent = studio.recentBooks();
  const book = studio.deskBook();
  return (
    <>
      <div className="desk-date">
        <div className="desk-recent">
          <span>{recent.length ? "近作" : "书桌"}</span>
          {recent.length > 1 &&
            recent.map((b) => (
              <button
                key={b.id}
                title={b.details.title}
                aria-pressed={book?.id === b.id}
                onClick={() => studio.update({ deskId: b.id })}
              >
                {b.details.title}
              </button>
            ))}
        </div>
        <time>
          {new Date().toLocaleDateString("zh-CN", {
            month: "long",
            day: "numeric",
            weekday: "long",
          })}
        </time>
      </div>
      <DeskPage key={book?.id} studio={studio} book={book} />
    </>
  );
}
export function Title({
  icon: Icon,
  children,
  count,
}: {
  icon?: LucideIcon;
  children: string;
  count?: number;
}) {
  return (
    <h2 className="section-title">
      {Icon && <Icon size={21} />}
      {children}
      {count !== undefined && <span>{count}</span>}
    </h2>
  );
}
export function Row({ studio, book }: Props & { book: Summary }) {
  return (
    <div className="book-row">
      <button
        className="book-main"
        disabled={book.trashed}
        onClick={() => void studio.open(book.id)}
      >
        <Cover details={book.details} mini />
        <div className="row-name">
          <strong>
            {book.details.title}
            {book.origin === "sample" && <span className="sample">示例</span>}
          </strong>
          <small>{book.lastChapter}</small>
        </div>
        <span className="row-genre">{book.details.genre}</span>
        <span>{number(book.words)} 字</span>
        <span className="row-date">{humanDate(book.updatedAt)}</span>
      </button>
      {book.trashed && (
        <button className="btn small" onClick={() => studio.recycle(book)}>
          恢复
        </button>
      )}
      <BookMenu studio={studio} book={book} />
    </div>
  );
}
function BookTile({ studio, book }: Props & { book: Summary }) {
  return (
    <article className="book-tile">
      <button
        className="tile-click"
        onClick={() => void studio.open(book.id)}
        aria-label={"打开《" + book.details.title + "》"}
      >
        <Cover details={book.details} />
        <div className="tile-label">
          <strong title={book.details.title}>{book.details.title}</strong>
          {book.origin === "sample" && <span className="sample">示例</span>}
        </div>
        <div className="tile-meta">
          {book.details.genre}
          <span>·</span>
          {number(book.words)} 字
        </div>
      </button>
      <BookMenu studio={studio} book={book} />
    </article>
  );
}
const sorts = ["最近编辑", "作品名称", "字数最多"];
export function Library({
  studio,
  compact = false,
}: Props & { compact?: boolean }) {
  const { books, prefs, page } = useStudio(studio);
  const [sort, setSort] = useState(0);
  const list = books.filter((b) => b.trashed === (page === "trash"));
  const [expanded, expand] = useState(false);
  const grid = !compact && prefs.mode === "shelf";
  if (sort === 1)
    list.sort((a, b) =>
      a.details.title.localeCompare(b.details.title, "zh-CN"),
    );
  if (sort === 2) list.sort((a, b) => b.words - a.words);
  if (page === "trash")
    return (
      <section className="secondary-page">
        <div className="section-heading">
          <Title count={list.length}>回收站</Title>
        </div>
        {list.length === 0 ? (
          <Empty
            icon={Trash2}
            title="回收站是空的"
            info="移入这里的作品可以随时恢复。"
          />
        ) : (
          <div className="book-list">
            {list.map((book) => (
              <Row key={book.id} book={book} studio={studio} />
            ))}
          </div>
        )}
      </section>
    );
  return (
    <section className="library">
      {page !== "shelf" && <DeskBooks studio={studio} />}
      <section className="shelf-drawer">
        <div className="shelf-rail">
          {page === "shelf" ? (
            <button
              className="btn small"
              onClick={() => void studio.go("library")}
            >
              返回书房
            </button>
          ) : (
            <button
              className="shelf-toggle"
              aria-expanded={expanded}
              aria-controls="all-books"
              onClick={() => expand(!expanded)}
            >
              <LibraryBig size={17} />
              全部作品 <small>{list.length}</small>
              <ChevronDown size={15} />
            </button>
          )}
          <span className="spacer" />
          <ImportButton studio={studio} className="btn small" />
          <button
            className="btn small"
            onClick={() => studio.show({ type: "create" })}
          >
            <Plus size={16} />
            新建作品
          </button>
        </div>
        {(expanded || page === "shelf") && (
          <div id="all-books">
            <div className="section-heading library-heading">
              <Title count={list.filter((b) => b.origin !== "sample").length}>
                我的作品
              </Title>
              <div className="heading-actions">
                <Menu
                  label="作品排序"
                  className="sort-button"
                  trigger={
                    <>
                      <ArrowDownWideNarrow size={16} />
                      <span>{sorts[sort]}</span>
                      <ChevronDown size={14} />
                    </>
                  }
                >
                  {sorts.map((s, i) => (
                    <MenuItem
                      key={s}
                      active={sort === i}
                      onClick={() => setSort(i)}
                    >
                      {s}
                    </MenuItem>
                  ))}
                </Menu>
                {!compact && (
                  <>
                    <span className="divider" />
                    <div className="segmented">
                      <IconButton
                        icon={LayoutGrid}
                        label="封面视图"
                        size={16}
                        aria-pressed={grid}
                        onClick={() => studio.preferences({ mode: "shelf" })}
                      />
                      <IconButton
                        icon={List}
                        label="列表视图"
                        size={18}
                        aria-pressed={!grid}
                        onClick={() => studio.preferences({ mode: "list" })}
                      />
                    </div>
                  </>
                )}
              </div>
            </div>
            {grid ? (
              <div className="shelf">
                {list.map((book) => (
                  <BookTile key={book.id} studio={studio} book={book} />
                ))}
              </div>
            ) : list.length ? (
              <div className="book-list">
                {list.map((book) => (
                  <Row key={book.id} studio={studio} book={book} />
                ))}
              </div>
            ) : (
              <Empty
                icon={BookOpen}
                title="书架上还没有作品"
                info="新建一部作品，或从本地导入文稿。"
              />
            )}
          </div>
        )}
      </section>
    </section>
  );
}

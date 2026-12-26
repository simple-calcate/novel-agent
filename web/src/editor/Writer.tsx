import {
  memo,
  useLayoutEffect,
  useEffect,
  useSyncExternalStore,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  AlignJustify,
  ArrowDown,
  CornerUpLeft,
  Copy,
  Eye,
  Library,
  ArrowUp,
  BookOpen,
  Bookmark,
  CircleHelp,
  Download,
  FilePenLine,
  Focus,
  History,
  Layers,
  Lightbulb,
  Minimize2,
  PanelLeft,
  PencilLine,
  Plus,
  Redo2,
  Search,
  Settings,
  Settings2,
  Sparkle,
  MessageSquareText,
  Text,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import type { Chapter } from "../host/protocol";
import { type Props, useMetrics, useStudio } from "../host/studio";
import { number } from "../host/text";
import {
  Cover,
  IconButton,
  Menu,
  MenuItem,
  SaveStatus,
  ThemeButton,
  ImportButton,
} from "../shared/ui";
import { CardPanel, Timeline } from "../shared/Notebook";
import "./writer.css";
import { prose, definition } from "./notation";

const ChapterRow = memo(function ChapterRow({
  studio,
  chapter,
  index,
  length,
  active,
  position,
  count,
}: Props & {
  chapter: Chapter;
  index: number;
  length: number;
  active: boolean;
  position: number;
  count: number;
}) {
  const move = (at: number) =>
    studio.act({ type: "move", chapter: chapter.id, index: at });
  return (
    <div
      className={"chapter-row" + (active ? " current" : "")}
      role="listitem"
      aria-setsize={count}
      aria-posinset={position + 1}
    >
      <button
        aria-current={active ? "page" : undefined}
        title={chapter.title}
        onClick={() =>
          active
            ? studio.buffer.focus()
            : studio.act({ type: "visit", chapter: chapter.id })
        }
      >
        <span className="chapter-no">{String(index + 1).padStart(2, "0")}</span>
        <span className="chapter-label">{chapter.title}</span>
      </button>
      <Menu label={"管理章节 " + chapter.title}>
        <MenuItem
          icon={PencilLine}
          onClick={() => studio.show({ type: "chapter", chapter })}
        >
          重命名
        </MenuItem>
        <MenuItem
          icon={ArrowUp}
          disabled={index === 0}
          onClick={() => void move(index - 1)}
        >
          上移
        </MenuItem>
        <MenuItem
          icon={ArrowDown}
          disabled={index === length - 1}
          onClick={() => void move(index + 1)}
        >
          下移
        </MenuItem>
        <hr />
        <MenuItem
          icon={Trash2}
          disabled={length <= 1}
          danger
          onClick={() => studio.confirmRemove(chapter)}
        >
          删除章节
        </MenuItem>
      </Menu>
    </div>
  );
});

// Each row occupies exactly one stride, including the gap. Keep the scroll
// height of the entire list without mounting thousands of menus and buttons.
const stride = 45;
const overscan = 6;
const ChapterList = memo(function ChapterList({
  studio,
  chapters,
  active,
  query,
}: Props & {
  chapters: Chapter[];
  active: string;
  query: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const pending = useRef<number | null>(null);
  const [range, setRange] = useState({ first: 0, visible: 16 });
  const indices = useMemo(() => {
    const items: number[] = [];
    for (let i = 0; i < chapters.length; i++) {
      if (!query || chapters[i].title.toLowerCase().includes(query))
        items.push(i);
    }
    return items;
  }, [query, chapters]);
  const current = indices.findIndex((i) => chapters[i].id === active);
  const measure = () => {
    const box = list.current;
    if (!box) return;
    const first = Math.floor(box.scrollTop / stride),
      visible = Math.max(1, Math.ceil(box.clientHeight / stride) + 1);
    setRange((prev) =>
      first === prev.first && visible === prev.visible
        ? prev
        : { first, visible },
    );
  };
  const reveal = (row: number) => {
    const box = list.current;
    if (!box) return;
    const start = row * stride;
    if (row < 0) box.scrollTop = 0;
    else if (
      start < box.scrollTop ||
      start + stride > box.scrollTop + box.clientHeight
    ) {
      box.scrollTop = Math.max(0, start - (box.clientHeight - stride) / 2);
    }
    measure();
  };
  useLayoutEffect(() => {
    const observer = new ResizeObserver(measure);
    observer.observe(list.current!);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    pending.current = null;
    reveal(current);
  }, [active, current, query]);
  const focusRow = (index: number) => {
    const button = list.current?.querySelector<HTMLButtonElement>(
      '[aria-posinset="' + (index + 1) + '"]>button:first-child',
    );
    if (button) {
      button.focus({ preventScroll: true });
      pending.current = null;
    }
  };
  useLayoutEffect(() => {
    if (pending.current !== null) focusRow(pending.current);
  }, [range]);
  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.defaultPrevented
    )
      return;
    const button = event.target as HTMLElement;
    if (!button.matches(".chapter-row>button:first-child")) return;
    const i = Number(button.parentElement?.getAttribute("aria-posinset")) - 1;
    const targets: Record<string, number> = {
      ArrowUp: i - 1,
      ArrowDown: i + 1,
      Home: 0,
      End: indices.length - 1,
      PageUp: i - range.visible + 2,
      PageDown: i + range.visible - 2,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    const target = Math.max(
      0,
      Math.min(indices.length - 1, targets[event.key]),
    );
    event.preventDefault();
    pending.current = target;
    reveal(target);
    focusRow(target);
  };
  const start = Math.min(
    Math.max(0, range.first - overscan),
    Math.max(0, indices.length - range.visible - 2 * overscan),
  );
  const end = Math.min(indices.length, start + range.visible + 2 * overscan);
  return (
    <div
      className="chapter-list"
      ref={list}
      onScroll={measure}
      onKeyDown={moveFocus}
    >
      {indices.length ? (
        <div
          role="list"
          aria-label="章节目录"
          className="chapter-window"
          style={
            {
              "--chapter-stride": stride + "px",
              paddingTop: start * stride,
              paddingBottom: (indices.length - end) * stride,
            } as CSSProperties
          }
        >
          {indices.slice(start, end).map((index, offset) => {
            const chapter = chapters[index];
            return (
              <ChapterRow
                key={chapter.id}
                studio={studio}
                chapter={chapter}
                active={active === chapter.id}
                index={index}
                length={chapters.length}
                position={start + offset}
                count={indices.length}
              />
            );
          })}
        </div>
      ) : (
        <p className="tip">没有匹配的章名。</p>
      )}
    </div>
  );
});
export function ChapterPanel({ studio }: Props) {
  const { project } = useStudio(studio);
  const [filter, set] = useState("");
  const refs = studio.buffer.references;
  const notes = useSyncExternalStore(refs.subscribe, refs.notes);
  const outlines = useMemo(
    () => notes.filter((n) => definition(n.text)?.kind === "outline").length,
    [notes],
  );
  const [search, toggle] = useState(false);
  if (!project) return null;
  const { details, chapters, active } = project.doc;
  const total = chapters.reduce((n, c) => n + c.words, 0);
  const query = filter.toLowerCase();
  return (
    <section className="chapter-panel">
      <button
        className="written-book"
        onClick={() => studio.show({ type: "details", book: project })}
        title="作品信息"
      >
        <Cover details={details} mini />
        <span>
          <strong>{details.title}</strong>
          <small>
            {details.genre}　{number(total)} 字
          </small>
        </span>
        <Settings2 size={15} />
      </button>
      <div className="chapter-summary">
        <span>章节目录</span>
        <small>{chapters.length}</small>
        <span className="spacer" />
        <IconButton
          icon={Search}
          label="筛选章节"
          size={15}
          onClick={() => {
            set("");
            toggle(!search);
          }}
        />
        <IconButton
          icon={Plus}
          label="新建章节"
          size={18}
          onClick={() => studio.show({ type: "chapter" })}
        />
      </div>
      {search && (
        <input
          className="field"
          aria-label="按章名筛选"
          placeholder="输入章名"
          value={filter}
          onChange={(e) => set(e.target.value)}
          autoFocus
        />
      )}
      <ChapterList
        studio={studio}
        chapters={chapters}
        active={active}
        query={query}
      />
      <button
        className="outline-button"
        onClick={() => {
          studio.update({ activeCategory: "outline" });
          studio.panel("cards");
        }}
      >
        <AlignJustify size={16} />
        章节大纲
        <span className="spacer" />
        {outlines +
          project.doc.cards.filter((c) => c.category === "outline").length}
      </button>
    </section>
  );
}
function TitleEdit({
  studio,
  title,
  chapter,
  readOnly,
}: Props & { title: string; chapter?: string; readOnly?: boolean }) {
  const [editing, set] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const closed = useRef(false);
  useLayoutEffect(() => {
    if (!editing) return;
    ref.current?.focus({ preventScroll: true });
    ref.current?.select();
  }, [editing]);
  const finish = (save: boolean, focus = false) => {
    if (closed.current) return;
    closed.current = true;
    if (save) studio.rename(ref.current?.value ?? "", chapter);
    set(false);
    if (focus) studio.buffer.focus();
  };
  if (editing)
    return (
      <input
        ref={ref}
        className={chapter ? "chapter-title-edit" : "book-title-edit"}
        defaultValue={title}
        aria-label={chapter ? "章节名称" : "作品名称"}
        maxLength={chapter ? 160 : 100}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" || e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            finish(e.key === "Enter", true);
          }
        }}
      />
    );
  return (
    <button
      className={chapter ? undefined : "book-crumb"}
      disabled={readOnly}
      title={chapter ? "修改章名" : "修改书名"}
      onClick={() => {
        closed.current = false;
        set(true);
      }}
    >
      {chapter ? <h1>{title}</h1> : <span>{title}</span>}
      <PencilLine size={chapter ? 18 : 13} />
    </button>
  );
}
export function TextSurface({ studio }: Props) {
  const { project, focus, reading } = useStudio(studio);
  const fresh = !!project && !project.revision && !studio.dirty && !focus;
  const reader = useRef<HTMLDivElement>(null);
  const wasReading = useRef(!!reading);
  const ref = useRef<HTMLDivElement>(null);
  const [proofScroll, setProofScroll] = useState<HTMLElement>();
  const current = project?.doc.chapters.find(
    (c) => c.id === project.doc.active,
  );
  useLayoutEffect(() => {
    if (ref.current) return studio.buffer.attach(ref.current);
  }, [studio, !!current]);
  useLayoutEffect(() => {
    const resume = wasReading.current && !reading;
    wasReading.current = !!reading;
    if (resume) studio.resumeEditor();
    if (!reading || !reader.current) return;
    const proof = studio.buffer.preview(reader.current, (pos) =>
      studio.editAt(pos),
    );
    setProofScroll(proof.scrollDOM);
    return () => {
      setProofScroll(undefined);
      proof.destroy();
    };
  }, [studio, reading]);
  const scroller = reading ? proofScroll : studio.buffer.view?.scrollDOM;
  useLayoutEffect(() => {
    const heading = scroller?.querySelector<HTMLElement>(".chapter-heading");
    if (!scroller || !heading || !ref.current?.parentElement) return;
    const surface = ref.current.parentElement;
    // Only change the small breadcrumb when the large heading leaves the page.
    let height = heading.offsetHeight;
    const sync = () => {
      const pastHeading = height > 0 && scroller.scrollTop >= height;
      if (pastHeading !== surface.hasAttribute("data-in-chapter"))
        surface.toggleAttribute("data-in-chapter", pastHeading);
    };
    const observer = new ResizeObserver(() => {
      height = heading.offsetHeight;
      sync();
    });
    sync();
    observer.observe(heading);
    scroller.addEventListener("scroll", sync, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", sync);
      observer.disconnect();
    };
  }, [scroller, current?.id]);
  if (!current) return null;
  return (
    <div className={"text-surface" + (fresh ? " fresh" : "")}>
      {!reading && <div className="welcome-art" aria-hidden />}
      {/* Keep the heading outside editable text, inside the same scrollport. */}
      {scroller &&
        createPortal(
          <div className="chapter-heading">
            <TitleEdit
              studio={studio}
              key={current.id}
              chapter={current.id}
              title={current.title}
              readOnly={reading}
            />
          </div>,
          scroller,
        )}
      <div
        className="editor-mount"
        ref={ref}
        inert={reading}
        style={
          reading
            ? { position: "absolute", inset: 0, visibility: "hidden" }
            : undefined
        }
      />
      {reading && <section className="editor-mount clean-sheet" ref={reader} />}
      {fresh && !reading && (
        <div className="first-help">
          <ImportButton studio={studio} className="entry-link" />
          <span className="divider" />
          <button
            className="entry-link"
            onClick={() => studio.show({ type: "guide" })}
          >
            <CircleHelp size={16} />
            写作指南
          </button>
        </div>
      )}
    </div>
  );
}
export function EditingTools({ studio }: Props) {
  const { canUndo, canRedo } = useMetrics(studio);
  return (
    <>
      <IconButton
        icon={Undo2}
        label="撤销 (Ctrl Z)"
        disabled={!canUndo}
        onClick={() => studio.buffer.undo()}
      />
      <IconButton
        icon={Redo2}
        label="重做 (Ctrl Shift Z)"
        disabled={!canRedo}
        onClick={() => studio.buffer.redo()}
      />
      <span className="divider" />
      <IconButton
        icon={Text}
        label="文字排版"
        onClick={() => studio.show({ type: "settings", tab: "writing" })}
      />
      <Menu label="插入模板" trigger={<Sparkle size={17} />}>
        <div className="menu-label">在光标处插入</div>
        {studio.boot.plan.contributions.snippets.map((s) => (
          <MenuItem key={s.title} onClick={() => studio.buffer.insert(s.body)}>
            {s.title}
          </MenuItem>
        ))}
      </Menu>
      <IconButton
        icon={Search}
        label={studio.commandTitle("查找与替换", "find")}
        onClick={() => studio.buffer.find()}
      />
    </>
  );
}
export function MoreTools({ studio }: Props) {
  const { project } = useStudio(studio);
  if (!project) return null;
  return (
    <Menu label="更多写作选项">
      <MenuItem icon={MessageSquareText} onClick={() => studio.assistant(true)}>
        写作助手　{studio.keyLabel("assistant")}
      </MenuItem>
      <MenuItem icon={Eye} onClick={() => studio.read()}>
        只看正文　{studio.keyLabel("preview")}
      </MenuItem>
      <MenuItem icon={Search} onClick={() => studio.buffer.find()}>
        查找与替换　{studio.keyLabel("find")}
      </MenuItem>
      <MenuItem
        icon={Text}
        onClick={() => studio.show({ type: "settings", tab: "writing" })}
      >
        文字排版
      </MenuItem>
      <hr />
      <MenuItem
        icon={BookOpen}
        onClick={() => studio.show({ type: "details", book: project })}
      >
        作品信息
      </MenuItem>
      <MenuItem icon={Plus} onClick={() => studio.nextChapter()}>
        直接续写下一章　{studio.keyLabel("next")}
      </MenuItem>
      <MenuItem
        icon={FilePenLine}
        onClick={() => studio.show({ type: "chapter" })}
      >
        新建章节
      </MenuItem>
      <MenuItem icon={MessageSquareText} onClick={() => studio.comment()}>
        另起一段思路　{studio.keyLabel("thought")}
      </MenuItem>
      {project.recording && (
        <MenuItem
          icon={Bookmark}
          onClick={() => studio.show({ type: "checkpoint" })}
        >
          标记版本
        </MenuItem>
      )}
      <MenuItem
        icon={Download}
        onClick={() => studio.show({ type: "export", book: project })}
      >
        导出
      </MenuItem>
      <hr />
      <MenuItem icon={Library} onClick={() => void studio.go("library")}>
        书房
      </MenuItem>
      <MenuItem icon={Plus} onClick={() => void studio.blank()}>
        空白稿纸　{studio.keyLabel("blank")}
      </MenuItem>
      <MenuItem icon={Layers} onClick={() => studio.switchView()}>
        切换界面
      </MenuItem>
      <MenuItem
        icon={Settings}
        onClick={() => studio.show({ type: "settings" })}
      >
        设置
      </MenuItem>
      <MenuItem icon={CircleHelp} onClick={() => studio.show({ type: "help" })}>
        快捷键
      </MenuItem>
    </Menu>
  );
}
export function WriterStatus({ studio }: Props) {
  const { project, prefs, growth } = useStudio(studio);
  const { words, selected, line, inComment } = useMetrics(studio);
  const thoughtSelected =
    selected === 0 &&
    inComment &&
    studio.buffer.view?.state.selection.main.empty === false;
  const usedNote = useRef(false);
  useEffect(() => {
    if (!prefs.writingHint) {
      usedNote.current = false;
      return;
    }
    if (inComment) usedNote.current = true;
    else if (usedNote.current) studio.preferences({ writingHint: false });
  }, [studio, prefs.writingHint, inComment]);
  const otherWords = useMemo(
    () =>
      project?.doc.chapters.reduce(
        (n, c) => n + (c.id === project.doc.active ? 0 : c.words),
        0,
      ) ?? 0,
    [project?.doc],
  );
  if (!project) return null;
  const goal = project.doc.details.goal;
  const total = otherWords + words;
  return (
    <footer className="writer-status">
      <button
        className="writing-kind"
        aria-pressed={inComment}
        title={studio.commandTitle(
          "切换本段为" + (inComment ? "正文" : "思路"),
          "convert",
        )}
        onClick={() => {
          studio.buffer.toggleComment();
          studio.buffer.focus();
        }}
      >
        {inComment ? "思路" : "正文"}
      </button>
      <span>本章 {number(words)} 字</span>
      {growth?.enabled && (
        <button
          className="today-written optional"
          title="查看成长记录"
          onClick={() => studio.show({ type: "growth" })}
        >
          今日{" "}
          {number(
            growth.days.at(-1)?.day === growth.today
              ? growth.days.at(-1)!.words
              : 0,
          )}{" "}
          字
        </button>
      )}
      {selected > 0 || thoughtSelected ? (
        <>
          <span>
            {thoughtSelected ? "已选思路" : "已选 " + number(selected) + " 字"}
          </span>
          <button
            className="ask-selection"
            title="预览后向小鹭提问"
            onClick={() =>
              studio.askAbout(
                thoughtSelected ? "讨论思路" : "讨论选文",
                thoughtSelected
                  ? "这条思路可以怎样写进故事？请给我两个不同的方向。"
                  : "这段读起来顺吗？请给两条具体修改建议。",
                true,
              )
            }
          >
            <MessageSquareText size={13} />
            问小鹭
          </button>
        </>
      ) : (
        <span className="optional">第 {line} 段</span>
      )}
      <button
        className="optional"
        title="调整全书字数目标"
        onClick={() => studio.show({ type: "details", book: project })}
      >
        {goal > 0 && (
          <i
            className="goal"
            style={
              {
                "--percent": Math.min(100, (100 * total) / goal) + "%",
              } as CSSProperties
            }
          />
        )}
        全书 {number(total)}
        {goal > 0 ? " / " + number(goal) : ""} 字
      </button>
      <span className="spacer" />
      {studio.get().returnTo ? (
        <button
          className="return-to"
          title={studio.commandTitle("回到落笔处", "back")}
          onClick={() => void studio.back()}
        >
          <CornerUpLeft size={15} />
          回到落笔处
        </button>
      ) : (
        prefs.writingHint && (
          <>
            <span className="writing-hint">
              {inComment ? (
                <button onClick={() => studio.buffer.paragraph(true)}>
                  {prefs.paragraphMode === "think"
                    ? "回车继续思路"
                    : "回车写正文"}
                  　<kbd>{studio.keyLabel("prose")}</kbd> 写正文
                </button>
              ) : (
                <button onClick={() => studio.comment()}>
                  {prefs.paragraphMode === "think"
                    ? "回车写思路"
                    : "随手写思路"}
                  　
                  <kbd>
                    {prefs.paragraphMode === "think"
                      ? studio.keyLabel("prose")
                      : studio.keyLabel("thought")}
                  </kbd>
                  {prefs.paragraphMode === "think" ? " 续正文" : ""}
                </button>
              )}
              <button
                aria-label="不再显示写作提示"
                onClick={() => studio.preferences({ writingHint: false })}
              >
                <X size={13} />
              </button>
            </span>
            <span className="spacer extra-space" />
          </>
        )
      )}
      <button
        className="record-button"
        onClick={() => studio.confirmTracking(project)}
        title="轨迹记录选项"
      >
        <i className={"dot" + (project.recording ? "" : " off")} />
        {project.recording ? "轨迹记录中" : "记录已关闭"}
      </button>
      <SaveStatus studio={studio} />
    </footer>
  );
}
export function SideTools({
  studio,
  drawer = false,
}: Props & { drawer?: boolean }) {
  const { project, panel } = useStudio(studio);
  if (panel === "none" || !project) return null;
  return (
    <>
      {(drawer || panel === "chapters") && (
        <button
          className="scrim"
          aria-label="关闭侧栏"
          onClick={() => studio.panel("none")}
        />
      )}
      <aside
        className={
          "write-panel" +
          (drawer || panel === "chapters" ? " drawer" : "") +
          (panel === "chapters" ? " chapter-drawer" : "")
        }
      >
        <header>
          <strong>
            {panel === "chapters"
              ? "作品目录"
              : panel === "cards"
                ? "作品素材"
                : "创作轨迹"}
          </strong>
          <IconButton
            icon={X}
            label="收起面板"
            size={16}
            onClick={() => studio.panel("none")}
          />
        </header>
        {panel === "chapters" ? (
          <ChapterPanel studio={studio} />
        ) : panel === "cards" ? (
          <CardPanel studio={studio} />
        ) : (
          <Timeline studio={studio} book={project} compact />
        )}
      </aside>
    </>
  );
}
export function LeaveFocus({ studio }: Props) {
  return (
    <button
      className="leave-focus btn small"
      onClick={() => studio.toggleFocus()}
    >
      <Minimize2 size={15} />
      退出专注 <kbd>Esc</kbd>
    </button>
  );
}
export function ReadingHeader({ studio }: Props) {
  const { project } = useStudio(studio);
  const copy = async () => {
    const text = prose(studio.buffer.text);
    if (!text) {
      studio.toast("本章还没有正文");
      return;
    }
    try {
      if (navigator.clipboard?.writeText)
        await navigator.clipboard.writeText(text);
      else {
        const field = document.createElement("textarea");
        field.value = text;
        field.style.cssText = "position:fixed;left:-200vw;top:0";
        document.body.append(field);
        try {
          field.select();
          if (!document.execCommand("copy")) throw Error("copy");
        } finally {
          field.remove();
        }
      }
      studio.gesture("copyProse");
      studio.toast("已复制本章正文");
    } catch {
      studio.toast("无法访问剪贴板，请选中正文手动复制。", true);
    }
  };
  return (
    <header className="writer-top reading-top">
      <button className="btn small" onClick={() => studio.read()}>
        <PencilLine size={16} />
        继续写作 <kbd>Esc</kbd>
      </button>
      <span className="spacer" />
      <span className="reader-label">
        只看正文 <small>双击原句可回到文中修改</small>
      </span>
      <span className="spacer" />
      <button className="btn small" onClick={() => void copy()}>
        <Copy size={16} />
        复制本章
      </button>
      <button
        className="btn small"
        onClick={() => studio.show({ type: "export", book: project! })}
      >
        <Download size={16} />
        导出
      </button>
    </header>
  );
}
export function Writer({ studio }: Props) {
  const { project, prefs, panel, focus, reading } = useStudio(studio);
  if (!project) return null;
  const chapterName = project.doc.chapters.find(
    (c) => c.id === project.doc.active,
  )?.title;
  const toggle = () =>
    window.matchMedia("(max-width: 830px)").matches
      ? studio.togglePanel("chapters")
      : studio.preferences({ sidebar: !prefs.sidebar });
  return (
    <div className={"writer" + (focus ? " focusing" : "")}>
      {reading ? (
        <ReadingHeader studio={studio} />
      ) : (
        !focus && (
          <header className="writer-top">
            <button
              className="to-library"
              onClick={() => void studio.go("library")}
              aria-label="返回书房"
              title="返回书房"
            >
              <img width={27} height={27} src="/mark.svg" alt="" />
              <span>书房</span>
            </button>
            <span className="divider" />
            <IconButton icon={PanelLeft} label="切换目录" onClick={toggle} />
            <TitleEdit
              studio={studio}
              key={project.doc.id}
              title={project.doc.details.title}
            />
            {project.doc.origin === "sample" && (
              <span className="sample">示例</span>
            )}
            <button
              className="chapter-path"
              title={"回到章首 · " + chapterName}
              onClick={() => void studio.jump(project.doc.active, 0)}
            >
              <span>{chapterName}</span>
            </button>
            <span className="spacer" />
            <IconButton
              icon={Search}
              label={studio.commandTitle("全局搜索", "search")}
              onClick={() => studio.show({ type: "search" })}
            />
            <IconButton
              icon={Eye}
              label={studio.commandTitle("只看正文", "preview")}
              onClick={() => studio.read()}
            />
            <IconButton
              icon={Focus}
              label={studio.commandTitle("专注写作", "focus")}
              onClick={() => studio.toggleFocus()}
            />
            <IconButton
              icon={History}
              label="创作轨迹"
              aria-pressed={panel === "history"}
              onClick={() => studio.togglePanel("history")}
            />
            <button
              className={"cards-toggle" + (panel === "cards" ? " active" : "")}
              title="作品素材"
              aria-label="作品素材"
              onClick={() => {
                studio.update({ activeCategory: "" });
                studio.togglePanel("cards");
              }}
            >
              <Lightbulb size={18} />
              <span>素材</span>
            </button>
            <span className="divider" />
            <IconButton
              icon={Layers}
              label="切换界面"
              className="writer-switch"
              onClick={() => studio.switchView()}
            />
            <ThemeButton studio={studio} />
            <MoreTools studio={studio} />
          </header>
        )
      )}
      <div className="writing-area">
        {prefs.sidebar && !focus && !reading && (
          <aside className="chapter-side">
            <ChapterPanel studio={studio} />
          </aside>
        )}
        <main className="manuscript">
          <TextSurface studio={studio} />
        </main>
        {!reading && !focus && <SideTools studio={studio} />}
      </div>
      {reading ? null : !focus ? (
        <WriterStatus studio={studio} />
      ) : (
        <LeaveFocus studio={studio} />
      )}
    </div>
  );
}

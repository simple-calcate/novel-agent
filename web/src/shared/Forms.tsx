import { useState, type FormEvent } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  FileText,
  LockKeyhole,
  Quote,
  Trash2,
} from "lucide-react";
import {
  type Props,
  type BookRef,
  type Imported,
  useStudio,
} from "../host/studio";
import type { Anchor, Card, Chapter, Details } from "../host/protocol";
import { newId } from "../host/queue";
import { number } from "../host/text";
import { TrainingForm } from "./TrainingForm";
import { Cover, covers, Dialog, Footer, IconButton, SwitchControl } from "./ui";

const genres = [
  "东方奇幻",
  "科幻",
  "悬疑",
  "都市",
  "历史",
  "言情",
  "武侠",
  "青春成长",
  "其他",
];
export function BookForm({
  studio,
  book,
  imported,
}: Props & { book?: BookRef; imported?: Imported }) {
  const [d, set] = useState<Details>(() =>
    book
      ? ("doc" in book ? book.doc : book).details
      : {
          cover: "ink",
          genre: "东方奇幻",
          goal: 0,
          synopsis: "",
          ...imported?.backup?.snapshot.doc.details,
          title: imported?.title ?? "",
        },
  );
  const [recording, toggle] = useState(
    !imported && studio.get().prefs.recordNewBooks,
  );
  const field = (patch: Partial<Details>) =>
    set((prev) => ({ ...prev, ...patch }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!d.title.trim() || !d.genre.trim()) return;
    void studio.guard(async () => {
      const details = { ...d, title: d.title.trim(), genre: d.genre.trim() };
      if (book) {
        await studio.change({ type: "describe", details }, book);
        studio.close();
        studio.toast("作品信息已保存");
      } else
        await studio.create(
          {
            details,
            recording,
            origin: imported ? "imported" : "original",
            chapters: imported?.chapters ?? [{ title: "第一章", body: "" }],
          },
          imported?.backup,
        );
    });
  };
  return (
    <Dialog
      studio={studio}
      title={book ? "作品信息" : imported ? "导入文稿" : "新建作品"}
      className="book-form"
    >
      <form onSubmit={submit}>
        <div className="dialog-body">
          {imported && (
            <p className="info-box">
              <FileText size={17} />
              {imported.backup
                ? "备份包含 " +
                  imported.backup.snapshot.doc.chapters.length +
                  " 章和 " +
                  imported.backup.snapshot.doc.cards.length +
                  " 份素材，将另存为新作品。"
                : "已识别 " +
                  number(imported.chapters.length) +
                  " 章，导入后可在目录中调整。"}
            </p>
          )}
          <div className="book-preview">
            <Cover details={{ ...d, title: d.title.trim() || "未命名" }} />
            <div className="book-fields">
              <label>
                <span>作品名称</span>
                <input
                  className="field"
                  data-first
                  required
                  maxLength={100}
                  value={d.title}
                  onChange={(e) => field({ title: e.target.value })}
                  placeholder="给故事起个名字"
                />
              </label>
              <label>
                <span>作品类型</span>
                <input
                  className="field"
                  required
                  list="genres"
                  value={d.genre}
                  onFocus={(e) => e.target.select()}
                  maxLength={30}
                  onChange={(e) => field({ genre: e.target.value })}
                  placeholder="选择或输入类型"
                />
                <datalist id="genres">
                  {genres.map((v) => (
                    <option value={v} key={v} />
                  ))}
                </datalist>
              </label>
            </div>
          </div>
          <div className="cover-picker">
            <span>封面</span>
            {covers.map((c) => (
              <button
                type="button"
                title={c.name}
                aria-label={c.name + "封面"}
                key={c.id}
                aria-pressed={d.cover === c.id}
                onClick={() => field({ cover: c.id })}
              >
                <Cover details={{ cover: c.id, title: "" }} mini />
                {d.cover === c.id && <Check size={15} />}
              </button>
            ))}
          </div>
          <details className="more-details" open={book ? true : undefined}>
            <summary>
              作品简介与字数目标 <ChevronDown size={15} />
            </summary>
            <label>
              <span>作品简介</span>
              <textarea
                className="field"
                rows={3}
                maxLength={6000}
                value={d.synopsis}
                onChange={(e) => field({ synopsis: e.target.value })}
                placeholder="一个画面、一句话，或故事的梗概…"
              />
            </label>
            <label>
              <span>目标字数</span>
              <input
                className="field"
                type="number"
                min={0}
                max={100000000}
                step={1}
                placeholder="暂不设置"
                value={d.goal || ""}
                onChange={(e) => field({ goal: Number(e.target.value) })}
              />
            </label>
          </details>
          {!book && (
            <div className="choice-row">
              <div>
                <strong>保留创作轨迹</strong>
                <p>
                  {recording
                    ? "在本机保留初稿、编辑与选区操作、随文注释。可随时暂停或清除。"
                    : "仅保存当前文稿和素材。以后可在写作页开启记录。"}
                </p>
              </div>
              <SwitchControl
                on={recording}
                label="保留创作轨迹"
                onChange={() => toggle(!recording)}
              />
            </div>
          )}
        </div>
        <Footer
          studio={studio}
          text={book ? "保存修改" : imported ? "导入并打开" : "开始写作"}
          disabled={!d.title.trim() || !d.genre.trim()}
        />
      </form>
    </Dialog>
  );
}
export function TitleForm({
  studio,
  chapter,
  marker = false,
}: Props & { chapter?: Chapter; marker?: boolean }) {
  const { project } = useStudio(studio);
  const [title, set] = useState(chapter?.title ?? "");
  if (!project) return null;
  const defaultName = "第" + (project.doc.chapters.length + 1) + "章";
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (marker)
      void studio.act({
        type: "checkpoint",
        label: title.trim(),
        chapter: project.doc.active,
      });
    else if (chapter)
      void studio.act({
        type: "rename",
        chapter: chapter.id,
        title: title.trim(),
      });
    else
      void studio.act({
        type: "add",
        title: title.trim() || defaultName,
        id: newId(),
        body: "",
        after: project.doc.active,
      });
  };
  return (
    <Dialog
      studio={studio}
      title={marker ? "标记当前版本" : chapter ? "修改章名" : "新建章节"}
      className="small-dialog"
    >
      <form onSubmit={submit}>
        <div className="dialog-body">
          <label>
            <span>{marker ? "版本名称" : "章节名称"}</span>
            <input
              data-first
              className="field"
              maxLength={marker ? 100 : 160}
              value={title}
              onChange={(e) => set(e.target.value)}
              onFocus={(e) => e.target.select()}
              placeholder={marker ? "例如：揭晓真相之前" : defaultName}
              required={marker || !!chapter}
            />
          </label>
          <p className="tip">
            {marker
              ? "将在创作轨迹中保存一个可回看的标记。"
              : chapter
                ? "在目录和正文页同步更新。"
                : "新章节会插入当前章之后。"}
          </p>
        </div>
        <Footer
          studio={studio}
          text={marker ? "保存标记" : chapter ? "保存修改" : "创建章节"}
          disabled={(marker || !!chapter) && !title.trim()}
        />
      </form>
    </Dialog>
  );
}

export function CardForm({
  studio,
  card,
  category,
  anchor,
  target,
}: Props & {
  card?: Card;
  category?: string;
  anchor?: Anchor;
  target?: string;
}) {
  const { books, project } = useStudio(studio);
  const options = books.filter((b) => !b.trashed);
  const [id, choose] = useState(target ?? project?.doc.id ?? options[0]?.id);
  const [title, name] = useState(card?.title ?? "");
  const [content, write] = useState(card?.content ?? "");
  const [kind, select] = useState(card?.category ?? category ?? "idea");
  const [quote, link] = useState(card?.anchor ?? anchor);
  const [chapter, connect] = useState(
    card
      ? card.chapter
      : anchor?.event
        ? project?.doc.chapters.some((c) => c.id === anchor.chapter)
          ? anchor.chapter
          : null
        : project?.doc.active,
  );
  const p = project ?? options.find((b) => b.id === id);
  const groups = studio.boot.plan.contributions.cards;
  const group = groups.find((g) => g.id === kind);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!p || !content.trim()) return;
    void studio.guard(async () => {
      // Finish text operations first; a quote must reference the version it quotes.
      if (quote && project && !card) await studio.flush();
      const anchor =
        quote && project && !card && !quote.event
          ? {
              ...quote,
              revision: studio.get().project?.revision ?? quote.revision,
            }
          : quote;
      const next: Card = {
        id: card?.id ?? newId(),
        category: kind,
        title:
          title.trim() ||
          Array.from(content.trim().split("\n")[0]).slice(0, 34).join(""),
        content,
        chapter,
        anchor,
        updatedAt: Date.now(),
      };
      await studio.change({ type: "putCard", card: next }, p);
      studio.close();
      if (project && studio.get().activeCategory)
        studio.update({ activeCategory: kind });
      studio.toast("素材已保存");
    });
  };
  const remove = () =>
    studio.show({
      type: "confirm",
      title: "删除这份素材？",
      info: "素材将从当前作品中移除。已记录的历史版本不会改变。",
      button: "删除素材",
      danger: true,
      action: () => studio.change({ type: "deleteCard", id: card!.id }, p!),
    });
  return (
    <Dialog studio={studio} title={card ? "编辑素材" : "添加素材"}>
      {p ? (
        <form onSubmit={submit}>
          <div className="dialog-body">
            <div className="form-line">
              <label>
                <span>类型</span>
                <select
                  className="field"
                  value={kind}
                  onChange={(e) => select(e.target.value)}
                >
                  {!group && <option value={kind}>{kind}</option>}
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </label>
              {project ? (
                <label>
                  <span>关联范围</span>
                  <select
                    className="field"
                    value={chapter ?? ""}
                    onChange={(e) => connect(e.target.value || null)}
                  >
                    <option value="">整部作品</option>
                    {project.doc.chapters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label>
                  <span>所属作品</span>
                  <select
                    className="field"
                    disabled={!!card || !!quote?.event}
                    value={id}
                    onChange={(e) => choose(e.target.value)}
                  >
                    {options.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.details.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            {quote && (
              <blockquote className="quote">
                <Quote size={14} />
                <span>
                  {quote.event && (
                    <b>
                      回顾时补记 · 轨迹 #{quote.event}
                      <br />
                    </b>
                  )}
                  {quote.quote ||
                    (quote.event ? "关联当时的正文版本" : "关联当前光标位置")}
                </span>
                <button
                  type="button"
                  className="link"
                  onClick={() => link(undefined)}
                >
                  取消关联
                </button>
              </blockquote>
            )}
            <input
              className="field"
              aria-label="素材名称"
              maxLength={120}
              placeholder="标题（可留空，自动取首行）"
              value={title}
              onChange={(e) => name(e.target.value)}
            />
            <textarea
              data-first
              className="field"
              aria-label="素材内容"
              maxLength={30000}
              rows={7}
              required
              placeholder={group?.prompt ?? "写下内容…"}
              value={content}
              onChange={(e) => write(e.target.value)}
            />
            <p className="tip">
              <LockKeyhole size={14} /> 只保存在本机，默认不随轨迹导出。
            </p>
          </div>
          <Footer studio={studio} text="保存素材" disabled={!content.trim()}>
            {card && (
              <IconButton
                icon={Trash2}
                label="删除素材"
                className="danger"
                onClick={remove}
              />
            )}
            {!project && card && (
              <button
                type="button"
                className="link"
                onClick={() => void studio.open(id, card.chapter)}
              >
                前往作品 <ArrowRight size={14} />
              </button>
            )}
          </Footer>
        </form>
      ) : (
        <div className="dialog-body">
          <p>素材需要关联一部作品，请先创建作品。</p>
          <button
            className="btn primary"
            onClick={() => studio.show({ type: "create" })}
          >
            新建作品
          </button>
        </div>
      )}
    </Dialog>
  );
}
export function ExportForm({
  studio,
  book,
  format = "txt",
}: Props & { book: BookRef; format?: import("../host/bridge").FileFormat }) {
  const [training, chooseTraining] = useState(false);
  const [kind, pick] = useState(format);
  const [cards, include] = useState(false);
  const details = ("doc" in book ? book.doc : book).details;
  if (training)
    return (
      <TrainingForm
        studio={studio}
        book={book}
        back={() => chooseTraining(false)}
      />
    );
  const choices = [
    ["txt", "纯文本", "TXT", "只导出正文，自动略去随文思路。"],
    ["md", "Markdown", "MD", "只导出正文，保留书名和章名层级。"],
    [
      "json",
      "作品备份",
      "JSON",
      "保留稿件、随文注释和全部素材，不含轨迹。可重新导入。",
    ],
    [
      "activities",
      "创作轨迹",
      "JSONL",
      "按连续段落、查阅和使用工具的过程导出。",
    ],
    [
      "jsonl",
      "原始编辑记录",
      "JSONL",
      "按发生顺序逐行导出起始全文、编辑差异、选区和操作。",
    ],
  ] as const;
  return (
    <Dialog studio={studio} title="导出作品" sub={"《" + details.title + "》"}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void studio.guard(() => studio.export(book, kind, cards));
        }}
      >
        <div className="dialog-body">
          {choices.map(([id, label, suffix, info]) => (
            <button
              type="button"
              key={id}
              className="export-option"
              aria-pressed={kind === id}
              onClick={() => pick(id)}
            >
              <span>{suffix}</span>
              <div>
                <strong>{label}</strong>
                <p>{info}</p>
              </div>
              {id === kind && <Check size={18} />}
            </button>
          ))}
          <button
            type="button"
            className="export-option"
            onClick={() => chooseTraining(true)}
          >
            <span>JSONL</span>
            <div>
              <strong>训练候选</strong>
              <p>预览带上下文的编辑样本，思路可单独选择。</p>
            </div>
            <ArrowRight size={17} />
          </button>
          {(kind === "jsonl" || kind === "activities") && (
            <>
              <label className="check">
                <input
                  type="checkbox"
                  checked={cards}
                  onChange={(e) => include(e.target.checked)}
                />
                包含随文注释、素材和引用
              </label>
              <p className="tip">
                默认略去当时已标为注释的文字。曾作为正文写下的内容，即使后来删除或改成注释，仍可能出现在旧版本里。
              </p>
            </>
          )}
        </div>
        <Footer
          studio={studio}
          text={
            "导出 " + (kind === "activities" ? "JSONL" : kind.toUpperCase())
          }
        />
      </form>
    </Dialog>
  );
}

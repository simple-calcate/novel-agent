import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Info,
  ShieldCheck,
} from "lucide-react";
import { type Props, useStudio } from "../../host/studio";
import {
  call,
  copyPlain,
  explain,
  RpcError,
  safeName,
  saveText,
} from "../../host/bridge";
import type {
  Project,
  PublicationReceipt,
  PublicationStage,
  ChapterProof,
  ProofRequest,
  Typesetting,
} from "../../host/protocol";
import { number } from "../../host/text";
import { Empty, IconButton } from "../../shared/ui";
import {
  type Site,
  address,
  checks,
  formats,
  localTime,
  openWebsite,
  sites,
  stages,
} from "./destinations";
import { ChapterPicker } from "./ChapterPicker";
import "./publish.css";

type Context = Props & { fromEditor?: boolean };
type BookData = { project: Project; items: PublicationReceipt[] };
const markedTime = (value: number) =>
  new Date(value).toLocaleString("zh-CN", {
    hour12: false,
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

export default function Publication({ studio, fromEditor }: Context) {
  const { books, project } = useStudio(studio);
  const live = books.filter((b) => !b.trashed && b.origin !== "sample");
  const [refresh, reload] = useState(0);
  const [data, load] = useState<BookData>();
  const [error, fail] = useState("");
  const desk = studio.deskBook();
  const book = fromEditor
    ? project?.doc.id
    : desk && desk.origin !== "sample"
      ? desk.id
      : live[0]?.id;
  useEffect(() => {
    if (!book) return;
    let live = true;
    load(undefined);
    fail("");
    const read = async () => {
      if (fromEditor) await studio.flush();
      const current = studio.get().project;
      if (fromEditor && current?.doc.id === book && !current.revision) {
        if (live) load({ project: current, items: [] });
        return;
      }
      const [p, { items }] = await Promise.all([
        // The editor already owns the flushed directory, even for a 10,000
        // chapter manuscript. publication.prepare checks this exact revision.
        fromEditor && current?.doc.id === book
          ? current
          : call("book.open", { id: book }),
        call("publication.list", { id: book }),
      ]);
      if (live) load({ project: p, items });
    };
    void read().catch((e) => {
      if (live) fail(explain(e));
    });
    return () => {
      live = false;
    };
  }, [studio, book, fromEditor, refresh]);
  const dataReady = data?.project.doc.id === book ? data : undefined;
  return (
    <section
      className={fromEditor ? "handoff in-editor" : "secondary-page handoff"}
    >
      {fromEditor ? (
        <div className="handoff-back">
          <button className="link" onClick={() => studio.close()}>
            <ArrowLeft size={15} />
            回到稿纸
          </button>
          <strong>{project?.doc.details.title}</strong>
        </div>
      ) : (
        <div className="section-heading">
          <h2 className="section-title">章节发布</h2>
          {book && (
            <select
              className="select"
              value={book}
              aria-label="发布作品"
              onChange={(e) => {
                studio.update({ deskId: e.target.value });
              }}
            >
              {live.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.details.title}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
      {!book || dataReady?.project.revision === 0 ? (
        <Empty
          icon={FileText}
          title="先写下第一段正文"
          info="有了正文，就能在这里预览交稿内容。"
        >
          <button
            className="btn primary"
            onClick={() => (fromEditor ? studio.close() : void studio.blank())}
          >
            {fromEditor ? "回到稿纸继续写" : "写正文"}
          </button>
        </Empty>
      ) : error ? (
        <div role="alert" className="handoff-error">
          {error}
          <button className="link" onClick={() => reload((n) => n + 1)}>
            重新读取
          </button>
        </div>
      ) : dataReady ? (
        <BookHandoff
          key={book}
          studio={studio}
          {...dataReady}
          fromEditor={fromEditor}
          refresh={() => reload((n) => n + 1)}
        />
      ) : (
        <p role="status">正在读取章节…</p>
      )}
    </section>
  );
}

function BookHandoff({
  studio,
  project,
  items,
  fromEditor,
  refresh,
}: BookData & Context & { refresh: () => void }) {
  const { doc, revision } = project;
  const localKey = studio.prefKey + ":publication:" + doc.id;
  const [target, setTarget] = useState<Site>(() => {
    try {
      const last = localStorage.getItem(localKey);
      return last === "fanqie" || last === "custom" ? last : "qidian";
    } catch {
      return "qidian";
    }
  });
  const [storedUrl, setStoredUrl] = useState(() => {
    try {
      return localStorage.getItem(localKey + ":url") ?? "";
    } catch {
      return "";
    }
  });
  const [custom, setCustom] = useState(storedUrl);
  const portal = sites[target];
  const url = address(target === "custom" ? custom.trim() : portal.portal);
  const destination =
    target === "custom"
      ? url?.hostname
        ? "site." + url.hostname
        : ""
      : target;
  const [receipts, setReceipts] = useState(items);
  const [chapterId, choose] = useState(doc.active);
  const index = doc.chapters.findIndex((c) => c.id === chapterId);
  const byChapter = useMemo(
    () =>
      new Map(
        receipts
          .filter((r) => r.destination === destination)
          .map((r) => [r.chapter, r]),
      ),
    [receipts, destination],
  );
  const record = byChapter.get(chapterId);
  const [settings, setSettings] = useState<{
    key: string;
    typesetting: Typesetting;
    dropNumber: boolean;
  }>();
  const key = destination + ":" + chapterId;
  const formatActive = settings?.key === key ? settings : record;
  const typesetting = formatActive?.typesetting ?? "original";
  const dropNumber = formatActive?.dropNumber ?? false;
  const [loaded, setLoaded] = useState<{
    request: ProofRequest;
    proof: ChapterProof;
  }>();
  const [err, fail] = useState("");
  const [saving, wait] = useState(false);
  const request = useMemo(
    () => ({
      id: doc.id,
      chapter: chapterId,
      revision,
      typesetting,
      dropNumber,
    }),
    [doc.id, revision, chapterId, typesetting, dropNumber],
  );
  // Keep the last preview on screen while reflowing this chapter. Only
  // the exact proof requested may be copied, downloaded or marked.
  const preview =
    loaded?.request.chapter === chapterId ? loaded.proof : undefined;
  const proof = loaded?.request === request ? loaded.proof : undefined;
  const modified = !!record && !!proof && proof.digest !== record.digest;
  const stage = modified
    ? "交稿内容有变动"
    : record
      ? stages[record.stage]
      : "待发布";
  const missing = !proof?.words || !proof.title;
  const destinationReady =
    target !== "custom" ||
    !!(url && destination.length <= 253 && /^[a-z0-9._-]+$/i.test(destination));
  const hints = preview
    ? checks(preview.title, preview.body, preview.words, target, index === 0)
    : [];
  useEffect(() => {
    let live = true;
    fail("");
    void call("publication.prepare", request)
      .then((proof) => {
        if (live) setLoaded({ request, proof });
      })
      .catch((e) => {
        if (live)
          fail(
            fromEditor && e instanceof RpcError && e.code === "stale_proof"
              ? "文稿在其他窗口已更新。请返回书房重新打开作品，核对后再交稿。"
              : explain(e),
          );
      });
    return () => {
      live = false;
    };
  }, [request, fromEditor]);
  const run = (job: () => Promise<unknown>) =>
    void job().catch((e) => studio.toast(explain(e), true));
  const copy = (text: string, message: string) =>
    run(async () => {
      await copyPlain(text);
      studio.toast(message);
    });
  function store(suffix: string, value: string) {
    try {
      if (value) localStorage.setItem(localKey + suffix, value);
      else localStorage.removeItem(localKey + suffix);
      return true;
    } catch {
      studio.toast("无法保存本机发布偏好。", true);
      return false;
    }
  }
  async function mark(stage: PublicationStage | null, plannedAt?: number) {
    if (!proof || saving || !destinationReady) return;
    wait(true);
    try {
      const result = await call("publication.mark", {
        request,
        destination,
        stage,
        plannedAt,
        digest: proof.digest,
        previous: record?.token,
      });
      setReceipts(result.items);
      studio.toast(
        stage ? "已记为「" + stages[stage] + "」" : "已撤销本机发布标记",
      );
    } catch (e) {
      fail(explain(e));
    } finally {
      wait(false);
    }
  }
  const next = doc.chapters.find((c, i) => i > index && !byChapter.has(c.id));
  return (
    <div className="handoff-layout">
      <header className="handoff-strip">
        <div className="chapter-stepper">
          <IconButton
            label="上一章"
            icon={ChevronLeft}
            disabled={index <= 0 || saving}
            onClick={() => choose(doc.chapters[index - 1].id)}
          />
          <ChapterPicker
            chapters={doc.chapters}
            index={index}
            disabled={saving}
            records={byChapter}
            choose={choose}
          />
          <IconButton
            label="下一章"
            icon={ChevronRight}
            disabled={index === doc.chapters.length - 1 || saving}
            onClick={() => choose(doc.chapters[index + 1].id)}
          />
        </div>
        <div className="platform-tabs" role="group" aria-label="发布平台">
          {(Object.keys(sites) as Site[]).map((name) => (
            <button
              key={name}
              aria-pressed={target === name}
              disabled={saving}
              onClick={() => {
                setTarget(name);
                store("", name);
              }}
            >
              {sites[name].name}
            </button>
          ))}
        </div>
      </header>
      {err && (
        <p role="alert" className="handoff-error">
          {err}
          <button className="link" onClick={refresh}>
            刷新文稿与记录
          </button>
        </p>
      )}
      <article className="proof">
        <div className="proof-tools">
          <span>交稿预览</span>
          <select
            value={typesetting}
            className="select"
            aria-label="发文排版"
            disabled={saving}
            onChange={(e) =>
              setSettings({
                key,
                dropNumber,
                typesetting: e.target.value as Typesetting,
              })
            }
          >
            {Object.entries(formats).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <label className="check">
            <input
              type="checkbox"
              checked={!!preview?.canDropNumber && dropNumber}
              disabled={saving || !preview?.canDropNumber}
              onChange={(e) =>
                setSettings({ key, typesetting, dropNumber: e.target.checked })
              }
            />
            去掉章序
          </label>
        </div>
        <div
          className="proof-paper"
          key={chapterId}
          aria-busy={!proof}
          aria-label="纯正文预览"
          tabIndex={0}
        >
          <h3>{preview?.title}</h3>
          <p>{preview?.body}</p>
        </div>
        <div className="proof-foot">
          <span>
            <ShieldCheck size={16} />
            {preview?.hidden
              ? "已略去 " + preview.hidden + " 处思路"
              : "仅含正文"}
          </span>
          <span>{preview ? number(preview.words) + " 字" : ""}</span>
          <button
            className="link"
            onClick={() =>
              fromEditor && chapterId === doc.active
                ? studio.close()
                : void studio.open(doc.id, chapterId)
            }
          >
            回到本章修改
          </button>
        </div>
      </article>
      <aside className="publish-controls">
        {target === "custom" && (
          <div className="custom-portal">
            <label>
              作家后台网址
              <input
                className="field"
                type="url"
                autoComplete="off"
                placeholder="https://"
                disabled={saving}
                value={custom}
                maxLength={2048}
                onChange={(e) => setCustom(e.target.value)}
              />
            </label>
            {url && destinationReady && custom !== storedUrl ? (
              <button
                className="link"
                onClick={() => {
                  const saved = url.origin + url.pathname;
                  if (!store(":url", saved)) return;
                  setStoredUrl(saved);
                  setCustom(saved);
                  studio.toast("已在本机记住网址，不含查询参数和片段");
                }}
              >
                在本机记住网址
              </button>
            ) : storedUrl ? (
              <button
                className="link"
                disabled={saving}
                onClick={() => {
                  if (!store(":url", "")) return;
                  setStoredUrl("");
                  setCustom("");
                  studio.toast("已忘记网址，保留该网站的发布记录");
                }}
              >
                忘记网址
              </button>
            ) : null}
            {(!url || !destinationReady) && (
              <p className="tip">
                输入带域名且不含账号和密码的 HTTPS
                网址，按网站域名区分发布进度。
              </p>
            )}
          </div>
        )}
        <div className="publish-intro">
          <strong>{portal.guide}</strong>
          <p className="tip">
            {portal.hint}{" "}
            {portal.help && (
              <button
                className="link"
                onClick={() => run(() => openWebsite(portal.help))}
              >
                官方说明
              </button>
            )}
          </p>
        </div>
        {hints.map((text) => (
          <p className="publish-check" key={text}>
            <Info size={14} />
            {text}
          </p>
        ))}
        <div className="copy-pair">
          <button
            className="btn"
            disabled={!proof?.title}
            onClick={() => copy(proof!.title, "章名已复制")}
          >
            <Copy size={15} />
            复制章名
          </button>
          <button
            className="btn primary"
            disabled={!proof?.words}
            onClick={() => copy(proof!.body, "纯正文已复制，不含章名和思路")}
          >
            <Copy size={15} />
            复制正文
          </button>
        </div>
        <div className="handoff-files">
          <button
            className="link"
            disabled={!!missing}
            onClick={() =>
              copy(proof!.title + "\n\n" + proof!.body, "章名与正文已复制")
            }
          >
            合并复制
          </button>
          <button
            className="link"
            disabled={!!missing}
            onClick={() =>
              run(async () => {
                if (
                  await saveText(
                    safeName(doc.details.title + "-" + proof!.title) + ".txt",
                    [proof!.title, "\n\n", proof!.body],
                  )
                )
                  studio.toast("已导出章名和纯正文");
              })
            }
          >
            <Download size={15} />
            下载本章 TXT
          </button>
        </div>
        <button
          className="btn open-portal"
          disabled={!url}
          title={url?.href}
          onClick={() => run(() => openWebsite(url!.href))}
        >
          前往
          {target === "custom"
            ? (url?.hostname ?? "作家后台")
            : portal.name + "作家后台"}
          <ExternalLink size={15} />
        </button>
        <div className="delivery-receipt">
          <div className="receipt-line">
            <strong>本机记录</strong>
            <span className={modified ? "modified" : ""}>{stage}</span>
          </div>
          {record && (
            <p className="tip">
              {stages[record.stage]} ·{" "}
              {markedTime(record.plannedAt ?? record.markedAt)}
              {modified ? "，请重新核对" : ""}
            </p>
          )}
          <p className="tip">
            请在网站完成发布。此处只记进度，不上传稿件，也不会自动定时发送。
          </p>
          <ReceiptForm
            key={key + record?.token}
            disabled={!proof || saving || !destinationReady || !!err}
            empty={!!missing}
            record={record}
            mark={mark}
          />
          {record && next && (
            <button
              className="link next-delivery"
              onClick={() => choose(next.id)}
            >
              下一待发章
              <ChevronRight size={14} />
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}

function ReceiptForm({
  mark,
  disabled,
  empty,
  record,
}: {
  mark: (stage: PublicationStage | null, plannedAt?: number) => Promise<void>;
  disabled: boolean;
  empty: boolean;
  record?: PublicationReceipt;
}) {
  type Choice = PublicationStage | "" | "reset";
  const [status, change] = useState<Choice>(record?.stage ?? "");
  const [date, plan] = useState(
    record?.plannedAt ? localTime(record.plannedAt) : "",
  );
  return (
    <form
      className="receipt-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (status === "planned" && !Number.isFinite(Date.parse(date))) return;
        if (!status) return;
        void mark(
          status === "reset" ? null : status,
          status === "planned" ? Date.parse(date) : undefined,
        );
      }}
    >
      <select
        aria-label="发布进度"
        className="select"
        value={status}
        onChange={(e) => change(e.target.value as Choice)}
      >
        {!record && (
          <option value="" disabled>
            选择进度
          </option>
        )}
        <option value="planned">计划发布</option>
        <option value="submitted">已提交</option>
        <option value="published">已发布</option>
        {record && <option value="reset">撤销标记</option>}
      </select>
      {status === "planned" && (
        <input
          aria-label="计划发布时间"
          type="datetime-local"
          className="field"
          required
          value={date}
          onChange={(e) => plan(e.target.value)}
        />
      )}
      <button
        type="submit"
        className="btn small"
        disabled={!status || disabled || (empty && status !== "reset")}
      >
        {status === "reset" ? "撤销标记" : "保存记录"}
      </button>
    </form>
  );
}

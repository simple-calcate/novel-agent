import { useEffect, useState } from "react";
import { ArrowLeft, LoaderCircle, RotateCw } from "lucide-react";
import { explain } from "../host/bridge";
import type {
  Excerpt,
  SampleOptions,
  TrainingPreview,
  TrainingRequest,
} from "../host/protocol";
import { type Props, type BookRef, useStudio } from "../host/studio";
import { number } from "../host/text";
import { Dialog, Footer, IconButton } from "./ui";

function Sample({ item }: { item: Excerpt }) {
  const span = item.kind === "edit" ? item.span : undefined;
  const where =
    span && span.firstSeq !== item.seq
      ? "#" + span.firstSeq + "–" + item.seq
      : "#" + item.seq;
  const original =
    span?.sourceLine && span.sourceLine !== span.line
      ? "原稿第 " + number(span.sourceLine) + " 段 · "
      : "";
  const label =
    item.kind === "edit"
      ? span
        ? "正文第 " +
          number(span.line) +
          " 段 · " +
          number(span.steps) +
          " 次修改"
        : "正文编辑"
      : item.retrospective
        ? "回顾时补记"
        : "随文注释";
  return (
    <article className="sample-excerpt">
      <small>
        {original}
        {label} · 轨迹 {where}
      </small>
      {span?.consultations?.map((entry) => (
        <div className="sample-reference" key={entry.seq}>
          {entry.action === "return"
            ? "回到"
            : entry.action === "cite"
              ? "引用"
              : "查阅"}
          「{entry.label}」
          {entry.line ? " · 原稿第 " + number(entry.line) + " 段" : ""}
        </div>
      ))}
      {span?.thoughts?.length ? (
        <div className="sample-reference">
          此前的思路 {span.thoughts.map((id) => "#" + id).join("、")}
        </div>
      ) : null}
      {item.kind === "edit" ? (
        <>
          <p>
            {item.prefix}
            {item.removed && <del>{item.removed}</del>}
            {item.inserted && <ins>{item.inserted}</ins>}
            {item.suffix}
          </p>
          {item.parts > 1 && (
            <small>另有 {number(item.parts - 1)} 处修改，已一同保留。</small>
          )}
        </>
      ) : (
        <>
          {item.quote && <blockquote>{item.quote}</blockquote>}
          <p>{item.content}</p>
        </>
      )}
    </article>
  );
}

interface Preview {
  request: TrainingRequest;
  report: TrainingPreview;
}
export function TrainingForm({
  studio,
  book,
  back,
}: Props & { book: BookRef; back: () => void }) {
  const { busy } = useStudio(studio);
  const { details, origin } = "doc" in book ? book.doc : book;
  const [options, setOptions] = useState<SampleOptions>({
    includeImports: false,
    includeReflections: false,
    byParagraph: true,
    includeResearch: false,
  });
  const [result, setResult] = useState<Preview>();
  const [error, setError] = useState("");
  const [refresh, rerun] = useState(0);
  const allowed =
    origin === "original" || (origin === "imported" && options.includeImports);
  const current =
    allowed && result?.request.options === options ? result : undefined;
  const report = current?.report;
  const total = report ? report.edits + report.reflections : 0;
  useEffect(() => {
    let alive = true;
    setError("");
    setResult(undefined);
    if (allowed) {
      studio
        .samplePreview(book, options)
        .then((data) => {
          if (alive) setResult(data);
        })
        .catch((e) => {
          if (alive) setError(explain(e));
        });
    }
    return () => {
      alive = false;
    };
  }, [studio, book, allowed, options, refresh]);
  return (
    <Dialog
      studio={studio}
      title="训练候选"
      sub={"《" + details.title + "》 · 本地 JSONL 文件"}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (current && total)
            void studio.guard(() =>
              studio.saveSamples(details.title, current.request),
            );
        }}
      >
        <div className="dialog-body training">
          {origin === "sample" ? (
            <p className="info-box">
              示例作品仅供试写，不会生成训练候选。请打开自己的作品。
            </p>
          ) : (
            <>
              <div className="sample-mode">
                <div className="segmented" role="group" aria-label="提取方式">
                  {([true, false] as const).map((byParagraph) => (
                    <button
                      type="button"
                      key={String(byParagraph)}
                      aria-pressed={!!options.byParagraph === byParagraph}
                      disabled={busy}
                      onClick={() => {
                        if (byParagraph !== options.byParagraph)
                          setOptions({
                            ...options,
                            byParagraph,
                            includeResearch: false,
                          });
                      }}
                    >
                      {byParagraph ? "按段合并" : "逐次编辑"}
                    </button>
                  ))}
                </div>
                <p className="tip">
                  {options.byParagraph
                    ? "同段连续修改合为一条。换段、查资料或停笔五分钟后另起一条。"
                    : "逐次保留键入、上屏和修改，便于核对输入细节。"}
                </p>
              </div>
              {origin === "imported" && (
                <label className="check">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={options.includeImports}
                    onChange={(e) =>
                      setOptions({
                        ...options,
                        includeImports: e.target.checked,
                      })
                    }
                  />
                  我确认将这部导入稿纳入候选
                </label>
              )}
              <label className="check">
                <input
                  type="checkbox"
                  disabled={busy || !allowed}
                  checked={options.includeReflections}
                  onChange={(e) =>
                    setOptions({
                      ...options,
                      includeReflections: e.target.checked,
                    })
                  }
                />
                包含随文注释和旧版创作思路
              </label>
              {options.byParagraph && (
                <label className="check">
                  <input
                    type="checkbox"
                    disabled={busy || !allowed}
                    checked={!!options.includeResearch}
                    onChange={(e) =>
                      setOptions({
                        ...options,
                        includeResearch: e.target.checked,
                      })
                    }
                  />
                  附上此前查阅、引用的资料名称和位置
                </label>
              )}
              {allowed && (
                <div className="sample-report" aria-live="polite">
                  <div className="preview-header">
                    {report ? (
                      <>
                        <strong>{number(total)} 条候选</strong>
                        <span>
                          正文 {number(report.edits)} · 思路{" "}
                          {number(report.reflections)}
                          {options.includeResearch
                            ? " · 相关操作 " + number(report.consultations)
                            : ""}
                        </span>
                      </>
                    ) : error ? (
                      <span role="alert">{error}</span>
                    ) : (
                      <>
                        <LoaderCircle size={17} className="spin" />
                        正在本机回放并核对轨迹…
                      </>
                    )}
                    <span className="spacer" />
                    {(report || error) && (
                      <IconButton
                        icon={RotateCw}
                        size={15}
                        label="刷新预览"
                        disabled={busy}
                        onClick={() => {
                          setResult(undefined);
                          rerun((n) => n + 1);
                        }}
                      />
                    )}
                  </div>
                  {report &&
                    (total > 0 ? (
                      <>
                        {report.excerpts.map((item) => (
                          <Sample
                            key={item.kind + "-" + item.seq}
                            item={item}
                          />
                        ))}
                        <small>
                          仅展示部分片段。
                          {options.byParagraph &&
                          report.editSteps > report.edits
                            ? number(report.editSteps) +
                              " 次修改合为 " +
                              number(report.edits) +
                              " 条正文候选。"
                            : null}
                          原始轨迹共 {number(report.events)} 条。
                        </small>
                      </>
                    ) : (
                      <p className="tip">
                        {report.events === 0
                          ? "没有可用的创作轨迹。在写作页开启记录后再试。"
                          : "所选范围内没有符合条件的编辑或思路。"}
                      </p>
                    ))}
                </div>
              )}
              <p className="tip">
                每处修改保留前后各最多 160
                字。粘贴、模板、撤销和助手直接插入的文字不作为训练目标，仍可能出现在上下文中。文件可能含旧稿和已删除的内容，请在本机审核后再用于训练。
              </p>
            </>
          )}
        </div>
        <Footer studio={studio} text="导出候选样本" disabled={!total}>
          <button type="button" className="link" onClick={back} disabled={busy}>
            <ArrowLeft size={15} />
            其他格式
          </button>
        </Footer>
      </form>
    </Dialog>
  );
}

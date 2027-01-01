import { useState } from "react";
import { visibleSource } from "../../editor/notation";
import { Check, ChevronDown, FileText } from "lucide-react";
import { useStudio, type Props } from "../../host/studio";
import {
  accept,
  categories,
  cursor,
  markPlace,
  samePlace,
  type Place,
  type Suggestion,
} from "./tools";

export function Draft({
  studio,
  item,
  asNote = false,
  onResult,
}: Props & {
  item: Suggestion;
  asNote?: boolean;
  onResult?: (status: string) => void;
}) {
  const { project, busy } = useStudio(studio);
  const [draft, edit] = useState(item);
  const [result, setStatus] = useState("");
  const setResult = (message: string) => {
    setStatus(message);
    onResult?.(message);
  };
  const { category, original, place } = draft;
  const prose = category === "prose";
  const selected = prose && !asNote && place.from !== place.to;
  const label = asNote ? "随文思路" : categories[category];
  const action = asNote
    ? "写在段下"
    : prose
      ? selected
        ? "替换选中正文"
        : "插入正文"
      : original
        ? "更新" + label
        : "存为" + label;
  const changed = project?.doc.active !== place.chapter;
  const disabled =
    busy || changed || !draft.content.trim() || !draft.title.trim();
  const canAnnotate = !original && !prose;
  const moved = !changed && !original && !samePlace(studio, place);
  const adopt = (note: boolean) =>
    void studio.guard(async () => {
      await accept(studio, draft, note);
      setResult(
        note
          ? "已写成随文思路，可撤销"
          : prose
            ? "已插入正文，可撤销"
            : "已" + (original ? "更新" : "保存") + "「" + draft.title + "」",
      );
      if (prose || note) studio.assistant(false);
    });
  if (result)
    return (
      <div className="draft-result">
        <Check size={15} />
        {result}
      </div>
    );
  return (
    <div className="ai-draft">
      <div className="draft-meta">
        {original ? "修订" : "草稿"} · {label}
        <span className="spacer" />
        <button className="link" onClick={() => setResult("未采用")}>
          略过
        </button>
      </div>
      {(original || selected) && (
        <details className="proposal-old">
          <summary>将替换的原文</summary>
          <p>
            {original
              ? original.title + "\n" + original.content
              : visibleSource(place.selection?.toString() ?? "")}
          </p>
        </details>
      )}
      {!prose && (
        <input
          className="field"
          aria-label="建议标题"
          maxLength={120}
          value={draft.title}
          onChange={(e) => edit({ ...draft, title: e.target.value })}
        />
      )}
      <textarea
        className="field"
        aria-label="建议内容"
        rows={4}
        maxLength={16000}
        value={draft.content}
        onChange={(e) => edit({ ...draft, content: e.target.value })}
      />
      {changed && <p className="tip">回到提出问题的章节后可采用。</p>}
      {asNote && !changed && (
        <p className="tip">保留原句，随文思路不会出现在通读和正文导出里。</p>
      )}
      <div className="draft-controls">
        {(prose || moved) && !changed && (
          <button
            className="link"
            onClick={() => {
              const now = cursor(studio);
              if (now) {
                edit({ ...draft, place: markPlace(now) });
                studio.toast(
                  now.from === now.to ? "已对准当前光标" : "已对准当前选区",
                );
              }
            }}
          >
            改用当前光标
          </button>
        )}
        <span className="spacer" />
        {canAnnotate && (
          <button
            className="btn ghost small"
            disabled={disabled}
            title="写成一行或多行随文思路，保留原句"
            onClick={() => adopt(true)}
          >
            写在段下
          </button>
        )}
        <button
          className="btn primary small"
          disabled={disabled}
          onClick={() => adopt(asNote)}
        >
          {action}
        </button>
      </div>
    </div>
  );
}
// Keep each editor mounted when folded. A later sibling completion or
// a new summary must not replace the author's unsaved revisions.
export function Proposal({ studio, item }: Props & { item: Suggestion }) {
  const [result, finish] = useState("");
  if (!item.source) return <Draft studio={studio} item={item} />;
  return (
    <details className="agent-proposal">
      <summary>
        {result ? <Check size={14} /> : <FileText size={14} />}
        <b>{item.source}</b>
        <span>{result || item.title}</span>
        <small>{result ? "已处理" : "看草稿"}</small>
        <ChevronDown size={13} />
      </summary>
      <Draft studio={studio} item={item} onResult={finish} />
    </details>
  );
}
export function Answer({
  studio,
  content,
  place,
  follow,
}: Props & {
  content: string;
  place?: Place;
  follow?: (text: string) => void;
}) {
  const [kind, choose] = useState<Suggestion["category"] | "note">();
  return (
    <div className="ai-answer">
      <p>{content}</p>
      {place &&
        content.length <= 16000 &&
        (kind ? (
          <Draft
            studio={studio}
            asNote={kind === "note"}
            item={{
              category: kind === "note" ? "prose" : kind,
              title:
                kind === "prose" || kind === "note"
                  ? "文稿建议"
                  : Array.from(content.split("\n")[0]).slice(0, 32).join(""),
              content,
              place,
            }}
          />
        ) : (
          <details className="answer-actions">
            <summary>
              使用这段文字 <ChevronDown size={13} />
            </summary>
            <div className="chips">
              <button onClick={() => choose("note")}>随文思路</button>
              {follow && (
                <button onClick={() => follow(content)}>记入跟进</button>
              )}
              {(Object.keys(categories) as Suggestion["category"][]).map(
                (k) => (
                  <button onClick={() => choose(k)} key={k}>
                    {categories[k]}
                  </button>
                ),
              )}
            </div>
          </details>
        ))}
    </div>
  );
}

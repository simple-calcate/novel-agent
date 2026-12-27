import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { Chapter, PublicationReceipt } from "../../host/protocol";
import { ChapterWindow } from "../../shared/ChapterWindow";
import { stages } from "./destinations";

type Props = {
  chapters: Chapter[];
  index: number;
  disabled: boolean;
  records: ReadonlyMap<string, PublicationReceipt>;
  choose: (chapter: string) => void;
};

export function ChapterPicker(props: Props) {
  const { chapters, index, disabled, records, choose } = props;
  if (chapters.length > 64) return <SearchPicker {...props} />;
  return (
    <select
      className="select"
      aria-label="发布章节"
      value={chapters[index].id}
      disabled={disabled}
      onChange={(e) => choose(e.target.value)}
    >
      {chapters.map((c) => {
        const receipt = records.get(c.id);
        return (
          <option value={c.id} key={c.id}>
            {c.title}
            {receipt ? "　· " + stages[receipt.stage] : ""}
          </option>
        );
      })}
    </select>
  );
}

function SearchPicker({ chapters, index, disabled, records, choose }: Props) {
  const [open, toggle] = useState(false);
  const [query, search] = useState("");
  const [pending, filter] = useState(false);
  const current = chapters[index];
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const indices = useMemo(() => {
    if (!open) return [];
    const q = query.toLowerCase().trim();
    const ordinal = /^[0-9]+$/.test(q) ? Number(q) - 1 : -1;
    const found: number[] = [];
    chapters.forEach(({ id, title }, i) => {
      if (pending && records.has(id)) return;
      if (i === ordinal) found.unshift(i);
      else if (!q || title.toLowerCase().includes(q)) found.push(i);
    });
    return found;
  }, [chapters, query, pending, records, open]);
  const dismiss = (id?: string) => {
    toggle(false);
    trigger.current?.focus({ preventScroll: true });
    if (id) choose(id);
  };
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) toggle(false);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  }, [open]);
  const selected = records.get(current.id);
  return (
    <div
      ref={root}
      className="submission-picker"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.key !== "Escape" || !open) return;
        e.preventDefault();
        e.stopPropagation();
        dismiss();
      }}
    >
      <button
        ref={trigger}
        title={current.title}
        aria-label="发布章节"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={disabled}
        className="chapter-choice"
        onClick={() => {
          search("");
          filter(false);
          toggle(!open);
        }}
      >
        <span>
          {current.title}
          {selected ? "　· " + stages[selected.stage] : ""}
        </span>
        <ChevronDown size={15} />
      </button>
      {open && (
        <div className="submission-list" id={listId}>
          <div>
            <input
              className="field"
              aria-label="查找发布章节"
              placeholder="章名或目录序号"
              value={query}
              autoFocus
              onChange={(e) => search(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || !indices.length) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  dismiss(
                    !query.trim() && indices.includes(index)
                      ? current.id
                      : chapters[indices[0]].id,
                  );
                } else if (e.key === "ArrowDown") {
                  e.preventDefault();
                  const container = root.current!;
                  (
                    container.querySelector<HTMLButtonElement>(
                      ".chapter-row.current > button",
                    ) ??
                    container.querySelector<HTMLButtonElement>(
                      ".chapter-row > button",
                    )
                  )?.focus();
                }
              }}
            />
            <label className="check">
              <input
                type="checkbox"
                checked={pending}
                onChange={(e) => filter(e.target.checked)}
              />
              只看待发
            </label>
          </div>
          <ChapterWindow
            chapters={chapters}
            active={query.trim() ? "" : current.id}
            indices={indices}
            filter={String(pending) + query}
            label="发布章节列表"
          >
            {(chapter, i, active) => {
              const record = records.get(chapter.id);
              return (
                <button
                  aria-current={active ? "true" : undefined}
                  title={chapter.title}
                  onClick={() => dismiss(chapter.id)}
                >
                  <span className="chapter-no">{i + 1}</span>
                  <span className="chapter-label">{chapter.title}</span>
                  <small>{record ? stages[record.stage] : "待发布"}</small>
                </button>
              );
            }}
          </ChapterWindow>
        </div>
      )}
    </div>
  );
}

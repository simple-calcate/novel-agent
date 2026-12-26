import { EditorState } from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import { commentAt, noteSpan } from "./notation";

// An edit can erase just the punctuation before a hidden delimiter, or cut
// from the story into a thought. Never publish the unselected thought tail
// as a side effect. Deliberate conversions have their own input.comment tag.
export const protectThoughts = EditorState.transactionFilter.of((tr) => {
  if (
    !tr.docChanged ||
    ![
      "delete",
      "input.type",
      "input.paste",
      "input.drop",
      "input.reference",
      "input.assistant",
    ].some((tag) => tr.isUserEvent(tag))
  )
    return tr;
  const changes: { from: number; insert: string }[] = [];
  tr.changes.iterChangedRanges((a, b, _c, d) => {
    const end = tr.startState.doc.lineAt(b);
    if (b === end.to) return;
    const marker = commentAt(end.text);
    if (marker < 0 || b < end.from + marker || a > end.from + marker + 1)
      return;
    const next = tr.newDoc.lineAt(d);
    const note = commentAt(next.text);
    if (note >= 0 && next.from + note <= d) return;
    const gap = next.from < d ? " " : "";
    const insert = gap + (b === end.from + marker ? "" : "// ");
    if (insert) changes.push({ from: d, insert });
  });
  return changes.length ? [tr, { sequential: true, changes }] : tr;
});

// A paragraph after a thought must not disappear from the delivered story
// when pressing Backspace at its first character. Skip the boundary, or
// remove an empty thought. Two adjacent thoughts can safely be joined.
export function atParagraphEdge(view: EditorView, forward: boolean) {
  const { selection, doc } = view.state;
  const r = selection.main;
  if (!r.empty || view.composing) return false;
  const line = doc.lineAt(r.head);
  if (
    forward
      ? r.head !== line.to || line.number === doc.lines
      : r.head !== line.from || line.number === 1
  )
    return false;
  const left = forward ? line : doc.line(line.number - 1);
  const right = forward ? doc.line(line.number + 1) : line;
  const leftNote = noteSpan(left.text),
    rightNote = noteSpan(right.text);
  if (!leftNote) return false;
  if (!left.text.slice(leftNote.to).trim() && leftNote.block) {
    view.dispatch({
      changes: { from: left.from, to: right.from },
      selection: { anchor: left.from },
      annotations: isolateHistory.of("full"),
      userEvent: "delete",
      scrollIntoView: true,
    });
  } else if (rightNote?.block || !right.length) {
    view.dispatch({
      changes: { from: left.to, to: right.from + (rightNote?.to ?? 0) },
      selection: { anchor: left.to },
      annotations: isolateHistory.of("full"),
      userEvent: "delete",
      scrollIntoView: true,
    });
  } else {
    view.dispatch({
      selection: { anchor: forward ? right.from : left.to },
      userEvent: "select",
      scrollIntoView: true,
    });
  }
  return true;
}

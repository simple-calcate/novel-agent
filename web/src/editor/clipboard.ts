import type { Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import { insertBlock, noteSpan, visibleSource } from "./notation";

// Copy exactly the selected words. Other applications see only the painted
// text. Our own editor can additionally preserve which parts were thoughts.
const format = "application/x-yanzhou-passage";
export function selectedSource(doc: Text, from: number, to: number) {
  const line = doc.lineAt(from);
  const span = noteSpan(line.text);
  if (span && from >= line.from + span.from) {
    return (
      "// " +
      doc.sliceString(Math.min(to, Math.max(from, line.from + span.to)), to)
    );
  }
  return doc.sliceString(from, to);
}

export function placeFragment(raw: string, left: string, right: string) {
  if (noteSpan(left)) return insertBlock(visibleSource(raw), left);
  const first = raw.split("\n", 1)[0];
  const last = raw.slice(raw.lastIndexOf("\n") + 1);
  const before = left.trim() && noteSpan(first)?.block ? "\n" : "";
  const after =
    right.trim() && noteSpan(last) && !noteSpan(right)?.block ? "\n" : "";
  return before + raw + after;
}

function copy(event: ClipboardEvent, view: EditorView) {
  const data = event.clipboardData;
  // WebKitGTK can report an unfocused document during a native copy,
  // even while its active element and selection are still in this editor.
  if (
    !data ||
    view.root.activeElement !== view.contentDOM ||
    view.state.selection.ranges.length !== 1
  )
    return false;
  const { doc, selection, readOnly } = view.state;
  const { from, to, empty } = selection.main;
  const line = doc.lineAt(from);
  const source = empty ? line.text : selectedSource(doc, from, to);
  if (!source.includes("/") && !source.includes("／")) return false;
  const plain = visibleSource(source);
  if (plain === source) return false;
  try {
    data.clearData();
    data.setData("text/plain", plain);
    data.setData(format, JSON.stringify({ source, linewise: empty }));
  } catch {
    return false;
  }
  if (event.type === "cut" && !readOnly) {
    const range = empty
      ? { from: line.from, to: Math.min(line.to + 1, doc.length) }
      : { from, to };
    view.dispatch({
      changes: range,
      userEvent: "delete.cut",
      annotations: isolateHistory.of("full"),
      scrollIntoView: true,
    });
  }
  return true;
}
export const richClipboard = EditorView.domEventHandlers({
  copy,
  cut: copy,
  paste(event, view) {
    const data = event.clipboardData;
    const state = view.state;
    if (!data || state.readOnly || state.selection.ranges.length !== 1)
      return false;
    const encoded = data.getData(format);
    if (!encoded) return false;
    let fragment: unknown;
    try {
      fragment = JSON.parse(encoded);
    } catch {
      return false;
    }
    if (!fragment || typeof fragment !== "object" || !("source" in fragment))
      return false;
    const { source } = fragment;
    if (
      typeof source !== "string" ||
      /[\r\0]/u.test(source) ||
      visibleSource(source) !==
        data.getData("text/plain").replace(/\r\n?/gu, "\n")
    )
      return false;
    const { from, to, empty } = state.selection.main;
    const line = state.doc.lineAt(from);
    if (
      empty &&
      "linewise" in fragment &&
      fragment.linewise === true &&
      !source.includes("\n")
    ) {
      view.dispatch({
        changes: { from: line.from, insert: source + "\n" },
        userEvent: "input.paste",
        annotations: isolateHistory.of("full"),
        scrollIntoView: true,
      });
    } else {
      const insert = placeFragment(
        source,
        state.sliceDoc(line.from, from),
        state.sliceDoc(to, state.doc.lineAt(to).to),
      );
      view.dispatch({
        ...state.replaceSelection(insert),
        userEvent: "input.paste",
        annotations: isolateHistory.of("full"),
        scrollIntoView: true,
      });
    }
    return true;
  },
});

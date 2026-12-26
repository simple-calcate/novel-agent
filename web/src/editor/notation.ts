import type { ChangeSet, Text } from "@codemirror/state";
import type { Margin } from "../host/protocol";
import { count } from "../host/text";

// Deliberately narrow: URLs, file paths and division in prose remain literal.
// Shared examples in tests/notation.json are run on both sides of the bridge.
const marker = /(^|[\p{White_Space}。！？…；，、”’」』）】》.!?;])[/／]{2}/u;
export function commentAt(line: string) {
  const m = marker.exec(line);
  return m ? m.index + m[1].length : -1;
}
export function proseLine(line: string) {
  const pos = commentAt(line);
  if (pos < 0) return line;
  return line.slice(0, pos).replace(/\p{White_Space}+$/u, "") || null;
}
export function prose(source: string) {
  return source
    .split("\n")
    .map(proseLine)
    .filter((s) => s !== null)
    .join("\n");
}
// The storage protocol remains readable by older releases. This delimiter is
// never painted, spoken or copied as part of a thought in the live editor.
export function noteSpan(line: string) {
  const i = commentAt(line);
  if (i < 0) return;
  const block = !line.slice(0, i).trim();
  const end = i + 2 + (line[i + 2] === " " ? 1 : 0);
  return { from: block ? 0 : i, to: end, block };
}
export function visibleSource(raw: string) {
  return raw
    .split("\n")
    .map((line) => {
      const note = noteSpan(line);
      return note
        ? line.slice(0, note.from) +
            (note.block ? "" : "　") +
            line.slice(note.to)
        : line;
    })
    .join("\n");
}
type Span = { from: number; to: number };
function mark(lines: Span[], doc: Text, a: number, b: number) {
  const from = doc.lineAt(a).from,
    to = doc.lineAt(b).to;
  const previous = lines.at(-1);
  if (previous && previous.to >= from) previous.to = Math.max(previous.to, to);
  else lines.push({ from, to });
}
export function touched(before: Text, after: Text, delta: ChangeSet) {
  const old: Span[] = [],
    next: Span[] = [];
  delta.iterChangedRanges((a, b, c, d) => {
    mark(old, before, a, b);
    mark(next, after, c, d);
  });
  return { old, next };
}
function inRanges(doc: Text, ranges: Span[]) {
  let sum = 0;
  for (const { from, to } of ranges) {
    for (const line of doc.sliceString(from, to).split("\n"))
      sum += count(proseLine(line) ?? "");
  }
  return sum;
}
export function wordDelta(before: Text, after: Text, delta: ChangeSet) {
  const { old, next } = touched(before, after, delta);
  return inRanges(after, next) - inRanges(before, old);
}
export function countSelection(doc: Text, from: number, to: number) {
  if (from === to) return 0;
  const { from: start } = doc.lineAt(from);
  const first = doc.lineAt(from);
  const stop = Math.min(to, first.to);
  const prefix = proseLine(first.text) ?? "";
  const n = count(prefix.slice(from - start, stop - start));
  return to <= first.to
    ? n
    : n + count(prose(doc.sliceString(first.to + 1, to)));
}
function scan(chapter: string, doc: Text, range: Span, out: Margin[]) {
  let start = range.from,
    number = doc.lineAt(start).number;
  for (const line of doc.sliceString(start, range.to).split("\n")) {
    const index = commentAt(line);
    if (index >= 0)
      out.push({
        chapter,
        line: number,
        from: start + index,
        to: start + line.length,
        text: line
          .slice(index + 2)
          .replace(/^\p{White_Space}+|\p{White_Space}+$/gu, ""),
      });
    start += line.length + 1;
    number++;
  }
}
export function scanNotes(chapter: string, doc: Text) {
  const notes: Margin[] = [];
  scan(chapter, doc, { from: 0, to: doc.length }, notes);
  return notes;
}
// Anchors stay in raw source coordinates. Only scan the paragraphs affected
// by the transaction; map the other ranges through CodeMirror's change set.
export function mapNotes(
  chapter: string,
  notes: Margin[],
  before: Text,
  after: Text,
  changes: ChangeSet,
) {
  const { old, next } = touched(before, after, changes);
  if (!old.length) return notes;
  if (!notes.length || old[0].from > notes.at(-1)!.to) {
    // Appending normal prose after existing notes is the most common path.
    const extra: Margin[] = [];
    for (const r of next) scan(chapter, after, r, extra);
    return extra.length ? notes.concat(extra) : notes;
  }
  const mapped: Margin[] = [];
  let i = 0;
  for (const note of notes) {
    while (i < old.length && old[i].to < note.from) i++;
    if (i < old.length && old[i].from <= note.from) continue;
    const from = changes.mapPos(note.from);
    mapped.push({
      ...note,
      from,
      to: from + note.to - note.from,
      line: after.lineAt(from).number,
    });
  }
  for (const r of next) scan(chapter, after, r, mapped);
  return mapped.sort((a, b) => a.from - b.from);
}

export const kinds = {
  person: "人物",
  outline: "大纲",
  world: "设定",
  time: "时间线",
  extra: "素材",
  template: "模板",
} as const;
export type Kind = keyof typeof kinds;
const marks: Record<string, Kind> = {
  "@": "person",
  "＠": "person",
  "#": "outline",
  "＃": "outline",
  "&": "world",
  "＆": "world",
  "~": "time",
  "～": "time",
  "+": "extra",
  "＋": "extra",
};
export const signs: Record<Kind, string> = {
  person: "@",
  outline: "#",
  world: "&",
  time: "~",
  extra: "+",
  template: "+",
};
export function trigger(before: string) {
  const match =
    /(?:^|[^a-zA-Z0-9_@#&+~＠＃＆＋～])([@#&+~＠＃＆＋～])([\p{L}\p{N}·_\-]{0,64})$/u.exec(
      before,
    );
  if (!match) return;
  return {
    kind: marks[match[1]],
    query: match[2].toLowerCase(),
    width: match[2].length + 1,
  };
}
export function definition(text: string) {
  const m = /^([@#&+~＠＃＆＋～])\s*([^:：\n]{1,64})[:：]\s*(.*)$/u.exec(text);
  if (!m || !m[2].trim()) return;
  return { kind: marks[m[1]], label: m[2].trim(), content: m[3].trim() };
}

// Pasting or applying a template in a thought keeps every line private,
// regardless of the author’s Enter preference.
export function insertBlock(text: string, before: string, template = false) {
  const inNote = commentAt(before) >= 0;
  const starts = /^\p{White_Space}*[/／]{2}/u;
  if (!inNote) {
    if (template && starts.test(text.split("\n", 1)[0]) && before.trim())
      return "\n" + text;
    return text;
  }
  const rows = text.replace(/\r\n?/gu, "\n").split("\n");
  if (template && starts.test(rows[0]))
    rows[0] = rows[0].replace(/^\p{White_Space}*[/／]{2} ?/u, "");
  return rows
    .map((row, i) => (i === 0 || starts.test(row) ? row : "// " + row))
    .join("\n");
}

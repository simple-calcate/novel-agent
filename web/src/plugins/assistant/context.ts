import type { Text } from "@codemirror/state";
import { noteSpan, proseLine } from "../../editor/notation";
export type Access = {
  context: "none" | "selection" | "nearby";
  prose: boolean;
  materials: boolean;
  notes: boolean;
  followups?: boolean;
  plugins?: boolean;
};
export const privateAccess: Access = {
  context: "none",
  prose: false,
  materials: false,
  notes: false,
  followups: false,
  plugins: false,
};
type Position = {
  book: string;
  chapter: string;
  from: number;
  to: number;
};
export type Cursor = Position & { doc: Text };
export type Place = Position & {
  line: number;
  edition: symbol;
  selection?: Text;
};

// A conversation can outlive many chapters. Preserve precise document
// identity for acceptance without pinning every prior CodeMirror document.
const editions = new WeakMap<Text, symbol>();
export function markPlace({ doc, ...point }: Cursor): Place {
  let edition = editions.get(doc);
  if (!edition) {
    edition = Symbol();
    editions.set(doc, edition);
  }
  const { from, to } = point;
  return {
    ...point,
    line: doc.lineAt(from).number,
    edition,
    selection: from === to ? undefined : doc.slice(from, to),
  };
}
export function matchesPlace(place: Place, now?: Cursor): now is Cursor {
  return (
    !!now &&
    now.book === place.book &&
    now.chapter === place.chapter &&
    editions.get(now.doc) === place.edition &&
    now.from === place.from &&
    now.to === place.to
  );
}
export const limit = (s: string, n: number) =>
  Array.from(s.slice(0, n * 2))
    .slice(0, n)
    .join("");
// CodeMirror and RegExp use UTF-16 offsets. Count the returned excerpt in
// code points without allocating a character array for the whole manuscript.
export function around(text: string, at: number, size: number, before: number) {
  at = Math.min(text.length, Math.max(0, at));
  if (at && /[\udc00-\udfff]/u.test(text[at] ?? "")) at--;
  const left = Array.from(text.slice(Math.max(0, at - size * 2), at));
  const right = Array.from(text.slice(at, at + size * 2));
  const take = Math.min(
    size,
    left.length,
    Math.max(before, size - right.length),
  );
  return (
    left.slice(left.length - take).join("") +
    right.slice(0, size - take).join("")
  );
}
// Filter against whole source lines before slicing. A selection may begin
// halfway through a hidden note, without containing its delimiter.
export function selectionText(place: Cursor, access: Access) {
  const { doc, from, to } = place;
  const near = access.context === "nearby";
  if (access.context === "none" || (!near && from === to)) return "";
  let budget = near ? 2000 : 4200;
  const current = doc.lineAt(from).number;
  const first = near ? Math.max(1, current - 6) : current;
  const last = near ? Math.min(doc.lines, current + 1) : doc.lineAt(to).number;
  const rows: string[] = [];
  for (
    let i = near ? last : first;
    (near ? i >= first : i <= last) && budget > 0;
    i += near ? -1 : 1
  ) {
    const line = doc.line(i);
    const note = noteSpan(line.text);
    const a = near ? 0 : Math.max(0, from - line.from);
    const b = near ? line.length : Math.min(line.length, to - line.from);
    let text = line.text.slice(a, Math.min(b, note?.from ?? line.length));
    if (note && access.notes && b > note.to) {
      const part = line.text.slice(Math.max(a, note.to), b);
      if (part) text += "（思路）" + part;
    }
    if (!text.trim()) continue;
    const cap = near && i > current ? 300 : budget;
    const kept =
      near && i === current && text.length > cap
        ? around(text, from - line.from, cap, Math.floor(cap * 0.8))
        : limit(text, cap);
    if (near) rows.unshift(kept);
    else rows.push(kept);
    budget -= Array.from(kept).length + 1;
  }
  return rows.join("\n");
}

// Offsets count code points in the shared text, while the activity points
// back to the actual source paragraph. Never build a second whole chapter.
export function chapterPage(
  source: string,
  notes: boolean,
  offset: number,
  size = 3000,
) {
  const page: string[] = [];
  let line: number | undefined,
    row = 0,
    seen = 0,
    first = true,
    start = 0;
  while (start <= source.length) {
    const nl = source.indexOf("\n", start);
    const raw = source.slice(start, nl < 0 ? source.length : nl);
    start = nl < 0 ? source.length + 1 : nl + 1;
    row++;
    const note = notes ? noteSpan(raw) : undefined;
    const shared = note
      ? raw.slice(0, note.from) + "（思路）" + raw.slice(note.to)
      : proseLine(raw);
    if (shared === null) continue;
    for (const char of first ? shared : "\n" + shared) {
      if (seen++ < offset) continue;
      if (page.length === size)
        return { text: page.join(""), line, offset, next: offset + size };
      if (!line && char !== "\n") line = row;
      page.push(char);
    }
    first = false;
  }
  return { text: page.join(""), line, offset, next: null };
}

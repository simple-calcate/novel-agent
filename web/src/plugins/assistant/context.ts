import type { Text } from "@codemirror/state";
import { noteSpan, proseLine } from "../../editor/notation";
export type Access = {
  context: "none" | "selection" | "nearby";
  prose: boolean;
  materials: boolean;
  notes: boolean;
};
export const privateAccess: Access = {
  context: "none",
  prose: false,
  materials: false,
  notes: false,
};
export type Place = {
  book: string;
  chapter: string;
  from: number;
  to: number;
  doc: Text;
};
export const limit = (s: string, n: number) =>
  Array.from(s.slice(0, n * 2))
    .slice(0, n)
    .join("");
// Filter against whole source lines before slicing. A selection may begin
// halfway through a hidden note, without containing its delimiter.
export function selectionText(place: Place, access: Access) {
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
    if (near && i === current && text.length > cap) {
      const center = from - line.from;
      const start = Math.max(
        0,
        Math.min(text.length - cap, center - Math.floor(cap * 0.8)),
      );
      text = text.slice(start, start + cap);
    }
    const kept = limit(text, cap);
    if (near) rows.unshift(kept);
    else rows.push(kept);
    budget -= kept.length + 1;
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

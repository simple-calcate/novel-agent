import type { Card, Chapter, Margin } from "../host/protocol";
import { definition, type Kind } from "./notation";

export type Entry = {
  kind: Kind;
  label: string;
  content: string;
  note?: Margin;
  target?: string;
  source: string;
};
export type Snippet = { title: string; body: string };
const category = (s: string): Kind =>
  s === "person" || s === "outline" || s === "world" || s === "time"
    ? s
    : "extra";
// Resolve a mention by longest name, independently of how many entries
// share the same initial. A static index covers the rest of the manuscript.
type Branch = Map<string, Branch> & { entry?: Entry; alternate?: Entry };
class Lexicon {
  readonly items: Entry[] = [];
  readonly root: Branch = new Map();
  readonly chapterOutlines = new Map<string, number>();
  outlines = 0;
  add(entry: Entry) {
    this.items.push(entry);
    const { label, kind } = entry;
    if (kind === "outline") {
      this.outlines++;
      const id = entry.note?.chapter;
      if (id)
        this.chapterOutlines.set(id, (this.chapterOutlines.get(id) ?? 0) + 1);
    }
    if (label.length < 2 || kind === "extra") return;
    let node = this.root;
    for (let n = 0; n < label.length; n++) {
      let branch = node.get(label[n]);
      if (!branch) {
        branch = new Map();
        node.set(label[n], branch);
      }
      node = branch;
    }
    // At most one chapter is being edited. Its stale definitions can be
    // excluded without rebuilding the entire trie when the author switches.
    if (!node.entry) node.entry = entry;
    else if (node.entry.note?.chapter !== entry.note?.chapter)
      node.alternate ??= entry;
  }
  find(text: string, at: number, exclude?: string) {
    let node: Branch | undefined = this.root,
      item: Entry | undefined;
    for (let i = at; i < text.length; i++) {
      node = node.get(text[i]);
      if (!node) break;
      const entry =
        exclude && node.entry?.note?.chapter === exclude
          ? node.alternate
          : node.entry;
      if (entry) item = entry;
    }
    return item;
  }
}

function sameNotes(a: Margin[] | undefined, b: Margin[]) {
  return (
    a === b ||
    (a?.length === b.length &&
      a.every((n, i) => {
        const m = b[i];
        return (
          n.from === m.from &&
          n.to === m.to &&
          n.line === m.line &&
          n.text === m.text
        );
      }))
  );
}

// The directory, cards and last known versions of chapter notes are one
// immutable lookup snapshot. Only the active chapter is indexed per edit.
// No DOM or editor instance is needed to query it.
export class ReferenceIndex {
  private saved = new Map<string, Margin[]>();
  private live: Margin[] = [];
  private active = "";
  private materials: Card[] = [];
  private chapters: Chapter[] = [];
  private templates: Snippet[] = [];
  private headings: Entry[] = [];
  private local = new Lexicon();
  private shared = new Lexicon();
  private labels = new Map<string, string>();
  private ordered: Margin[] = [];
  private all?: Margin[];

  get chapter() {
    return this.active;
  }
  get cards() {
    return this.materials;
  }
  get current() {
    return this.live;
  }
  get outlines() {
    return (
      this.shared.outlines -
      (this.shared.chapterOutlines.get(this.active) ?? 0) +
      this.local.outlines
    );
  }
  get hasMentions() {
    return this.local.root.size !== 0 || this.shared.root.size !== 0;
  }
  notes() {
    return (this.all ??= this.live.concat(
      this.ordered.filter((n) => n.chapter !== this.active),
    ));
  }
  configure(cards: Card[], chapters: Chapter[], templates: Snippet[]) {
    this.templates = templates;
    // A word-count acknowledgement may replace the chapter array while
    // keeping every title and ID unchanged.
    const sameDirectory =
      this.chapters === chapters ||
      (chapters.length === this.chapters.length &&
        chapters.every(
          (c, i) =>
            c.id === this.chapters[i].id && c.title === this.chapters[i].title,
        ));
    this.chapters = chapters;
    if (sameDirectory && cards === this.materials) return false;
    this.materials = cards;
    if (!sameDirectory) {
      this.headings = chapters.map((c) => ({
        kind: "outline",
        label: c.title,
        content: "章节目录",
        source: c.title,
        target: c.id,
      }));
      this.labels = new Map(chapters.map((c) => [c.id, c.title]));
      for (const key of this.saved.keys())
        if (!this.labels.has(key)) this.saved.delete(key);
      this.local = this.definitions(this.live);
    }
    this.rebuild();
    return true;
  }
  hydrate(notes: Margin[]) {
    const grouped = new Map<string, Margin[]>();
    for (const note of notes) {
      if (!this.labels.has(note.chapter) || this.saved.has(note.chapter))
        continue;
      const rows = grouped.get(note.chapter) ?? [];
      rows.push(note);
      grouped.set(note.chapter, rows);
    }
    if (!grouped.size) return false;
    for (const [key, rows] of grouped) this.saved.set(key, rows);
    this.rebuild();
    return true;
  }
  private remember(chapter: string, notes: Margin[]) {
    if (!this.labels.has(chapter)) return false;
    const before = this.saved.get(chapter);
    if (sameNotes(before, notes)) return false;
    // Even an empty page shadows notes from a late manuscript.notes response.
    this.saved.set(chapter, notes);
    return !!(before?.length || notes.length);
  }
  open(chapter: string, notes: Margin[]) {
    const changed = this.remember(this.active, this.live);
    this.active = chapter;
    this.live = notes;
    this.local = this.definitions(notes);
    this.all = undefined;
    if (this.remember(chapter, notes) || changed) this.rebuild();
  }
  edit(notes: Margin[]) {
    if (sameNotes(this.live, notes)) return false;
    this.live = notes;
    this.local = this.definitions(notes);
    this.all = undefined;
    return true;
  }
  private definitions(notes: Margin[]) {
    const lexicon = new Lexicon();
    for (const note of notes) {
      const d = definition(note.text);
      if (d)
        lexicon.add({
          ...d,
          note,
          source:
            (this.labels.get(note.chapter) ?? "本章") +
            " · 第 " +
            note.line +
            " 段",
        });
    }
    return lexicon;
  }

  private rebuild() {
    this.ordered = [];
    for (const c of this.chapters) {
      const list = this.saved.get(c.id);
      if (list) for (const note of list) this.ordered.push(note);
    }
    this.shared = this.definitions(this.ordered);
    for (const c of this.cards)
      if (c.category !== "reason")
        this.shared.add({
          kind: category(c.category),
          label: c.title,
          content: c.content,
          target: c.id,
          source: "作品素材",
        });
    this.all = undefined;
  }
  find(text: string, at: number) {
    const a = this.local.find(text, at),
      b = this.shared.find(text, at, this.active);
    return a && (!b || a.label.length >= b.label.length) ? a : b;
  }
  candidates(kind: Kind, query: string) {
    const results: Entry[] = [],
      labels = new Set<string>();
    const append = (entry: Entry) => {
      if (
        (entry.kind === kind ||
          (kind === "extra" && entry.kind === "template")) &&
        !labels.has(entry.label) &&
        (!query ||
          entry.label.toLowerCase().includes(query) ||
          entry.content.slice(0, 200).toLowerCase().includes(query))
      ) {
        labels.add(entry.label);
        results.push(entry);
      }
    };
    for (const pool of [this.local, this.shared])
      for (const item of pool.items) {
        if (results.length >= 60) break;
        if (pool === this.local || item.note?.chapter !== this.active)
          append(item);
      }
    if (kind === "outline")
      for (const item of this.headings) {
        if (results.length >= 60) break;
        append(item);
      }
    if (kind === "extra")
      for (const s of this.templates)
        append({
          kind: "template",
          label: s.title,
          content: s.body,
          source: "插入模板",
        });
    return results.slice(0, 60);
  }
}

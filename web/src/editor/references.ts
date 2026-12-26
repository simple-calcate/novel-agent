import {
  autocompletion,
  acceptCompletion,
  completionStatus,
  selectedCompletion,
  moveCompletionSelection,
  closeCompletion,
  pickedCompletion,
  startCompletion,
  type CompletionContext,
  type Completion,
} from "@codemirror/autocomplete";
import { Prec, StateEffect, type Text } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  hoverTooltip,
  keymap,
  type ViewUpdate,
} from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import type { Card, Chapter, Margin } from "../host/protocol";
import {
  commentAt,
  definition,
  insertBlock,
  kinds,
  mapNotes,
  noteSpan,
  scanNotes,
  signs,
  trigger,
  type Kind,
} from "./notation";
import "./references.css";

export type Entry = {
  kind: Kind;
  label: string;
  content: string;
  note?: Margin;
  target?: string;
  source: string;
};
type Snippet = { title: string; body: string };
const refresh = StateEffect.define<null>();
const category = (s: string): Kind =>
  s === "person" || s === "outline" || s === "world" || s === "time"
    ? s
    : "extra";
const firstLine = (s: string) =>
  Array.from(s.slice(0, 130).replace(/\s+/g, " ")).slice(0, 44).join("");
// Resolve a mention by longest name, independently of how many entries
// share the same initial. A static index covers the rest of the manuscript.
type Branch = Map<string, Branch> & { entry?: Entry };
class Lexicon {
  readonly items: Entry[] = [];
  readonly root: Branch = new Map();
  add(entry: Entry) {
    this.items.push(entry);
    const { label, kind } = entry;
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
    node.entry ??= entry;
  }
  find(text: string, at: number) {
    let node: Branch | undefined = this.root,
      item: Entry | undefined;
    for (let i = at; i < text.length; i++) {
      node = node.get(text[i]);
      if (!node) break;
      if (node.entry) item = node.entry;
    }
    return item;
  }
}
export class References {
  onJump?: (note: Margin) => void;
  onCard?: (card: Card) => void;
  private explicit?: { kind: Kind; pos: number; chapter: string };
  suggest(view: EditorView, kind: Kind) {
    closeCompletion(view);
    this.explicit = {
      kind,
      pos: view.state.selection.main.head,
      chapter: this.chapter,
    };
    startCompletion(view);
  }
  onUse?: (entry: Entry, action: "read" | "cite") => void;
  private saved = new Map<string, Margin[]>();
  private live: Margin[] = [];
  private chapter = "";
  private cards: Card[] = [];
  private chapters: Chapter[] = [];
  private templates: Snippet[] = [];
  private headings: Entry[] = [];
  private listeners = new Set<() => void>();
  private local = new Lexicon();
  private others = new Lexicon();
  private labels = new Map<string, string>();
  private outside: Margin[] = [];
  private all?: Margin[];
  private notification = false;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  notes = () => (this.all ??= this.live.concat(this.outside));
  get current() {
    return this.live;
  }
  private changed() {
    if (this.notification) return;
    this.notification = true;
    queueMicrotask(() => {
      this.notification = false;
      this.listeners.forEach((fn) => fn());
    });
  }
  reset() {
    this.explicit = undefined;
    this.saved.clear();
    this.live = [];
    this.chapter = "";
    this.all = [];
    this.cards = [];
    this.chapters = [];
    this.headings = [];
    this.labels.clear();
    this.local = new Lexicon();
    this.others = new Lexicon();
    this.outside = [];
  }
  // Refreshing a note re-indexes only the annotated lines. A 5000-chapter
  // catalogue is built once, never walked on a normal prose keystroke.
  configure(cards: Card[], chapters: Chapter[], templates: Snippet[]) {
    this.cards = cards;
    this.chapters = chapters;
    this.templates = templates;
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
    this.index();
  }
  hydrate(notes: Margin[], view?: EditorView) {
    const grouped = new Map<string, Margin[]>();
    for (const note of notes) {
      if (
        note.chapter === this.chapter ||
        !this.labels.has(note.chapter) ||
        this.saved.has(note.chapter)
      )
        continue;
      const rows = grouped.get(note.chapter) ?? [];
      rows.push(note);
      grouped.set(note.chapter, rows);
    }
    for (const [key, rows] of grouped) this.saved.set(key, rows);
    this.index();
    if (view) view.dispatch({ effects: refresh.of(null) });
  }
  open(chapter: string, doc: Text) {
    if (this.labels.has(this.chapter)) this.saved.set(this.chapter, this.live);
    this.chapter = chapter;
    this.live = scanNotes(chapter, doc);
    this.index();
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
  private index() {
    this.outside = [];
    for (const c of this.chapters)
      if (c.id !== this.chapter) {
        const list = this.saved.get(c.id);
        if (list) for (const note of list) this.outside.push(note);
      }
    this.others = this.definitions(this.outside);
    for (const c of this.cards)
      if (c.category !== "reason")
        this.others.add({
          kind: category(c.category),
          label: c.title,
          content: c.content,
          target: c.id,
          source: "作品素材",
        });
    this.local = this.definitions(this.live);
    this.all = undefined;
    this.changed();
  }
  private update(u: ViewUpdate) {
    const next = mapNotes(
      this.chapter,
      this.live,
      u.startState.doc,
      u.state.doc,
      u.changes,
    );
    if (next === this.live) return;
    if (
      next.length === this.live.length &&
      next.every((n, i) => {
        const prev = this.live[i];
        return (
          prev.from === n.from &&
          prev.to === n.to &&
          prev.line === n.line &&
          prev.text === n.text
        );
      })
    )
      return;
    this.live = next;
    this.local = this.definitions(next);
    this.all = undefined;
    this.changed();
  }
  private find(text: string, at: number) {
    const a = this.local.find(text, at),
      b = this.others.find(text, at);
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
    for (const pool of [this.local, this.others])
      for (const item of pool.items) {
        if (results.length >= 60) break;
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
  private choices = (ctx: CompletionContext) => {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const before = line.text.slice(0, ctx.pos - line.from);
    const pending = this.explicit;
    this.explicit = undefined;
    const manual =
      pending &&
      ctx.explicit &&
      pending.pos === ctx.pos &&
      pending.chapter === this.chapter;
    const hit = manual
      ? { kind: pending.kind, width: 0, query: "" }
      : trigger(before.slice(-144));
    if (!hit) return null;
    const from = ctx.pos - hit.width,
      inside = commentAt(before) >= 0;
    const options: Completion[] = this.candidates(hit.kind, hit.query).map(
      (item) => ({
        label: item.label,
        detail: firstLine(item.content) || kinds[item.kind],
        type: item.kind,
        info: () => this.preview(item),
        apply: (view, picked, a, b) => {
          this.onUse?.(item, "cite");
          const prefix = view.state.sliceDoc(view.state.doc.lineAt(a).from, a);
          const text =
            item.kind === "template"
              ? insertBlock(item.content, prefix, true)
              : (inside ? signs[item.kind] : "") + item.label;
          view.dispatch({
            changes: { from: a, to: b, insert: text },
            selection: { anchor: a + text.length },
            annotations: [
              pickedCompletion.of(picked),
              isolateHistory.of("full"),
            ],
            userEvent:
              item.kind === "template" ? "input.template" : "input.reference",
            scrollIntoView: true,
          });
        },
      }),
    );
    if (!options.length) return null;
    return manual
      ? { from, options, validFor: /^[\p{L}\p{N}·_\-]{0,64}$/u }
      : { from, options, filter: false as const };
  };
  private preview(item: Entry) {
    const dom = this.tooltip(item);
    const timer = setTimeout(() => {
      if (dom.isConnected) this.onUse?.(item, "read");
    }, 500);
    return { dom, destroy: () => clearTimeout(timer) };
  }
  private tooltip(item: Entry) {
    const node = document.createElement("div");
    node.className = "definition-text";
    const label = document.createElement("strong"),
      detail = document.createElement("p"),
      source = document.createElement("small");
    label.textContent = signs[item.kind] + " " + item.label;
    detail.textContent = item.content || kinds[item.kind];
    source.textContent =
      kinds[item.kind] +
      " · " +
      item.source +
      (item.note
        ? "　Ctrl 点击看原句"
        : item.target && this.cards.some((c) => c.id === item.target)
          ? "　Ctrl 点击看详情"
          : "");
    node.append(label, detail, source);
    return node;
  }
  private decorate(view: EditorView) {
    const marks = [];
    const hidden = [];
    const seen = new Set<number>();
    for (const range of view.visibleRanges) {
      let line = view.state.doc.lineAt(range.from);
      for (;;) {
        if (!seen.has(line.from)) {
          seen.add(line.from);
          const { text, from, to } = line;
          const i = commentAt(text);
          const span = noteSpan(text);
          if (span) {
            if (span.block)
              marks.push(
                Decoration.line({
                  class:
                    "cm-note-line" +
                    (span.to === text.length ? " empty-thought" : ""),
                }).range(from),
              );
            const marker = Decoration.replace({ inclusive: false }).range(
              from + span.from,
              from + span.to,
            );
            hidden.push(marker);
            marks.push(marker);
            if (from + span.to < to)
              marks.push(
                Decoration.mark({
                  class: "cm-note-text" + (span.block ? "" : " inline-thought"),
                }).range(from + span.to, to),
              );
          }
          if (this.local.root.size || this.others.root.size)
            for (let j = 0; j < text.length; j++) {
              const item = this.find(text, j);
              if (!item) continue;
              const name = item.label;
              marks.push(
                Decoration.mark({
                  class: "cm-reference ref-" + item.kind,
                  attributes: { "data-reference": name },
                }).range(from + j, from + j + name.length),
              );
              j += name.length - 1;
            }
          if (i >= 0)
            for (const m of text
              .slice(i + 2)
              .matchAll(/[@#&+~＠＃＆＋～][\p{L}\p{N}·_\-]{1,64}/gu)) {
              const start = from + i + 2 + m.index!;
              marks.push(
                Decoration.mark({ class: "cm-sigil" }).range(start, start + 1),
              );
            }
        }
        if (line.to >= range.to) break;
        line = view.state.doc.lineAt(line.to + 1);
      }
    }
    return {
      marks: Decoration.set(marks, true),
      hidden: Decoration.set(hidden, true),
    };
  }
  extensions() {
    const index = this;
    return [
      ViewPlugin.fromClass(
        class {
          decorations;
          constructor(view: EditorView) {
            this.decorations = index.decorate(view);
          }
          update(u: ViewUpdate) {
            if (u.docChanged) index.update(u);
            if (
              u.docChanged ||
              u.viewportChanged ||
              u.transactions.some((t) => t.effects.some((e) => e.is(refresh)))
            )
              this.decorations = index.decorate(u.view);
          }
        },
        {
          decorations: (v) => v.decorations.marks,
          provide: (plugin) =>
            EditorView.atomicRanges.of(
              (v) => v.plugin(plugin)?.decorations.hidden ?? Decoration.none,
            ),
        },
      ),
      EditorView.domEventHandlers({
        mousedown: (e) => {
          if (
            e.button !== 0 ||
            !(e.ctrlKey || e.metaKey) ||
            !(e.target instanceof Element)
          )
            return false;
          const target = e.target.closest<HTMLElement>("[data-reference]");
          const entry = this.find(target?.dataset.reference ?? "", 0);
          if (entry?.target && this.onCard) {
            const card = this.cards.find((c) => c.id === entry.target);
            if (card) {
              e.preventDefault();
              this.onCard(card);
              return true;
            }
          }
          if (!entry?.note || !this.onJump) return false;
          e.preventDefault();
          this.onJump(entry.note);
          return true;
        },
      }),
      hoverTooltip(
        (view, pos, side) => {
          const dom = view.domAtPos(Math.max(0, pos + (side < 0 ? -1 : 0)));
          const el = (
            dom.node.nodeType === 1
              ? (dom.node as Element)
              : dom.node.parentElement
          )?.closest<HTMLElement>("[data-reference]");
          const item = this.find(el?.dataset.reference ?? "", 0);
          if (!item || !el) return null;
          const start = view.posAtDOM(el);
          return {
            pos: start,
            end: start + item.label.length,
            above: true,
            create: () => this.preview(item),
          };
        },
        { hoverTime: 280, hideOnChange: true },
      ),
      autocompletion({
        override: [this.choices],
        defaultKeymap: false,
        selectOnOpen: false,
        icons: false,
        activateOnTypingDelay: 45,
        interactionDelay: 0,
        maxRenderedOptions: 12,
        tooltipClass: () => "ref-options",
        optionClass: (c) => "ref-" + c.type,
      }),
      Prec.high(
        keymap.of([
          { key: "Escape", run: closeCompletion },
          { key: "ArrowDown", run: moveCompletionSelection(true) },
          { key: "ArrowUp", run: moveCompletionSelection(false) },
          // A normal Enter *always* remains a newline until the author
          // deliberately selects a suggestion. Tab takes the first match.
          {
            key: "Enter",
            run: (v) => !!selectedCompletion(v.state) && acceptCompletion(v),
          },
          {
            key: "Tab",
            run: (v) => {
              if (completionStatus(v.state) !== "active" || v.composing)
                return false;
              if (!selectedCompletion(v.state))
                moveCompletionSelection(true)(v);
              return acceptCompletion(v);
            },
          },
        ]),
      ),
    ];
  }
}

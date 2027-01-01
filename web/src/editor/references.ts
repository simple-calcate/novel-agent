import { touchInput } from "../host/bridge";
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
  tooltips,
  keymap,
  type ViewUpdate,
} from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import type { Card, Chapter, Margin, Margins } from "../host/protocol";
import {
  commentAt,
  insertBlock,
  kinds,
  mapNotes,
  noteSpan,
  scanNotes,
  signs,
  trigger,
  type Kind,
} from "./notation";
import { ReferenceIndex, type Entry, type Snippet } from "./referenceIndex";
import "./references.css";
export type { Entry } from "./referenceIndex";

const refresh = StateEffect.define<null>();
const firstLine = (s: string) =>
  Array.from(s.slice(0, 130).replace(/\s+/g, " ")).slice(0, 44).join("");
export class References {
  onJump?: (note: Margin) => void;
  onCard?: (card: Card) => void;
  private explicit?: { kind: Kind; pos: number; chapter: string };
  suggest(view: EditorView, kind: Kind) {
    closeCompletion(view);
    this.explicit = {
      kind,
      pos: view.state.selection.main.head,
      chapter: this.index.chapter,
    };
    startCompletion(view);
  }
  onUse?: (entry: Entry, action: "read" | "cite") => void;
  private index = new ReferenceIndex();
  private listeners = new Set<() => void>();
  private notification = false;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  notes = () => this.index.notes();
  outlines = () => this.index.outlines;
  get current() {
    return this.index.current;
  }
  candidates(kind: Kind, query: string) {
    return this.index.candidates(kind, query);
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
    this.index = new ReferenceIndex();
  }
  configure(
    cards: Card[],
    chapters: Chapter[],
    templates: Snippet[],
    view?: EditorView,
  ) {
    if (this.index.configure(cards, chapters, templates)) this.refresh(view);
  }
  private refresh(view?: EditorView) {
    this.changed();
    if (view) view.dispatch({ effects: refresh.of(null) });
  }
  async hydrate(source: Promise<Margins>, openedAt: number, view?: EditorView) {
    // reset() replaces the index even if we immediately reopen the same
    // book. A chapter switch or a renderer change keeps the same index.
    const index = this.index;
    try {
      const result = await source;
      if (index !== this.index) return;
      if (result.revision < openedAt) throw Error("收到的注释版本已过期。");
      if (index.hydrate(result.notes)) this.refresh(view);
    } catch (error) {
      if (index === this.index) throw error;
    }
  }
  open(chapter: string, doc: Text) {
    this.explicit = undefined;
    this.index.open(chapter, scanNotes(chapter, doc));
    this.changed();
  }
  private update(u: ViewUpdate) {
    const next = mapNotes(
      this.index.chapter,
      this.index.current,
      u.startState.doc,
      u.state.doc,
      u.changes,
    );
    if (this.index.edit(next)) this.changed();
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
      pending.chapter === this.index.chapter;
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
      (touchInput
        ? ""
        : item.note
          ? "　Ctrl 点击看原句"
          : item.target && this.index.cards.some((c) => c.id === item.target)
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
          if (this.index.hasMentions)
            for (let j = 0; j < text.length; j++) {
              const item = this.index.find(text, j);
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
          const entry = this.index.find(target?.dataset.reference ?? "", 0);
          if (entry?.target && this.onCard) {
            const card = this.index.cards.find((c) => c.id === entry.target);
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
          const item = this.index.find(el?.dataset.reference ?? "", 0);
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
      // Keep candidates inside the visible manuscript. Android shortens the
      // window for the IME, and the thumb toolbar occupies the last row.
      touchInput
        ? tooltips({
            tooltipSpace(view) {
              const box = view.dom.getBoundingClientRect();
              return {
                left: Math.max(4, box.left),
                right: Math.min(innerWidth - 4, box.right),
                top: Math.max(4, box.top),
                bottom: Math.min(innerHeight - 4, box.bottom - 3),
              };
            },
          })
        : [],
      autocompletion({
        aboveCursor: touchInput,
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

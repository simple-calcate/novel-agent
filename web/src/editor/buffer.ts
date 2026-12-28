import { startCompletion } from "@codemirror/autocomplete";
import {
  ChangeSet,
  EditorState,
  Transaction,
  type Text,
} from "@codemirror/state";
import {
  EditorView,
  keymap,
  placeholder,
  type ViewUpdate,
} from "@codemirror/view";
import {
  isolateHistory,
  defaultKeymap,
  history,
  historyKeymap,
  selectAll,
  undo,
  redo,
  undoDepth,
  redoDepth,
} from "@codemirror/commands";
import {
  openSearchPanel,
  closeSearchPanel,
  search,
  searchKeymap,
  SearchQuery,
} from "@codemirror/search";
import type { Change, Gesture, Input, Op, Selection } from "../host/protocol";
import {
  commentAt,
  countSelection,
  wordDelta,
  proseLine,
  insertBlock,
  noteSpan,
  visibleSource,
  signs,
  type Kind,
} from "./notation";
import { References } from "./references";
import { protectThoughts, atParagraphEdge } from "./boundaries";
import { richClipboard } from "./clipboard";
import { type Place, resumeAt } from "../host/positions";

const phrases = {
  Find: "查找",
  Replace: "替换为",
  next: "下一个",
  previous: "上一个",
  all: "全选",
  "match case": "区分大小写",
  regexp: "正则",
  "by word": "全词",
  replace: "替换",
  "replace all": "全部替换",
  close: "关闭查找",
};
function selected(state: EditorState): Selection {
  const { anchor, head } = state.selection.main;
  return { anchor, head };
}
function source(update: ViewUpdate): Input {
  const tag =
    update.transactions
      .find((t) => t.docChanged)
      ?.annotation(Transaction.userEvent) ?? "";
  if (tag.startsWith("undo")) return "undo";
  if (tag.startsWith("redo")) return "redo";
  if (tag.includes("paste")) return "paste";
  if (tag.includes("cut")) return "cut";
  if (tag.includes("drop")) return "drop";
  if (tag.includes("replace")) return "replace";
  if (tag.startsWith("delete")) return "delete";
  if (tag.includes("compose")) return "composition";
  if (tag.includes("restore")) return "restore";
  if (tag.includes("template")) return "template";
  if (tag.includes("indent")) return "indent";
  if (tag.includes("comment")) return "comment";
  if (tag.includes("assistant")) return "assistant";
  if (tag.includes("reference")) return "reference";
  return "typing";
}
export function patches(before: EditorState, delta: ChangeSet) {
  const changes: Change[] = [];
  delta.iterChanges((from, to, _a, _b, text) => {
    const removed = before.sliceDoc(from, to);
    const inserted = text.toString();
    if (removed !== inserted) changes.push({ from, removed, inserted });
  });
  return changes;
}
type Written = (
  before: Text,
  after: Text,
  head: number,
  via: Input,
  changes: ChangeSet,
) => void;
export type Metrics = {
  words: number;
  selected: number;
  canUndo: boolean;
  canRedo: boolean;
  line: number;
  inComment: boolean;
};
const blank: Metrics = {
  words: 0,
  selected: 0,
  canUndo: false,
  canRedo: false,
  line: 1,
  inComment: false,
};
// Tauri generates a fresh style nonce for each document. Pass it on to
// CodeMirror's runtime sheet without weakening the WebView's style policy.
function editorStyles() {
  const nonce =
    document.head.querySelector<HTMLStyleElement>("style[nonce]")?.nonce;
  return nonce ? EditorView.cspNonce.of(nonce) : [];
}
interface Composition {
  start: EditorState;
  delta: ChangeSet;
  ending: boolean;
}

// One persistent editor per open book. A UI switch moves the DOM node; it never serializes
// the undo history or feeds every keystroke through the React component tree.
export class WritingBuffer {
  readonly references = new References();
  paragraphMode: "think" | "write" = "think";
  private history = new Map<string, EditorState>();
  private cachedSize = 0;
  private listeners = new Set<() => void>();
  private written = new Set<Written>();
  onWritten(listener: Written) {
    this.written.add(listener);
    return () => {
      this.written.delete(listener);
    };
  }
  private compositionListeners = new Set<(active: boolean) => void>();
  onComposition(listener: (active: boolean) => void) {
    this.compositionListeners.add(listener);
    return () => this.compositionListeners.delete(listener);
  }
  private detachContext?: () => void;
  private finishFrame?: number;
  private metrics = blank;
  private composing?: Composition;
  private finishTimer?: ReturnType<typeof setTimeout>;
  private chapter = "";
  private mounted?: EditorView;
  private y = 0;
  private restoreScroll = false;
  private callback: (op: Op) => void;
  private note: (name: Gesture, selection?: Selection) => void;
  constructor(
    onStep: (op: Op) => void,
    record: (name: Gesture, selection?: Selection) => void,
  ) {
    this.callback = onStep;
    this.note = record;
  }
  get view() {
    return this.mounted;
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getMetrics = () => this.metrics;
  private publish(next: Metrics) {
    this.metrics = next;
    this.listeners.forEach((fn) => fn());
  }
  private updateStats(state: EditorState, words: number) {
    const range = state.selection.main;
    const line = state.doc.lineAt(range.head),
      index = commentAt(line.text);
    this.publish({
      words,
      selected: countSelection(state.doc, range.from, range.to),
      line: line.number,
      inComment: index >= 0 && range.head >= line.from + index + 2,
      canUndo: undoDepth(state) > 0,
      canRedo: redoDepth(state) > 0,
    });
  }
  private emit(
    before: EditorState,
    after: EditorState,
    delta: ChangeSet,
    via: Input,
  ) {
    const changes = patches(before, delta);
    if (!changes.length) return;
    const diff = wordDelta(before.doc, after.doc, delta);
    this.callback({
      type: "edit",
      chapter: this.chapter,
      changes,
      via,
      before: selected(before),
      after: selected(after),
    });
    this.updateStats(after, this.metrics.words + diff);
    this.written.forEach((fn) =>
      fn(before.doc, after.doc, after.selection.main.head, via, delta),
    );
  }
  private update(update: ViewUpdate) {
    if (update.docChanged) {
      if (this.composing) {
        this.composing.delta = this.composing.delta.compose(update.changes);
      } else
        this.emit(
          update.startState,
          update.state,
          update.changes,
          source(update),
        );
    } else if (update.selectionSet && !this.composing) {
      this.updateStats(update.state, this.metrics.words);
      if (update.transactions.some((t) => t.isUserEvent("select")))
        this.note("select", selected(update.state));
    }
  }
  // Android Chromium can attach an EditContext to the editable element.
  // Its IME events target that context and never bubble through the DOM.
  // Capture the start state before CodeMirror applies any candidate text.
  private bindInput(view: EditorView) {
    const context = (
      view.contentDOM as HTMLElement & { editContext?: EventTarget | null }
    ).editContext;
    if (!context) return;
    const start = () => this.startComposition(view);
    const end = () => this.endComposition();
    const changed = () => {
      // Some keyboards end a composition by deleting the last candidate.
      if (this.composing && !this.composing.ending && !view.composing)
        this.endComposition();
    };
    context.addEventListener("compositionstart", start, true);
    context.addEventListener("compositionend", end);
    context.addEventListener("textupdate", changed);
    this.detachContext = () => {
      context.removeEventListener("compositionstart", start, true);
      context.removeEventListener("compositionend", end);
      context.removeEventListener("textupdate", changed);
    };
  }
  private startComposition(view: EditorView) {
    this.finishComposition();
    this.composing = {
      start: view.state,
      delta: ChangeSet.empty(view.state.doc.length),
      ending: false,
    };
    this.compositionListeners.forEach((listener) => listener(true));
  }
  private endComposition() {
    if (!this.composing) return;
    this.composing.ending = true;
    // On older Android WebViews CodeMirror reconciles late DOM changes
    // in the next frame. WebKit can send its last input in this same task.
    const settled = () => {
      this.finishTimer = setTimeout(() => this.finishComposition(), 0);
    };
    if (!this.detachContext && /\bAndroid\b/i.test(navigator.userAgent))
      this.finishFrame = requestAnimationFrame(settled);
    else settled();
  }
  finishComposition() {
    clearTimeout(this.finishTimer);
    if (this.finishFrame !== undefined) {
      cancelAnimationFrame(this.finishFrame);
      this.finishFrame = undefined;
    }
    if (this.composing && this.mounted) {
      const { start, delta } = this.composing;
      this.composing = undefined;
      if (!delta.empty)
        this.emit(start, this.mounted.state, delta, "composition");
      this.compositionListeners.forEach((listener) => listener(false));
    }
  }
  finishView() {
    this.finishComposition();
    // A new surface is an intentional pause, even when two edits fall
    // within CodeMirror's typing interval. Keep both undo stacks intact.
    this.mounted?.dispatch({ annotations: isolateHistory.of("full") });
  }
  get position(): Place | undefined {
    const v = this.mounted;
    if (!v) return;
    return {
      head: v.state.selection.main.head,
      top: Math.max(0, v.scrollDOM.scrollTop),
      length: v.state.doc.length,
    };
  }
  load(chapter: string, body: string, words: number, place?: Place) {
    this.finishComposition();
    // A lookup in the next chapter must not destroy this chapter's undo
    // stack. Cache immutable editor states, bounded by both count and text.
    if (this.mounted && this.chapter) {
      const state = this.mounted.state;
      this.history.set(this.chapter, state);
      this.cachedSize += state.doc.length;
    }
    const cached = this.history.get(chapter);
    if (cached) {
      this.history.delete(chapter);
      this.cachedSize -= cached.doc.length;
    }
    while (this.history.size > 6 || this.cachedSize > 1_000_000) {
      const key = this.history.keys().next().value!;
      this.cachedSize -= this.history.get(key)!.doc.length;
      this.history.delete(key);
    }
    this.chapter = chapter;
    const raw = resumeAt(body, place);
    const start = raw === 0 ? 0 : body.lastIndexOf("\n", raw - 1) + 1;
    const end = body.indexOf("\n", raw);
    const span = noteSpan(body.slice(start, end === -1 ? undefined : end));
    const anchor = span?.block ? Math.max(start + span.to, raw) : raw;
    const state =
      cached && cached.sliceDoc() === body
        ? cached.update({
            selection: { anchor },
            annotations: Transaction.addToHistory.of(false),
          }).state
        : EditorState.create({
            doc: body,
            selection: { anchor },
            extensions: [
              editorStyles(),
              history(),
              richClipboard,
              EditorView.clipboardOutputFilter.of(visibleSource),
              EditorState.transactionFilter.of((tr) => {
                const range = tr.newSelection.main;
                if (!range?.empty) return tr;
                const line = tr.newDoc.lineAt(range.head),
                  span = noteSpan(line.text);
                if (!span?.block || range.head >= line.from + span.to)
                  return tr;
                return [
                  tr,
                  {
                    sequential: true,
                    selection: { anchor: line.from + span.to },
                  },
                ];
              }),
              protectThoughts,
              this.references.extensions(),
              EditorView.clipboardInputFilter.of((text, s) => {
                const { from, to } = s.selection.main;
                const line = s.doc.lineAt(from);
                return to > line.to
                  ? text
                  : insertBlock(text, s.sliceDoc(line.from, from));
              }),
              EditorView.lineWrapping,
              EditorState.phrases.of(phrases),
              search({ top: true }),
              EditorView.contentAttributes.of({
                "aria-label": "章节正文",
                spellcheck: "false",
                lang: "zh-CN",
                autocapitalize: "off",
              }),
              placeholder("从这里，写下故事的第一句……"),
              EditorView.updateListener.of((e) => this.update(e)),
              EditorView.domEventObservers({
                compositionstart: (_event, v) => this.startComposition(v),
                compositionend: () => this.endComposition(),
                beforeinput: (ev) => {
                  if (
                    this.composing?.ending &&
                    !ev.isComposing &&
                    !ev.inputType.includes("Composition")
                  )
                    this.finishComposition();
                },
                focus: () => this.note("focus"),
                blur: () => {
                  this.finishComposition();
                  this.note("blur");
                },
                copy: (_e, v) => this.note("copy", selected(v.state)),
              }),
              keymap.of([
                { key: "Enter", run: (v) => !v.composing && this.paragraph() },
                {
                  key: "Backspace",
                  run: (v) =>
                    !v.composing &&
                    (this.backAtNote() || atParagraphEdge(v, false)),
                },
                { key: "Delete", run: (v) => atParagraphEdge(v, true) },
                {
                  key: "ArrowLeft",
                  run: (v) => {
                    const r = v.state.selection.main;
                    if (!r.empty || !r.head) return false;
                    const line = v.state.doc.lineAt(r.head),
                      marker = noteSpan(line.text);
                    if (
                      !marker?.block ||
                      r.head !== line.from + marker.to ||
                      line.from === 0
                    )
                      return false;
                    v.dispatch({
                      selection: { anchor: line.from - 1 },
                      userEvent: "select",
                      scrollIntoView: true,
                    });
                    return true;
                  },
                },
                {
                  key: "Tab",
                  run: () => {
                    this.insert("　　", "indent");
                    return true;
                  },
                },
                ...historyKeymap,
                ...searchKeymap.filter((key) => key.key !== "Mod-f"),
                ...defaultKeymap,
              ]),
            ],
          });
    this.references.open(chapter, state.doc);
    if (this.mounted) this.mounted.setState(state);
    else {
      this.mounted = new EditorView({ state });
      this.bindInput(this.mounted);
    }
    this.y = place?.top ?? 0;
    this.restoreScroll = !!place;
    this.reposition(this.mounted);
    this.updateStats(state, words);
  }
  private reposition(view: EditorView) {
    if (!view.dom.isConnected) return;
    view.scrollDOM.scrollTop = this.y;
    // Layout can change between visits (font, viewport, renderer). Make sure
    // the resumed caret is visible once the editor has its real dimensions.
    if (this.restoreScroll) {
      this.restoreScroll = false;
      view.dispatch({
        effects: EditorView.scrollIntoView(view.state.selection.main.head, {
          y: "nearest",
          yMargin: 36,
        }),
      });
    }
    view.requestMeasure();
  }
  attach(parent: HTMLElement) {
    const view = this.mounted;
    if (!view) return;
    parent.appendChild(view.dom);
    this.reposition(view);
    // Reparenting clears the real selection even if CodeMirror still has
    // matching DOM nodes cached. Reconcile before the first selectionchange
    // can turn that temporary caret at offset zero into an edit.
    const { anchor, head } = view.state.selection.main;
    view.focus();
    const selection = view.dom.ownerDocument.getSelection();
    if (view.hasFocus && selection) {
      const a = view.domAtPos(anchor);
      const b = anchor === head ? a : view.domAtPos(head);
      if (
        selection.anchorNode !== a.node ||
        selection.anchorOffset !== a.offset ||
        selection.focusNode !== b.node ||
        selection.focusOffset !== b.offset
      ) {
        selection.setBaseAndExtent(a.node, a.offset, b.node, b.offset);
      }
    }
    return () => {
      this.y = view.scrollDOM.scrollTop;
      view.dom.remove();
    };
  }
  focus() {
    this.mounted?.focus();
  }
  fitCaret() {
    const view = this.mounted;
    if (!view?.hasFocus || !view.state.selection.main.empty) return;
    const height = view.scrollDOM.clientHeight;
    if (!height) return;
    view.dispatch({
      effects: EditorView.scrollIntoView(view.state.selection.main.head, {
        y: "nearest",
        yMargin: Math.min(28, Math.floor(height / 6)),
      }),
    });
  }
  destroy() {
    this.finishComposition();
    this.detachContext?.();
    this.detachContext = undefined;
    this.mounted?.destroy();
    this.mounted = undefined;
    this.history.clear();
    this.cachedSize = 0;
    this.references.reset();
    this.y = 0;
    this.chapter = "";
    this.publish(blank);
  }
  get text() {
    return this.mounted?.state.sliceDoc() ?? "";
  }
  // Paragraph intent belongs to the requested destination. A plain split
  // inside existing prose must never turn its suffix into a private thought.
  paragraph(forceProse = false) {
    const v = this.mounted;
    if (!v || v.composing) return false;
    this.finishComposition();
    const { from, to } = v.state.selection.main;
    const line = v.state.doc.lineAt(to);
    const marker = noteSpan(line.text);
    const inThought = !!marker && to >= line.from + marker.to;
    const atEnd = to === line.to;
    if (
      forceProse &&
      from === to &&
      inThought &&
      marker?.block &&
      !line.text.slice(marker.to).trim()
    ) {
      this.focus();
      return this.toggleComment();
    }
    const thought =
      !forceProse && (atEnd ? this.paragraphMode === "think" : inThought);
    const insert = thought ? "\n// " : "\n";
    v.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length },
      annotations: isolateHistory.of("full"),
      userEvent: thought ? "input.comment" : "input.type",
      scrollIntoView: true,
    });
    this.focus();
    return true;
  }
  private backAtNote() {
    const v = this.mounted!;
    const r = v.state.selection.main;
    if (!r.empty) return false;
    const line = v.state.doc.lineAt(r.head),
      marker = noteSpan(line.text);
    if (!marker || r.head !== line.from + marker.to) return false;
    v.dispatch({
      changes: { from: line.from + marker.from, to: r.head },
      selection: { anchor: line.from + marker.from },
      annotations: isolateHistory.of("full"),
      userEvent: "input.comment",
      scrollIntoView: true,
    });
    return true;
  }
  mention(kind: Kind) {
    const v = this.mounted;
    if (!v || v.composing) return false;
    this.finishComposition();
    const r = v.state.selection.main;
    const line = v.state.doc.lineAt(r.to);
    const before = v.state.sliceDoc(line.from, r.to);
    const canSuggest = !!this.references.candidates(kind, "").length;
    this.focus();
    if (!r.empty) {
      // Capture a selected name beside the paragraph, never over it. A
      // single undo must restore both the selection and the original line.
      if (r.from < line.from || r.to - r.from > 128) return false;
      const name = v.state.sliceDoc(r.from, r.to).trim();
      if (
        !name ||
        name.length > 64 ||
        /[:：]/u.test(name) ||
        noteSpan(line.text)
      )
        return false;
      this.namedThought(signs[kind] + name + "：");
    } else if (commentAt(before) < 0) {
      if (canSuggest) this.references.suggest(v, kind);
      else this.namedThought(signs[kind]);
    } else {
      v.dispatch({
        ...v.state.replaceSelection(signs[kind]),
        userEvent: "input.reference",
        scrollIntoView: true,
      });
      if (canSuggest) startCompletion(v);
    }
    return true;
  }
  private namedThought(label: string) {
    const v = this.mounted!;
    const line = v.state.doc.lineAt(v.state.selection.main.to);
    const insert = (line.text.trim() ? "\n" : "") + "// " + label;
    v.dispatch({
      changes: { from: line.to, insert },
      selection: { anchor: line.to + insert.length },
      annotations: isolateHistory.of("full"),
      userEvent: "input.comment",
      scrollIntoView: true,
    });
    this.focus();
  }
  // Keep the author’s prose and selection intact. Every line, including
  // blank lines in a multiline proposal, must stay out of the clean copy.
  assistantNote(text: string) {
    const v = this.mounted;
    if (!v || v.composing) throw Error("请先完成当前输入。");
    this.finishComposition();
    const { main } = v.state.selection;
    const line = v.state.doc.lineAt(main.to);
    const marker = noteSpan(line.text);
    const content = text
      .trim()
      .replace(/\r\n?/gu, "\n")
      .split("\n")
      .map((s) => "// " + s.replace(/^\s*[/／]{2} ?/u, ""))
      .join("\n");
    const fillNote =
      main.empty && marker?.block && !line.text.slice(marker.to).trim();
    const blank = main.empty && !line.text.trim();
    // A selection ending at the beginning of another paragraph includes
    // the newline, not that paragraph. Keep it beneath the selected lines.
    const beforeLine = blank || (!main.empty && main.to === line.from);
    const from = fillNote || beforeLine ? line.from : line.to;
    const insert = fillNote
      ? content
      : beforeLine
        ? content + "\n"
        : "\n" + content;
    v.dispatch({
      changes: { from, to: fillNote ? line.to : from, insert },
      selection:
        fillNote || blank
          ? { anchor: from + insert.length + (blank ? main.head - from : 0) }
          : v.state.selection,
      annotations: isolateHistory.of("full"),
      userEvent: "input.assistant",
      scrollIntoView: true,
    });
    this.focus();
  }
  comment() {
    if (!this.mounted) return;
    this.finishComposition();
    this.namedThought("");
  }
  toggleComment() {
    const v = this.mounted;
    if (!v || v.composing) return false;
    this.finishComposition();
    const { from, to } = v.state.selection.main;
    const doc = v.state.doc;
    const first = doc.lineAt(from),
      last = doc.lineAt(to);
    const lines = [];
    for (let i = first.number; i <= last.number; i++) {
      const line = doc.line(i);
      if (line.from === to && to !== from) break;
      lines.push(line);
    }
    const remove = lines.every((l) => /^\s*[/／]{2}/u.test(l.text));
    const changes = lines
      .filter((line) => remove || !noteSpan(line.text)?.block)
      .map((line) => {
        const pos = line.from + line.text.length - line.text.trimStart().length;
        if (!remove) return { from: pos, insert: "// " };
        const after = pos + 2;
        return {
          from: pos,
          to: after + (doc.sliceString(after, after + 1) === " " ? 1 : 0),
          insert: "",
        };
      });
    v.dispatch({
      changes,
      selection:
        from === to
          ? { anchor: v.state.changes(changes).mapPos(from, 1) }
          : undefined,
      userEvent: "input.comment",
      annotations: isolateHistory.of("full"),
      scrollIntoView: true,
    });
    return true;
  }
  reveal(from: number, to = from) {
    const v = this.mounted;
    if (!v) return;
    // A jump may have been saved by an earlier window. Clamp both ends,
    // including backward selections, to real character boundaries.
    const at = (pos: number) => {
      const point = Math.max(0, Math.min(pos, v.state.doc.length));
      return point > 0 &&
        /[\uDC00-\uDFFF]/.test(v.state.sliceDoc(point, point + 1))
        ? point - 1
        : point;
    };
    from = at(from);
    to = at(to);
    v.dispatch({
      selection: { anchor: from, head: to },
      userEvent: "select",
      effects: EditorView.scrollIntoView(from, { y: "center" }),
    });
    this.focus();
  }
  anchor(includeCaret = false) {
    const s = this.mounted?.state;
    if (!s || (s.selection.main.empty && !includeCaret)) return null;
    const { from, to } = s.selection.main;
    // Preserve complete surrogate pairs when truncating the stored quote.
    const end = Math.min(from + 3500, to);
    const quote = s.sliceDoc(from, end).replace(/[\uD800-\uDBFF]$/u, "");
    return { chapter: this.chapter, selection: selected(s), quote };
  }
  undo() {
    if (this.mounted) {
      undo(this.mounted);
      this.focus();
    }
  }
  redo() {
    if (this.mounted) {
      redo(this.mounted);
      this.focus();
    }
  }
  insert(
    text: string,
    method: "template" | "indent" | "assistant" = "template",
  ) {
    const v = this.mounted;
    if (!v) return;
    this.finishComposition();
    const pos = v.state.selection.main.from;
    if (method === "template" || method === "assistant")
      text = insertBlock(
        text,
        v.state.sliceDoc(v.state.doc.lineAt(pos).from, pos),
        method === "template",
      );
    v.dispatch({
      ...v.state.replaceSelection(text),
      annotations:
        method === "assistant" ? isolateHistory.of("full") : undefined,
      userEvent: "input." + method,
      scrollIntoView: true,
    });
    this.focus();
  }
  restore(body: string) {
    const v = this.mounted;
    if (!v || body === this.text) return;
    this.finishComposition();
    v.dispatch({
      changes: { from: 0, to: v.state.doc.length, insert: body },
      selection: { anchor: 0 },
      userEvent: "input.restore",
      scrollIntoView: true,
    });
  }
  endFind() {
    if (this.mounted) closeSearchPanel(this.mounted);
  }
  find(query?: string) {
    const v = this.mounted;
    if (!v) return;
    this.note("find");
    if (query) {
      const hit = new SearchQuery({ search: query, literal: true })
        .getCursor(v.state)
        .next();
      if (!hit.done) this.reveal(hit.value.from, hit.value.to);
      else this.focus();
      return;
    }
    openSearchPanel(v);
  }
  // A separate read-only, virtualized view keeps a proof of long chapters
  // cheap. Editing state, selection, scroll position and history never move.
  preview(parent: HTMLElement, edit: (sourcePos: number) => void) {
    const view = this.mounted!;
    const source = view.state.doc,
      head = view.state.selection.main.head;
    const lines: string[] = [],
      offsets: number[] = [];
    let start = 0,
      here = 0;
    for (const line of source.iterLines()) {
      const body = proseLine(line);
      if (body !== null) {
        if (start <= head) here = lines.length;
        lines.push(body);
        offsets.push(start);
      }
      start += line.length + 1;
    }
    const raw = (v: EditorView, pos: number) => {
      const row = v.state.doc.lineAt(pos);
      return (offsets[row.number - 1] ?? head) + pos - row.from;
    };
    const preview = new EditorView({
      parent,
      doc: lines.join("\n"),
      extensions: [
        editorStyles(),
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        keymap.of([{ key: "Mod-a", run: selectAll }]),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({
          "aria-label": "正文预览",
          "aria-readonly": "true",
          lang: "zh-CN",
          tabindex: "0",
        }),
        EditorView.domEventHandlers({
          dblclick: (e, v) => {
            const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
            if (pos === null) return false;
            edit(raw(v, pos));
            return true;
          },
          copy: (_e, v) => {
            const { anchor, head } = v.state.selection.main;
            this.note("copy", { anchor: raw(v, anchor), head: raw(v, head) });
            return false;
          },
        }),
      ],
    });
    preview.contentDOM.focus({ preventScroll: true });
    if (here > 0)
      preview.dispatch({
        effects: EditorView.scrollIntoView(
          preview.state.doc.line(here + 1).from,
          { y: "center" },
        ),
      });
    return preview;
  }
}

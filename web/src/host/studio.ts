import { useSyncExternalStore } from "react";
import type { Frontend } from "./views";
export type { Frontend } from "./views";
import type { WritingBuffer } from "../editor/buffer";
import { Updates } from "./updates";
import { WritingRhythm } from "../editor/rhythm";
import {
  defaultRhythm,
  rhythmOptions,
  type RhythmOptions,
} from "../editor/rhythmOptions";
import type {
  Ack,
  Anchor,
  Backup,
  Card,
  Chapter,
  Client,
  Create,
  Gesture,
  Growth,
  Use,
  HistoryFilter,
  Hit,
  Margin,
  Methods,
  InitialChapter,
  Op,
  Project,
  SampleOptions,
  TrainingRequest,
  Selection,
  Summary,
  Version,
} from "./protocol";
import {
  type Boot,
  type ModuleChoice,
  type FileFormat,
  call,
  explain,
  android,
  touchInput,
  desktop,
  transport,
  saveText,
  safeName,
  saveExport,
} from "./bridge";
import {
  accessDraft,
  busyDraftKeys,
  hasChanges,
  draftKey,
  type Pending,
  SaveQueue,
  type Status,
  newId,
  recoveryEntries,
  reserveDraft,
} from "./queue";
import { display, type Bindings, type Command } from "./shortcuts";
import { definition, visibleSource } from "../editor/notation";
import { clearArt } from "./artwork";
import { Positions } from "./positions";
import {
  acknowledged,
  activeChapter,
  committedChange,
  visited,
} from "./manuscript";

export type Page =
  | "library"
  | "shelf"
  | "cards"
  | "history"
  | "growth"
  | "publish"
  | "trash"
  | "write";
export type Preferences = RhythmOptions & {
  view: string;
  alternateView?: string;
  options?: Record<string, unknown>;
  dailyGoal?: number;
  theme: "paper" | "night";
  font: "serif" | "sans";
  size: number;
  spacing: number;
  indent: boolean;
  sidebar: boolean;
  mode: "shelf" | "list";
  guideDone: boolean;
  rail: boolean;
  rememberPosition: boolean;
  continueWriting: boolean;
  recordNewBooks: boolean;
  writingHint: boolean;
  paragraphMode: "think" | "write";
  shortcuts: Bindings;
  touchTools?: string[];
  assistantHidden: boolean;
};
const defaults: Omit<Preferences, "view"> = {
  theme: "paper",
  font: "serif",
  size: 18,
  spacing: 2.05,
  indent: true,
  sidebar: false,
  mode: "shelf",
  guideDone: false,
  rail: true,
  rememberPosition: true,
  continueWriting: false,
  recordNewBooks: true,
  writingHint: true,
  paragraphMode: "think",
  shortcuts: {},
  assistantHidden: false,
  ...defaultRhythm,
};
type Panel = "cards" | "history" | "chapters" | "none";
export type BookRef = Summary | Project;
export function bookVersion(book: BookRef): Version {
  return { id: "doc" in book ? book.doc.id : book.id, revision: book.revision };
}
export type Imported = {
  title: string;
  chapters: InitialChapter[];
  backup?: Backup;
};
type Form =
  | { type: "create"; imported?: Imported }
  | { type: "details"; book: BookRef }
  | { type: "chapter"; chapter?: Chapter }
  | {
      type: "card";
      card?: Card;
      category?: string;
      anchor?: Anchor;
      target?: string;
    }
  | { type: "export"; book: BookRef; format?: FileFormat }
  | {
      type: "confirm";
      title: string;
      info: string;
      button: string;
      danger?: boolean;
      action: () => Promise<void>;
    }
  | {
      type: "settings";
      tab?: "writing" | "interface" | "system" | "keys" | "assistant" | "about";
    }
  | { type: "publish" }
  | { type: "search" | "guide" | "checkpoint" | "recovery" | "help" | "growth" }
  | { type: "replay"; book: BookRef; seq: number; filter: HistoryFilter };
export interface UiState {
  page: Page;
  prefs: Preferences;
  books: Summary[];
  project: Project | null;
  historyId: string;
  deskId?: string;
  panel: Panel;
  focus: boolean;
  modal: Form | null;
  status: Status;
  busy: boolean;
  toast: { message: string; error: boolean } | null;
  activeCategory: string;
  returnTo?: { chapter: string; head: number; anchor: number };
  reading?: boolean;
  growth?: Growth;
  savingGrowth?: boolean;
  assistantOpen?: boolean;
  assistantName?: string;
  floating?: boolean;
  changingFloat?: boolean;
  assistantRequest?: { prompt: string; label: string; selection: boolean };
  materialHint?: string;
  materialSearch?: { text: string };
}
const saved: Status = { state: "saved", message: "", durable: true };
const loadWritingBuffer = () => import("../editor/buffer");

export class Studio {
  private listeners = new Set<() => void>();
  private bookCleanup = new Set<(id: string) => void>();
  // Modules storing book-scoped preferences can discard them on permanent
  // erasure. Moving a book to the trash must leave these preferences intact.
  onBookErased = (fn: (id: string) => void) => {
    this.bookCleanup.add(fn);
    return () => {
      this.bookCleanup.delete(fn);
    };
  };
  private state: UiState;
  private toasting?: ReturnType<typeof setTimeout>;
  private queue?: SaveQueue;
  private pendingChange?: Op;
  private otherWriters = new Set<string | undefined>();
  private session = newId();
  private editor?: WritingBuffer;
  readonly rhythm = new WritingRhythm();
  readonly updates = new Updates();
  private readonly positions: Positions;
  get buffer(): WritingBuffer {
    if (!this.editor) throw Error("尚未打开作品。");
    return this.editor;
  }
  readonly boot: Boot;
  readonly views: readonly Frontend[];
  private readonly methods: ReadonlySet<string>;
  supports(...required: readonly (keyof Methods)[]) {
    return required.every((method) => this.methods.has(method));
  }
  readonly key: string;
  readonly prefKey: string;
  private closing = false;
  constructor(boot: Boot, views: readonly Frontend[], books: Summary[]) {
    this.boot = boot;
    this.methods = new Set(boot.plan.modules.flatMap((m) => m.methods));
    this.views = views;
    this.positions = new Positions(boot.workspace, localStorage);
    this.key = draftKey(boot.workspace, this.session);
    this.prefKey = "yanzhou:preferences:" + boot.workspace;
    let prefs = { ...defaults, view: views[0].id };
    try {
      prefs = {
        ...prefs,
        ...JSON.parse(localStorage.getItem(this.prefKey) ?? "{}"),
      };
    } catch {
      /* use defaults */
    }
    Object.assign(prefs, rhythmOptions(prefs));
    if (!views.some((v) => v.id === prefs.view)) prefs.view = views[0].id;
    this.state = {
      prefs,
      page: "library",
      project: null,
      books,
      historyId: "",
      panel: "none",
      focus: false,
      modal: null,
      status: saved,
      busy: false,
      toast: null,
      activeCategory: "",
    };
    this.applyPrefs();
  }
  private installExtensions({ workspace, plan, builtinOnly }: Boot) {
    const before = this.boot.plan;
    const changed =
      before.fingerprint !== plan.fingerprint ||
      !!this.boot.builtinOnly !== !!builtinOnly;
    if (workspace !== this.boot.workspace || plan.api !== before.api)
      throw Error("书房或接口版本已变化，请重新打开软件。");
    const updated = new Set(plan.modules.flatMap((m) => m.methods));
    if (
      updated.size !== this.methods.size ||
      !Array.from(this.methods).every((m) => updated.has(m))
    )
      throw Error("接口已变化，请重新打开软件。");
    this.boot.plan = plan;
    this.boot.builtinOnly = builtinOnly;
    const { project, activeCategory } = this.state;
    if (project && this.editor)
      this.editor.references.configure(
        project.doc.cards,
        project.doc.chapters,
        plan.contributions.snippets,
        this.editor.view,
      );
    this.update({
      activeCategory: plan.contributions.cards.some(
        (g) => g.id === activeCategory,
      )
        ? activeCategory
        : "",
    });
    return changed;
  }
  // Serialize local changes and invalidations. A slow boot response from a
  // sibling tab must never replace a newer plan in this editor.
  private planChanges: Promise<unknown> = Promise.resolve();
  private queuePlanChange<T>(action: () => Promise<T>) {
    const next = this.planChanges.then(action);
    this.planChanges = next.catch(() => {});
    return next;
  }
  private planChannel?: BroadcastChannel;
  watchExtensions() {
    if (typeof BroadcastChannel === "undefined") return;
    let channel: BroadcastChannel;
    try {
      channel = new BroadcastChannel("yanzhou:modules:" + this.boot.workspace);
    } catch {
      // Some embedded views disable cross-window storage. Local switching
      // and explicit refresh still work in that environment.
      return;
    }
    this.planChannel = channel;
    channel.onmessage = () => {
      // Only ask our own host for data, never install a broadcast payload.
      void this.queuePlanChange(async () => {
        const latest = await call("system.boot", {});
        if (
          latest.plan.fingerprint !== this.boot.plan.fingerprint ||
          !!latest.builtinOnly !== !!this.boot.builtinOnly
        )
          this.installExtensions(latest);
      }).catch((e) => this.toast(explain(e), true));
    };
    return () => {
      channel.close();
      this.planChannel = undefined;
    };
  }
  reloadExtensions(choice?: ModuleChoice) {
    const fingerprint = this.boot.plan.fingerprint;
    return this.queuePlanChange(async () => {
      await this.flush();
      const boot = choice
        ? await call("system.select", { ...choice, fingerprint })
        : await call("system.reload", {});
      const changed = this.installExtensions(boot);
      if (changed) this.planChannel?.postMessage("refresh");
      return changed;
    });
  }
  async initDrafts() {
    await reserveDraft(this.key);
    window.addEventListener("pagehide", () => {
      this.closing = true;
    });
    window.addEventListener("pageshow", (e) => {
      this.closing = false;
      if (e.persisted)
        void reserveDraft(this.key).catch((e) => this.toast(explain(e), true));
    });
    await this.checkDrafts(false);
  }
  private get recentKey() {
    return "yanzhou:last:" + this.boot.workspace;
  }
  private rememberBook(p: Project) {
    if (
      !p.revision ||
      p.doc.origin === "sample" ||
      !this.state.prefs.rememberPosition
    )
      return;
    try {
      const last = localStorage.getItem(this.recentKey);
      if (last && last !== p.doc.id)
        localStorage.setItem(this.recentKey + ":previous", last);
      localStorage.setItem(this.recentKey, p.doc.id);
    } catch {
      /* Recent works also fall back to last edit time. */
    }
  }
  recentBooks() {
    const books = this.state.books.filter(
      (b) => !b.trashed && b.origin !== "sample",
    );
    if (!this.state.prefs.rememberPosition) return books.slice(0, 2);
    try {
      const ids = [
        localStorage.getItem(this.recentKey),
        localStorage.getItem(this.recentKey + ":previous"),
      ];
      const recent = ids
        .map((id) => books.find((b) => b.id === id))
        .filter((b): b is Summary => !!b);
      return [...new Set([...recent, ...books])].slice(0, 2);
    } catch {
      return books.slice(0, 2);
    }
  }
  lastBook() {
    return this.recentBooks()[0];
  }
  deskBook() {
    const { books, deskId } = this.state;
    return (
      (deskId ? books.find((b) => b.id === deskId && !b.trashed) : undefined) ??
      this.lastBook()
    );
  }
  commandTitle(title: string, id: Command) {
    const key = this.keyLabel(id);
    return key ? title + " (" + key + ")" : title;
  }
  keyLabel(id: Command) {
    return touchInput ? "" : display(this.state.prefs.shortcuts, id);
  }
  private growthTimer?: ReturnType<typeof setTimeout>;
  private growthRequest = 0;
  async refreshGrowth() {
    if (!this.supports("growth.summary") || this.get().savingGrowth) return;
    const serial = ++this.growthRequest;
    try {
      const growth = await call("growth.summary", {});
      if (serial === this.growthRequest) this.update({ growth });
    } catch (e) {
      if (serial === this.growthRequest) this.toast(explain(e), true);
    }
  }
  async configureGrowth(enabled: boolean, clear = false) {
    if (this.get().savingGrowth) throw Error("正在保存统计偏好，请稍后重试。");
    ++this.growthRequest;
    this.update({ savingGrowth: true });
    try {
      await this.flush();
      const growth = await call("growth.configure", { enabled, clear });
      if (clear || !enabled) this.rhythm.reset();
      this.update({ growth });
    } finally {
      this.update({ savingGrowth: false });
    }
  }
  async start() {
    const midnight = () => {
      void this.refreshGrowth();
      const next = new Date();
      next.setHours(24, 0, 1, 0);
      setTimeout(midnight, Math.max(1000, next.getTime() - Date.now()));
    };
    if (this.supports("growth.summary")) {
      midnight();
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) void this.refreshGrowth();
      });
    }
    if (
      this.state.modal ||
      !this.state.prefs.continueWriting ||
      !this.currentView.requires.includes("manuscript.commit")
    )
      return;
    const last = this.lastBook();
    if (last) await this.open(last.id);
    else await this.blank();
  }
  blank = () =>
    this.guard(async () => {
      if (this.state.project?.revision === 0 && !this.dirty) {
        this.close();
        this.buffer.focus();
        return;
      }
      await this.leave();
      await this.refresh();
      const names = new Set(this.state.books.map((b) => b.details.title));
      let title = "未命名";
      for (let i = 2; names.has(title); i++) title = "未命名 " + i;
      const chapter = newId();
      const recording = this.state.prefs.recordNewBooks;
      await this.enter({
        revision: 0,
        updatedAt: 0,
        epoch: recording ? 1 : 0,
        recording,
        trashed: false,
        doc: {
          id: newId(),
          active: chapter,
          origin: "original",
          cards: [],
          chapters: [{ id: chapter, title: "第一章", words: 0 }],
          details: {
            title,
            genre: "其他",
            goal: 0,
            synopsis: "",
            cover: "ink",
          },
        },
      });
      this.focusSoon();
    });
  private focusSoon() {
    requestAnimationFrame(() => {
      if (
        !this.state.modal &&
        this.state.project &&
        !this.state.busy &&
        !this.state.reading &&
        !this.state.assistantOpen &&
        !document.activeElement?.matches("input,textarea,select")
      )
        this.editor?.focus();
    });
  }
  async checkDrafts(manual = true) {
    this.otherWriters = await busyDraftKeys();
    if (!manual) {
      // Some WebViews blur just before a reload. An unacknowledged focus
      // event isn't an unsaved manuscript; transparently retry it under lock.
      for (const { key, value } of this.recoveries()) {
        if (hasChanges(value)) continue;
        try {
          await accessDraft(key, value, () =>
            new SaveQueue(value, key, localStorage, () => {}).flush(),
          );
        } catch {
          /* An orphaned gesture may no longer refer to a live revision. */
        }
      }
    }
    if (manual || this.recoveries().some((d) => hasChanges(d.value)))
      this.show({ type: "recovery" });
  }
  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => {
      this.listeners.delete(f);
    };
  };
  get = () => this.state;
  update(patch: Partial<UiState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }
  private applyPrefs() {
    const prefs = this.state.prefs;
    const root = document.documentElement;
    root.dataset.platform = transport;
    root.dataset.theme = prefs.theme;
    root.dataset.interface = prefs.view;
    root.style.setProperty("--writing-size", prefs.size + "px");
    root.style.setProperty("--writing-spacing", String(prefs.spacing));
    root.style.setProperty(
      "--writing-font",
      prefs.font === "serif" ? "var(--serif)" : "var(--sans)",
    );
    root.style.setProperty("--writing-indent", prefs.indent ? "2em" : "0");
    if (this.editor) this.editor.paragraphMode = prefs.paragraphMode;
    this.editor?.view?.requestMeasure();
  }
  preferences(patch: Partial<Preferences>) {
    const prefs = { ...this.state.prefs, ...patch };
    if (
      prefs.view !== this.state.prefs.view &&
      !this.views.some((v) => v.id === prefs.view)
    ) {
      this.toast("这套界面未注册，已保留当前界面。", true);
      return;
    }
    if (
      patch.recordNewBooks !== undefined &&
      this.state.project?.revision === 0 &&
      !this.dirty
    )
      this.configureBlank(patch.recordNewBooks);
    if (patch.rememberPosition === false) {
      this.positions.forget();
      try {
        localStorage.removeItem(this.recentKey);
        localStorage.removeItem(this.recentKey + ":previous");
      } catch {
        /* optional */
      }
    }
    if (prefs.view !== this.state.prefs.view) {
      this.editor?.finishView();
      this.gesture("switchView", undefined, prefs.view);
    }
    this.update({ prefs });
    this.applyPrefs();
    try {
      localStorage.setItem(this.prefKey, JSON.stringify(prefs));
    } catch {
      this.toast("无法保存偏好设置。", true);
    }
  }
  get currentView() {
    return (
      this.views.find((v) => v.id === this.state.prefs.view) ?? this.views[0]
    );
  }
  toggleCatalog = () => {
    if (
      this.currentView.catalog === "drawer" ||
      matchMedia("(max-width: 830px)").matches
    )
      this.togglePanel("chapters");
    else this.preferences({ sidebar: !this.state.prefs.sidebar });
  };
  // The shortcut is reversible. A specific choice in settings replaces the pair.
  alternateView() {
    const { view, alternateView } = this.state.prefs;
    const others = this.views.filter((v) => v.id !== view);
    return (
      others.find((v) => v.id === alternateView) ?? others[0] ?? this.views[0]
    );
  }
  switchView(id?: string) {
    const view =
      id === undefined
        ? this.alternateView()
        : this.views.find((v) => v.id === id);
    if (!view) {
      this.toast("这套界面未注册，已保留当前界面。", true);
      return;
    }
    const previous = this.state.prefs.view;
    if (view.id !== previous)
      this.preferences({ view: view.id, alternateView: previous });
    if (this.state.project) this.focusSoon();
    this.close();
    this.toast("已切换至「" + view.name + "」");
  }
  toggleTheme() {
    this.preferences({
      theme: this.state.prefs.theme === "paper" ? "night" : "paper",
    });
  }
  toast(message: string, error = false) {
    clearTimeout(this.toasting);
    this.update({ toast: { message, error } });
    this.toasting = setTimeout(
      () => this.update({ toast: null }),
      error ? 7500 : 2700,
    );
  }
  show(modal: Form) {
    this.editor?.finishComposition();
    if (modal.type === "card" && modal.card && this.state.project) {
      const { category, title, id, chapter } = modal.card;
      this.consult("read", category, title, { target: id, chapter });
    }
    if (modal.type === "growth") void this.refreshGrowth();
    this.update({ modal });
  }
  close() {
    if (!android && this.state.modal && this.state.project) this.focusSoon();
    this.update({ modal: null });
  }
  guard = async (job: () => Promise<void>) => {
    if (this.state.busy) return;
    this.update({ busy: true });
    try {
      await job();
    } catch (e) {
      this.toast(explain(e), true);
    } finally {
      this.update({ busy: false });
    }
  };
  private shelfRequest = 0;
  async refresh() {
    const serial = ++this.shelfRequest;
    const books = await call("book.list", {});
    if (serial === this.shelfRequest) this.update({ books });
  }
  private onSave = (status: Status, ack?: Ack) => {
    const p = this.state.project;
    if (!p || !ack) {
      this.update({ status });
      return;
    }
    if (!p.revision) this.rememberBook({ ...p, revision: ack.revision });
    const counted = Object.keys(ack.words).length > 0;
    if (counted && !this.growthTimer) {
      this.growthTimer = setTimeout(() => {
        this.growthTimer = undefined;
        void this.refreshGrowth();
      }, 600);
    }
    this.update({ status, project: acknowledged(p, ack) });
    if (!this.pendingChange && !this.dirty && counted) this.remember();
  };
  private makeQueue(p: Project) {
    this.queue = new SaveQueue(
      {
        id: p.doc.id,
        revision: p.revision,
        session: this.session,
        ...(p.revision === 0
          ? {
              firstPage: {
                details: p.doc.details,
                chapter: p.doc.active,
                title: p.doc.chapters[0].title,
                recording: p.recording,
              },
            }
          : {}),
        sending: null,
        steps: [],
      },
      this.key,
      localStorage,
      this.onSave,
    );
  }
  enqueue(op: Op) {
    if (!this.state.project?.revision && !this.queue?.dirty) {
      if (op.type === "gesture" || op.type === "consult") return;
      if (this.state.project?.recording && this.queue) {
        const { fingerprint, version } = this.boot.plan;
        this.queue.push({
          type: "gesture",
          name: "open",
          chapter: this.state.project.doc.active,
          client: {
            host: transport,
            view: this.state.prefs.view,
            engine: version,
            fingerprint,
          },
        });
      }
    }
    if (op.type === "edit" && this.state.returnTo?.chapter === op.chapter) {
      const back = this.state.returnTo;
      const map = (pos: number) =>
        op.changes.reduce(
          (n, c) =>
            pos <= c.from
              ? n
              : n +
                c.inserted.length -
                Math.min(pos - c.from, c.removed.length),
          pos,
        );
      this.update({
        returnTo: { ...back, head: map(back.head), anchor: map(back.anchor) },
      });
    }
    this.queue?.push(op);
  }
  consult(
    action: Use,
    category: string,
    label: string,
    at: { chapter?: string | null; target?: string; line?: number } = {},
  ) {
    const p = this.state.project;
    if (!p?.recording || this.closing || !this.queue || this.pendingChange)
      return;
    if (at.chapter && !p.doc.chapters.some((c) => c.id === at.chapter)) return;
    const text = Array.from(label.replace(/[\p{C}\s]+/gu, " ").trim())
      .slice(0, 150)
      .join("");
    if (!text) return;
    this.enqueue({
      type: "consult",
      action,
      category,
      label: text,
      chapter: at.chapter ?? p.doc.active,
      target: at.target,
      line: at.line,
    });
  }
  private readNote(note: Margin) {
    const named = definition(note.text);
    this.consult("read", named?.kind ?? "note", named?.label ?? note.text, {
      chapter: note.chapter,
      line: note.line,
    });
  }
  study(note: Margin) {
    this.readNote(note);
    return this.jump(note.chapter, note.to);
  }
  askAbout(label: string, prompt: string, selection = false) {
    this.editor?.finishComposition();
    this.update({
      assistantOpen: true,
      assistantRequest: { label, prompt, selection },
      panel: "none",
    });
  }
  assistant(open = !this.state.assistantOpen) {
    this.editor?.finishComposition();
    this.update({
      assistantOpen: open,
      assistantRequest: open ? this.state.assistantRequest : undefined,
      ...(open ? { panel: "none" as const } : {}),
    });
    if (!android && !open) this.focusSoon();
  }
  gesture(name: Gesture, selection?: Selection, view = this.state.prefs.view) {
    const project = this.state.project;
    if (
      project?.recording &&
      !this.closing &&
      this.queue &&
      !this.pendingChange
    ) {
      const { fingerprint, version } = this.boot.plan;
      const client: Client | undefined =
        name === "open" || name === "switchView" || name === "resume"
          ? {
              host: transport,
              view,
              engine: version,
              fingerprint,
            }
          : undefined;
      this.enqueue({
        type: "gesture",
        name,
        chapter: project.doc.active,
        selection,
        client,
      });
    }
  }
  async flush(syncView = true) {
    this.editor?.finishComposition();
    await this.queue?.flush();
    if (syncView && this.pendingChange)
      await this.syncProject(this.pendingChange);
  }
  private remember() {
    const { project, prefs } = this.state;
    const position = this.editor?.position;
    if (
      project &&
      (project.revision || this.dirty) &&
      position &&
      prefs.rememberPosition
    ) {
      this.positions.set(project.doc.id, project.doc.active, position);
      this.positions.visit(project.doc.id, project.doc.active);
      this.positions.setOrigin(project.doc.id, this.state.returnTo);
    }
  }
  private load(p: Project, c: Chapter, body: string) {
    const place = this.state.prefs.rememberPosition
      ? this.positions.get(p.doc.id, c.id)
      : undefined;
    this.buffer.references.configure(
      p.doc.cards,
      p.doc.chapters,
      this.boot.plan.contributions.snippets,
    );
    this.buffer.load(c.id, body, c.words, place);
  }
  save = async () => {
    if (this.pendingChange) return this.guard(() => this.flush());
    try {
      this.remember();
      await this.flush();
    } catch (e) {
      this.toast(explain(e), true);
    }
  };
  autoFlush() {
    if (this.pendingChange) return;
    void this.flush().catch(() => {});
  }
  get dirty() {
    return !!this.queue?.dirty;
  }
  private async leave() {
    if (!this.state.project) return;
    this.editor?.finishComposition();
    this.remember();
    this.gesture("leave");
    this.closing = true;
    try {
      await this.flush(false);
      this.pendingChange = undefined;
      this.queue = undefined;
      this.buffer.destroy();
      this.update({
        project: null,
        assistantOpen: false,
        assistantRequest: undefined,
        materialHint: undefined,
        materialSearch: undefined,
        page: "library",
        returnTo: undefined,
        reading: false,
        status: saved,
        focus: false,
        panel: "none",
      });
      document.title = "砚舟";
    } finally {
      this.closing = false;
    }
  }
  private returningToLibrary = false;
  private nextLibraryCommand?: Command;
  queueLibraryCommand(command?: Command) {
    if (
      !this.returningToLibrary ||
      !(command === "create" || command === "search" || command === "blank")
    )
      return false;
    this.nextLibraryCommand = command;
    return true;
  }
  go = async (page: Exclude<Page, "write">, historyId = "") => {
    if (this.state.busy) return;
    this.returningToLibrary = page === "library";
    let ready = false;
    await this.guard(async () => {
      await this.leave();
      this.update({ page, modal: null, historyId });
      void this.refreshGrowth();
      await this.refresh();
      ready = true;
    });
    this.returningToLibrary = false;
    const intent = this.nextLibraryCommand;
    this.nextLibraryCommand = undefined;
    if (!ready || this.state.modal || this.state.project) return;
    if (intent === "blank") await this.blank();
    else if (intent === "create" || intent === "search")
      this.show({ type: intent });
  };
  // Prepare only the module. No book request, editor, outbox or gesture
  // exists until enter succeeds. An actual open reports any load failure.
  prepareWriting = () => {
    const { page, busy, modal, assistantOpen } = this.state;
    if (
      this.editor ||
      page !== "library" ||
      busy ||
      modal ||
      assistantOpen ||
      document.hidden
    )
      return;
    void loadWritingBuffer().catch(() => {});
  };
  private async enter(p: Project, target?: string) {
    if (p.trashed) throw Error("请先恢复这部作品。");
    if (target && target !== p.doc.active) {
      const ack = await this.direct(p, { type: "visit", chapter: target });
      p = visited(acknowledged(p, ack), target);
    }
    // Begin the editor download during the chapter read. Both must succeed
    // before we replace the desk or install a queue for this book.
    const [{ chapter: c, body }, { WritingBuffer }] = await Promise.all([
      activeChapter(p),
      loadWritingBuffer(),
    ]);
    this.editor ??= new WritingBuffer(
      (op) => this.enqueue(op),
      (name, selection) => this.gesture(name, selection),
    );
    this.editor.paragraphMode = this.state.prefs.paragraphMode;
    this.editor.references.onJump = (note) => void this.study(note);
    this.editor.references.onCard = (card) => this.show({ type: "card", card });
    this.editor.references.onUse = (entry, action) =>
      this.consult(action, entry.kind, entry.label, {
        target: entry.target,
        chapter: entry.note?.chapter,
        line: entry.note?.line,
      });
    this.makeQueue(p);
    this.load(p, c, body);
    const origin = this.state.prefs.rememberPosition
      ? this.positions.origin(p.doc.id)
      : undefined;
    this.update({
      page: "write",
      deskId: p.doc.origin === "sample" ? undefined : p.doc.id,
      returnTo:
        origin && p.doc.chapters.some((ch) => ch.id === origin.chapter)
          ? { ...origin, anchor: origin.head }
          : undefined,
      modal: null,
      project: p,
      panel: "none",
      focus: false,
      status: saved,
      activeCategory: "",
    });
    document.title = p.doc.details.title + " · 砚舟";
    this.gesture("open");
    this.rememberBook(p);
    if (p.revision) {
      void this.editor.references
        .hydrate(
          call("manuscript.notes", { id: p.doc.id }),
          p.revision,
          this.editor.view,
        )
        .catch((e) => this.toast("跨章引用暂时不可用。" + explain(e), true));
    }
  }
  open = (
    id: string,
    target?: string | null,
    card?: string | null,
    find?: string,
  ) =>
    this.guard(async () => {
      const current = this.state.project;
      if (current?.doc.id === id) {
        // Never discard the editor, undo stack or outstanding IME text to
        // visit a search hit in the document that's already in front of us.
        if (target && !card) this.keepPlace();
        if (target && target !== current.doc.active && !card)
          await this.change({ type: "visit", chapter: target });
        this.update({ modal: null });
      } else {
        await this.leave();
        const p = await call("book.open", { id });
        await this.enter(p, target ?? undefined);
      }
      const p = this.state.project!;
      if (card) {
        this.update({ panel: "cards" });
        const selected = p.doc.cards.find((c) => c.id === card);
        if (selected) this.show({ type: "card", card: selected });
      } else if (find && target) {
        requestAnimationFrame(() => this.buffer.find(find));
      } else this.focusSoon();
    });
  async create(input: Create, backup?: Backup) {
    await this.leave();
    const p = backup
      ? await call("book.restore", {
          backup,
          details: input.details,
          recording: input.recording,
        })
      : await call("book.create", input);
    await this.enter(p);
    // Keep the first visible frame editable. Waiting for the shelf after
    // mounting the paper would leave a visible but inert editor under guard.
    this.preferences({ guideDone: true });
    this.focusSoon();
    void this.refresh().catch((e) => this.toast(explain(e), true));
  }
  private async direct(book: BookRef, op: Op) {
    return call("manuscript.commit", {
      ...bookVersion(book),
      session: this.session,
      requestId: newId(),
      steps: [{ at: Date.now(), op }],
    });
  }
  async change(op: Op, book: BookRef = this.state.project!) {
    const id = bookVersion(book).id;
    if (this.state.project?.doc.id === id && this.queue) {
      if (this.pendingChange) {
        this.show({ type: "recovery" });
        throw Error("上一次修改还未确认，请先重试保存。");
      }
      this.editor?.finishComposition();
      this.remember();
      this.pendingChange = op;
      this.enqueue(op);
      try {
        await this.flush();
      } catch (e) {
        this.show({ type: "recovery" });
        throw e;
      }
    } else {
      await this.direct(book, op);
      await this.refresh();
    }
  }
  // A lost acknowledgement for a chapter/card operation must also refresh the
  // visible document on retry. Replaying the button click could duplicate it.
  private async syncProject(op: Op) {
    const { project } = this.state;
    if (!project) return;
    const id = project.doc.id;
    try {
      const { next: p, page } = await committedChange(project, op);
      if (this.pendingChange !== op || this.state.project !== project) return;
      if (page) this.load(p, page.chapter, page.body);
      else {
        this.buffer.references.configure(
          p.doc.cards,
          p.doc.chapters,
          this.boot.plan.contributions.snippets,
          this.buffer.view,
        );
      }
      if (op.type === "remove") {
        this.rhythm.removeChapter(op.chapter);
        this.positions.forget(id, op.chapter);
        if (this.state.returnTo?.chapter === op.chapter)
          this.update({ returnTo: undefined });
      }
      this.pendingChange = undefined;
      this.update({ project: p, status: saved });
      document.title = p.doc.details.title + " · 砚舟";
      if (op.type === "add" || op.type === "visit") {
        if (this.state.panel === "chapters") this.panel("none");
        this.focusSoon();
      }
    } catch (e) {
      this.update({
        status: {
          state: "error",
          message: "改动已写入，界面未能同步。" + explain(e),
          durable: true,
          code: "refresh",
        },
      });
      throw e;
    }
  }
  act = (op: Op) =>
    this.guard(async () => {
      await this.change(op);
      if (op.type === "add" || op.type === "visit") this.endLookup();
      this.close();
    });
  private async current(book: BookRef) {
    const v = bookVersion(book);
    if (this.state.project?.doc.id === v.id) {
      await this.flush();
      return this.state.project!;
    }
    return book;
  }
  confirmRemove(ch: Chapter) {
    this.show({
      type: "confirm",
      title: "删除「" + ch.title + "」？",
      info: "本章正文会被移除。关联素材将保留在作品里。",
      button: "删除章节",
      danger: true,
      action: async () => {
        await this.change({ type: "remove", chapter: ch.id });
      },
    });
  }
  recycle(book: Summary) {
    if (book.trashed) {
      void this.guard(async () => {
        await call("book.trash", { ...bookVersion(book), enabled: false });
        await this.refresh();
        this.toast("已恢复作品");
      });
      return;
    }
    this.show({
      type: "confirm",
      title: "移入回收站？",
      info:
        "《" +
        book.details.title +
        "》的正文、素材和轨迹都会保留，随时可以恢复。",
      button: "移入回收站",
      danger: true,
      action: async () => {
        await call("book.trash", { ...bookVersion(book), enabled: true });
        await this.refresh();
        this.toast("已移入回收站");
      },
    });
  }
  erase(book: Summary) {
    this.show({
      type: "confirm",
      title: "永久删除《" + book.details.title + "》？",
      info: "这本书的正文、素材、轨迹、每日字数和书中搭档收藏将永久删除，无法还原。",
      button: "永久删除",
      danger: true,
      action: async () => {
        await call("book.erase", bookVersion(book));
        this.positions.forget(book.id);
        const clearPreferences = [
          ...this.bookCleanup,
          (id: string) => clearArt(this.boot.workspace + ":" + id),
          (id: string) => {
            const key = this.prefKey + ":publication:" + id;
            localStorage.removeItem(key);
            localStorage.removeItem(key + ":url");
          },
        ];
        const cleanup = await Promise.allSettled(
          clearPreferences.map(async (clear) => clear(book.id)),
        );
        await Promise.all([this.refresh(), this.refreshGrowth()]);
        if (cleanup.some((r) => r.status === "rejected"))
          this.toast("作品已删除，部分本机题图或作品偏好未能移除。", true);
        else this.toast("已删除作品");
      },
    });
  }
  private configureBlank(enabled: boolean) {
    const current = this.state.project;
    if (!current || current.revision || this.dirty) return;
    const project = { ...current, recording: enabled, epoch: enabled ? 1 : 0 };
    this.makeQueue(project);
    this.update({ project });
  }
  async track(book: BookRef, enabled: boolean) {
    const v = bookVersion(await this.current(book));
    if (!v.revision && this.state.project) {
      this.configureBlank(enabled);
      this.close();
      return;
    }
    const p = await call("history.record", { ...v, enabled });
    if (this.state.project?.doc.id === v.id) {
      this.makeQueue(p);
      this.update({ project: p });
      if (enabled) this.gesture("resume");
    }
    await this.refresh();
    this.close();
    this.toast(enabled ? "已开始记录创作轨迹" : "已暂停记录，正文仍会自动保存");
  }
  confirmTracking(book: BookRef) {
    this.show({
      type: "confirm",
      title: book.recording ? "暂停创作轨迹？" : "开启创作轨迹？",
      info: book.recording
        ? "保留已有轨迹。暂停期间只保存当前稿件，再次开启时会以当时的全文和素材为起点。"
        : "将当前全文和素材保存为起点，之后记录每次正文编辑、选区、章节操作与随文注释。仅保存在本机，可随时暂停和清除。",
      button: book.recording ? "暂停记录" : "开启记录",
      action: () => this.track(book, !book.recording),
    });
  }
  clearHistory(book: BookRef) {
    this.show({
      type: "confirm",
      title: "清除全部创作轨迹？",
      info: "这会删除此作品的全部历史版本和修改记录，不影响当前正文和素材。此操作无法撤销。",
      button: "清除轨迹",
      danger: true,
      action: async () => {
        const v = bookVersion(await this.current(book));
        const p = await call("history.clear", v);
        if (this.state.project?.doc.id === v.id) {
          this.makeQueue(p);
          this.update({ project: p });
        }
        await this.refresh();
        this.toast("已清除轨迹");
      },
    });
  }
  consultShelf(id: string, category: string, card?: Card) {
    const book = this.state.books.find((b) => b.id === id);
    if (!book || book.trashed) return;
    return this.guard(async () => {
      if (book.recording) {
        const p = await call("book.open", { id });
        if (p.revision !== book.revision) {
          await this.refresh();
          throw Error("作品刚有更新。已刷新素材，请重新打开。");
        }
        const label =
          card?.title ||
          this.boot.plan.contributions.cards.find((c) => c.id === category)
            ?.label ||
          "作品素材";
        await this.change(
          {
            type: "consult",
            action: card ? "read" : "browse",
            chapter: card?.chapter ?? p.doc.active,
            category: category || "materials",
            label,
            target: card?.id,
          },
          p,
        );
      }
      if (card) this.show({ type: "card", card, target: id });
    });
  }
  async work(id: string, action: string, hint?: string) {
    await this.open(id);
    if (this.state.project?.doc.id !== id) return;
    if (action === "history") this.panel("history");
    else if (action !== "write") this.materials(action, hint);
  }
  lookupMaterials() {
    this.buffer.finishComposition();
    const state = this.buffer.view?.state;
    const range = state?.selection.main;
    const selected =
      state && range && !range.empty && range.to - range.from <= 64
        ? state.sliceDoc(range.from, range.to)
        : "";
    const text = selected.includes("\n")
      ? ""
      : visibleSource(selected)
          .trim()
          .replace(/^[@＠#＃&＆~～+＋]/u, "")
          .trim();
    this.materials("", undefined, { text });
  }
  materials(
    category: string,
    hint?: string,
    materialSearch?: { text: string },
  ) {
    this.update({
      activeCategory: category,
      panel: "cards",
      focus: false,
      materialHint: hint,
      materialSearch,
      assistantOpen: false,
      assistantRequest: undefined,
    });
    const label = this.boot.plan.contributions.cards.find(
      (c) => c.id === category,
    )?.label;
    this.consult("browse", category || "materials", label || "作品素材");
  }
  panel(value: Panel) {
    if (value === "cards") {
      this.materials(this.state.activeCategory);
      return;
    }
    this.update({
      panel: value,
      materialSearch: undefined,
      focus: false,
      ...(value !== "none"
        ? { assistantOpen: false, assistantRequest: undefined }
        : {}),
    });
    if (value === "none" && this.state.project) {
      if (document.activeElement?.closest(".material-search"))
        this.buffer.focus();
      else this.focusSoon();
    }
  }
  togglePanel(value: Panel) {
    this.panel(value === this.state.panel ? "none" : value);
  }
  toggleFocus() {
    this.gesture(this.state.focus ? "normalMode" : "focusMode");
    this.update({
      focus: !this.state.focus,
      assistantOpen: false,
      assistantRequest: undefined,
    });
    this.buffer.focus();
  }
  recentHits() {
    const { project, books, prefs } = this.state;
    const results: Hit[] = [];
    if (project && prefs.rememberPosition) {
      const doc = project.doc;
      for (const id of this.positions.recent(doc.id)) {
        const chapter = doc.chapters.find((c) => c.id === id);
        if (!chapter || chapter.id === doc.active) continue;
        results.push({
          id: doc.id,
          chapter: id,
          card: null,
          title: chapter.title,
          excerpt: doc.details.title + " · 最近读写",
        });
      }
    }
    for (const b of books) {
      if (b.trashed || b.id === project?.doc.id || b.origin === "sample")
        continue;
      results.push({
        id: b.id,
        chapter: null,
        card: null,
        title: b.details.title,
        excerpt: b.lastChapter,
      });
      if (results.length >= 8) break;
    }
    return results;
  }
  // Titles and a new chapter are local edits. Like typing they go into the
  // recoverable outbox synchronously; the next keystroke need not wait for IPC.
  rename(title: string, chapter?: string) {
    const p = this.state.project;
    const clean = title.trim();
    if (!p || this.pendingChange || !clean || clean.includes("\0")) return;
    const doc = { ...p.doc };
    if (chapter) {
      if (doc.chapters.find((c) => c.id === chapter)?.title === clean) return;
      this.enqueue({ type: "rename", chapter, title: clean });
      doc.chapters = doc.chapters.map((c) =>
        c.id === chapter ? { ...c, title: clean } : c,
      );
      this.buffer.references.configure(
        doc.cards,
        doc.chapters,
        this.boot.plan.contributions.snippets,
      );
    } else {
      if (doc.details.title === clean) return;
      doc.details = { ...doc.details, title: clean };
      this.enqueue({ type: "describe", details: doc.details });
      document.title = clean + " · 砚舟";
    }
    this.update({ project: { ...p, doc } });
  }
  nextChapter() {
    const p = this.state.project;
    if (!p || this.pendingChange || this.state.busy || this.state.reading)
      return;
    if (p.doc.chapters.length >= 10000) {
      this.toast("单部作品最多可保存一万章。", true);
      return;
    }
    this.buffer.finishComposition();
    this.remember();
    this.endLookup();
    const current = p.doc.active,
      chapters = p.doc.chapters.slice();
    const at = chapters.findIndex((c) => c.id === current);
    const names = new Set(chapters.map((c) => c.title));
    let number = at + 2;
    let title = "第" + number + "章";
    while (names.has(title)) title = "第" + ++number + "章";
    const chapter = { id: newId(), title, words: 0 };
    chapters[at] = { ...chapters[at], words: this.buffer.getMetrics().words };
    chapters.splice(at + 1, 0, chapter);
    this.enqueue({
      type: "add",
      id: chapter.id,
      title,
      body: "",
      after: current,
    });
    const project = { ...p, doc: { ...p.doc, active: chapter.id, chapters } };
    this.update({ project, panel: "none" });
    this.load(project, chapter, "");
    this.buffer.focus();
  }
  private keepPlace() {
    if (this.state.returnTo || !this.state.project) return;
    const range = this.buffer.view?.state.selection.main;
    if (range)
      this.update({
        returnTo: {
          chapter: this.state.project.doc.active,
          anchor: range.anchor,
          head: range.head,
        },
      });
  }
  private endLookup() {
    const { project, returnTo } = this.state;
    if (!returnTo) return;
    if (project) this.positions.setOrigin(project.doc.id);
    this.update({ returnTo: undefined });
  }
  openNote = (id: string, target: Margin) =>
    this.guard(async () => {
      await this.leave();
      const p = await call("book.open", { id });
      await this.enter(p, target.chapter);
      const notes = this.buffer.references.current;
      const match =
        notes.find((n) => n.from === target.from && n.text === target.text) ??
        notes.find((n) => n.text === target.text);
      if (match) {
        this.readNote(match);
        this.buffer.reveal(match.to);
      } else this.toast("注释已被改动，已打开对应章节。");
      this.focusSoon();
    });
  jumpLine(chapter: string, line: number, source?: string) {
    return this.guard(async () => {
      this.keepPlace();
      if (this.state.project?.doc.active !== chapter)
        await this.change({ type: "visit", chapter });
      const doc = this.buffer.view?.state.doc;
      if (!doc) return;
      this.panel("none");
      let at = Math.max(1, Math.min(doc.lines, line));
      if (source !== undefined && doc.line(at).text !== source) {
        let nearest = Infinity;
        if (source.trim())
          for (let i = 1; i <= doc.lines; i++) {
            const distance = Math.abs(i - line);
            if (distance < nearest && doc.line(i).text === source) {
              at = i;
              nearest = distance;
            }
          }
        if (!Number.isFinite(nearest))
          this.toast("这段已经改动，已回到原段号附近。");
      }
      this.buffer.reveal(doc.line(at).to);
      this.focusSoon();
    });
  }
  jump = (chapter: string, at: number) =>
    this.guard(async () => {
      this.keepPlace();
      if (this.state.project?.doc.active !== chapter)
        await this.change({ type: "visit", chapter });
      this.panel("none");
      this.buffer.reveal(at);
      this.focusSoon();
    });
  back = () =>
    this.guard(async () => {
      const target = this.state.returnTo;
      if (!target) return;
      if (this.state.project?.doc.active !== target.chapter)
        await this.change({ type: "visit", chapter: target.chapter });
      this.endLookup();
      this.update({ panel: "none" });
      this.buffer.endFind();
      this.buffer.reveal(target.anchor, target.head);
      this.consult(
        "return",
        "chapter",
        this.state.project?.doc.chapters.find((c) => c.id === target.chapter)
          ?.title ?? "正文",
        {
          chapter: target.chapter,
          line: this.buffer.view?.state.doc.lineAt(
            this.buffer.view.state.selection.main.head,
          ).number,
        },
      );
      this.focusSoon();
    });
  private editAfterPreview?: number;
  // Called by the renderer immediately after the editable surface is visible.
  resumeEditor() {
    const pos = this.editAfterPreview;
    this.editAfterPreview = undefined;
    if (this.state.modal || this.state.reading || !this.state.project) return;
    if (pos === undefined) this.buffer.focus();
    else this.buffer.reveal(pos);
  }
  editAt(pos: number) {
    this.gesture("resumeWriting");
    this.editAfterPreview = pos;
    this.update({ reading: false });
  }
  read() {
    this.buffer.finishComposition();
    this.gesture(this.state.reading ? "resumeWriting" : "preview");
    this.update({
      reading: !this.state.reading,
      assistantOpen: false,
      assistantRequest: undefined,
    });
  }
  comment() {
    if (this.state.reading) return;
    this.buffer.comment();
  }
  newCard(category = "idea") {
    this.buffer.finishComposition();
    const quote = this.buffer.anchor();
    this.show({
      type: "card",
      category,
      anchor: quote
        ? { ...quote, revision: this.state.project?.revision ?? 0 }
        : undefined,
    });
  }
  async export(book: BookRef, format: FileFormat, cards = false) {
    const current = await this.current(book);
    const v = bookVersion(current);
    const title = ("doc" in current ? current.doc : current).details.title;
    if (!v.revision) throw Error("这页还没有内容。先写下第一句吧。");
    const name =
      safeName(title) +
      (format === "activities" ? ".创作过程.jsonl" : "." + format);
    if (
      await saveExport(name, {
        ...v,
        format,
        includeCards: (format === "jsonl" || format === "activities") && cards,
      })
    ) {
      if (
        format !== "jsonl" &&
        format !== "activities" &&
        this.state.project?.doc.id === v.id
      )
        this.gesture("export");
      this.close();
      this.toast("导出完成");
    }
  }
  async samplePreview(book: BookRef, options: SampleOptions) {
    const current = await this.current(book);
    const request: TrainingRequest = { ...bookVersion(current), options };
    const report = await call("training.preview", request);
    return { request, report };
  }
  async saveSamples(title: string, request: TrainingRequest) {
    // Use the exact version and consent flags the author just previewed.
    if (
      await saveExport(safeName(title) + "-训练候选.jsonl", {
        ...request,
        format: "samples",
        includeCards: false,
      })
    ) {
      this.close();
      this.toast("已导出训练候选");
    }
  }
  async rescue() {
    const p = this.state.project;
    if (!p) return;
    await saveText(safeName(p.doc.details.title) + "-未同步草稿.txt", [
      this.buffer.text,
    ]);
  }
  async backupPending() {
    if (!this.queue?.dirty) return;
    const name = safeName(this.state.project?.doc.details.title ?? "书稿");
    await saveText(
      name + "-未同步操作.json",
      [JSON.stringify(this.queue.data, null, 2)],
      "application/json",
    );
  }
  discardPrompt() {
    this.show({
      type: "confirm",
      title: "放弃本窗口未保存的改动？",
      info: "只清除此窗口待提交的操作并返回书房。其他窗口的保存结果会保留。请先导出仍需要的草稿与素材操作。",
      danger: true,
      button: "放弃改动并返回",
      action: async () => {
        if (!this.queue?.blocked)
          throw Error("待保存的内容已发生变化，请重新检查。");
        const books = await call("book.list", {});
        this.closing = true;
        try {
          this.queue.abandon();
          this.pendingChange = undefined;
          this.queue = undefined;
          this.editor?.destroy();
          this.update({
            project: null,
            page: "library",
            returnTo: undefined,
            reading: false,
            books,
            focus: false,
            panel: "none",
            status: saved,
            modal: null,
          });
          document.title = "砚舟";
        } finally {
          this.closing = false;
        }
      },
    });
  }
  recoveries() {
    return recoveryEntries(this.boot.workspace, localStorage, this.key).filter(
      (draft) => !this.otherWriters.has(draft.key),
    );
  }
  async forgetDraft(key: string, value: Pending) {
    await accessDraft(key, value, async () => localStorage.removeItem(key));
  }
  async recover(key: string, value: Pending) {
    await accessDraft(key, value, async () => {
      const retry = new SaveQueue(value, key, localStorage, () => {});
      await retry.flush();
    });
    await this.refresh();
    this.close();
    if (
      this.state.prefs.continueWriting &&
      !this.state.project &&
      !this.recoveries().some((entry) => hasChanges(entry.value))
    )
      await this.enter(await call("book.open", { id: value.id }));
    this.toast("已恢复未完成的保存");
  }
  private async androidBack(exit: (code: number) => Promise<void>) {
    const { busy, modal, assistantOpen, focus, reading, panel, page } =
      this.state;
    if (busy || this.closing) return;
    if (
      document.querySelector(
        '[role="menu"], .cm-tooltip-autocomplete, .cm-search',
      )
    ) {
      const target = document.activeElement ?? document;
      const consumed = !target.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
      if (consumed) return;
    }
    if (modal) this.close();
    else if (assistantOpen) this.assistant(false);
    else if (reading) this.read();
    else if (focus) this.toggleFocus();
    else if (panel !== "none") this.panel("none");
    else if (this.rhythm.get().phase !== "ready") this.rhythm.wake();
    else if (page !== "library") await this.go("library");
    else await exit(0);
  }
  async saveForUpdate() {
    this.editor?.finishComposition();
    this.remember();
    await this.flush();
    if (
      this.dirty ||
      this.state.status.state === "error" ||
      !this.state.status.durable
    )
      throw Error("稿件还未保存，已停止安装。请先检查保存状态。");
    const writers = await busyDraftKeys();
    if (
      [...writers].some(
        (key) => key?.startsWith("yanzhou:outbox:") && key !== this.key,
      )
    )
      throw Error("还有其他写作窗口打开，请保存并关闭后重试。");
    if (
      recoveryEntries(this.boot.workspace, localStorage, this.key).some((d) =>
        hasChanges(d.value),
      )
    )
      throw Error("还有未保存的草稿，请在写作偏好中先处理草稿。");
  }
  async protectClose() {
    if (android) {
      const { onBackButtonPress, exit } = await import("@tauri-apps/api/app");
      await onBackButtonPress(
        () =>
          void this.androidBack(exit).catch((e) =>
            this.toast(explain(e), true),
          ),
      );
    } else if (desktop) {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const w = getCurrentWindow();
      await w.onCloseRequested(async (e) => {
        e.preventDefault();
        if (this.state.busy) {
          this.toast("请稍候，正在完成本次操作");
          return;
        }
        try {
          this.editor?.finishComposition();
          this.remember();
          if (!this.pendingChange) this.gesture("leave");
          this.closing = true;
          this.update({ busy: true });
          await this.flush(false);
          await w.destroy();
        } catch (err) {
          this.closing = false;
          this.update({ busy: false });
          this.toast(explain(err), true);
        }
      });
    } else {
      window.addEventListener("beforeunload", (e) => {
        this.editor?.finishComposition();
        this.remember();
        if (this.dirty) {
          this.autoFlush();
          if (this.queue && hasChanges(this.queue.data)) {
            e.preventDefault();
            e.returnValue = true;
          }
        }
      });
    }
    document.addEventListener("visibilitychange", () => {
      if (this.closing || this.state.busy) return;
      if (document.hidden) {
        this.editor?.finishComposition();
        this.remember();
        this.gesture("pause");
        this.autoFlush();
      } else this.gesture("resume");
    });
  }
}
export function useStudio(studio: Studio) {
  return useSyncExternalStore(studio.subscribe, studio.get);
}
export function useMetrics(studio: Studio) {
  return useSyncExternalStore(
    studio.buffer.subscribe,
    studio.buffer.getMetrics,
  );
}
export type Props = { studio: Studio };

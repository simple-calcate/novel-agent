import type { Text } from "@codemirror/state";
import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { proseLine } from "../../../editor/notation";
import { call, explain } from "../../../host/bridge";
import { type Studio, bookVersion } from "../../../host/studio";
import type { Coordinator } from "../agents/coordinator";
import type { Ledger } from "./ledger";
import { normal } from "./intent";
import {
  decodeReview,
  reviewContext,
  lookupTerms,
  type Review,
  type Reference,
  type Finding,
} from "./review";

type Result = Review & {
  name: string;
  omitted: boolean;
  remaining: number;
  count: number;
  at: number;
};
type Snapshot = {
  auto: boolean;
  topic: string;
  materials: boolean;
  earlier: boolean;
  seconds: number;
  running: boolean;
  waiting: boolean;
  error?: string;
  result?: Result;
  unread: boolean;
};
const initial: Snapshot = {
  auto: false,
  topic: "",
  materials: false,
  earlier: false,
  seconds: 60,
  running: false,
  waiting: false,
  unread: false,
};
const cooldown = 180000;

function* lines(doc: Text) {
  const it = doc.iterLines();
  for (it.next(); !it.done; it.next()) {
    const line = proseLine(it.value)?.trim();
    if (line) yield line;
  }
}
// Compare the final public text at the end of a writing burst, not on each
// keystroke. Pure thoughts, whitespace and an edit followed by undo stay local.
export function changed(before: Text, after: Text) {
  if (before === after) return false;
  const a = lines(before),
    b = lines(after);
  for (;;) {
    const first = a.next(),
      second = b.next();
    if (first.value !== second.value) return true;
    if (first.done) return false;
  }
}

// A fresh issue about the same character may be useful. Only an identical
// piece of evidence in this chapter is silenced, until the writer rechecks.
function evidence(f: Finding) {
  return JSON.stringify([f.type, f.item?.id, f.item?.text, f.quote, f.basis]);
}
export class PauseReview {
  private skipped = new Set<string>();
  private current: Snapshot = { ...initial };
  private events = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private before?: Text;
  private head?: number;
  private chapter = "";
  private controller?: AbortController;
  private lastCheck = 0;
  private rounds = 0;
  private activityAt = 0;
  constructor(
    private studio: Studio,
    private ledger: Ledger,
    private coordinator: Coordinator,
  ) {}
  get = () => this.current;
  get currentTopic() {
    const desk = this.coordinator.topics.get();
    return desk.topics.find(
      (t) =>
        t.id === desk.active && t.lane === desk.lane && t.state !== "closed",
    );
  }
  subscribe = (f: () => void) => {
    this.events.add(f);
    return () => {
      this.events.delete(f);
    };
  };
  private patch(data: Partial<Snapshot>) {
    this.current = { ...this.current, ...data };
    this.events.forEach((f) => f());
  }
  private view() {
    const p = this.studio.get().project;
    if (
      !this.chapter ||
      p?.doc.id !== this.ledger.book ||
      p.doc.active !== this.chapter
    )
      return;
    return this.studio.buffer.view;
  }
  bind(chapter: string) {
    if (!chapter) return;
    this.chapter = chapter;
    const buffer = this.studio.buffer;
    const detach = buffer.onWritten((before, _doc, head) => {
      this.controller?.abort();
      this.controller = undefined;
      if (this.current.running || this.current.error || this.current.result)
        this.patch({
          running: false,
          error: undefined,
          result: undefined,
          unread: false,
        });
      if (!this.current.auto) return;
      this.before ??= before;
      this.head = head;
      this.activityAt = Date.now();
      this.schedule();
    });
    const detachInput = buffer.onComposition((active) => {
      if (!active) return;
      this.activityAt = Date.now();
      if (this.controller) this.cancel();
      this.schedule();
    });
    return () => {
      detach();
      detachInput();
      this.chapter = "";
      this.skipped.clear();
      this.cancel();
      this.patch({ result: undefined, unread: false, error: undefined });
    };
  }
  reset() {
    this.skipped.clear();
    this.rounds = 0;
    this.cancel();
    this.patch({ ...initial, error: undefined, result: undefined });
  }
  configure(
    data: Partial<
      Pick<Snapshot, "auto" | "materials" | "seconds" | "earlier" | "topic">
    >,
  ) {
    if (this.controller || data.auto === false) this.cancel();
    this.patch({
      ...data,
      error: undefined,
      ...(data.materials !== undefined ||
      data.earlier !== undefined ||
      data.topic !== undefined
        ? { result: undefined, unread: false }
        : {}),
    });
    this.schedule();
  }
  cancel() {
    clearTimeout(this.timer);
    this.controller?.abort();
    this.controller = undefined;
    this.before = undefined;
    this.head = undefined;
    if (this.current.running || this.current.waiting)
      this.patch({ running: false, waiting: false });
  }
  seen() {
    if (this.current.unread) this.patch({ unread: false });
  }
  skip(f: Finding) {
    this.skipped.add(evidence(f));
    if (this.skipped.size > 128)
      this.skipped.delete(this.skipped.values().next().value!);
    this.dismiss(f);
  }
  dismiss(f: Finding) {
    const r = this.current.result;
    if (r)
      this.patch({
        result: { ...r, findings: r.findings.filter((row) => row !== f) },
        unread: false,
      });
  }
  private schedule() {
    clearTimeout(this.timer);
    if (!this.before || !this.current.auto) return;
    const due = Math.max(
      this.lastCheck + cooldown,
      this.activityAt + this.current.seconds * 1000,
    );
    if (!this.current.waiting) this.patch({ waiting: true });
    this.timer = setTimeout(this.pause, Math.max(0, due - Date.now()));
  }
  private ready() {
    const state = this.studio.get();
    return (
      !document.hidden &&
      !state.busy &&
      !state.modal &&
      !state.reading &&
      !this.studio.dirty &&
      state.status.state === "saved" &&
      this.coordinator.canReview
    );
  }
  private pause = () => {
    if (!this.current.auto || !this.before) return;
    const view = this.view();
    if (!view || view.composing || !this.ready()) {
      this.timer = setTimeout(this.pause, 3000);
      return;
    }
    if (!changed(this.before, view.state.doc)) {
      this.cancel();
      return;
    }
    void this.run(true);
  };
  async run(automatic = false) {
    const view = this.view();
    const { project, modal, busy } = this.studio.get();
    if (
      this.current.running ||
      !view ||
      view.composing ||
      !project ||
      busy ||
      modal
    )
      return;
    const doc = view.state.doc,
      head = this.head ?? view.state.selection.main.head;
    const pending = this.before;
    const include = this.current.materials;
    this.cancel();
    const control = new AbortController();
    this.controller = control;
    const valid = () =>
      this.controller === control &&
      !control.signal.aborted &&
      this.view()?.state.doc === doc &&
      !this.view()?.composing;
    this.patch({ running: true, error: undefined, unread: false });
    try {
      if (!automatic) await this.studio.flush();
      if (!valid()) return;
      const p = this.studio.get().project!;
      if (!p.revision) throw Error("写下第一段正文后就能检查。");
      const index = p.doc.chapters.findIndex((ch) => ch.id === this.chapter);
      let prior: Reference | undefined;
      if (index > 0) {
        const prev = p.doc.chapters[index - 1];
        const { body } = await call("chapter.read", {
          ...bookVersion(p),
          chapter: prev.id,
        });
        prior = { title: prev.title, text: body };
      }
      // A second writer window may have paused or removed a commitment.
      const list = await this.ledger.fetch(true);
      if (!valid()) return;
      const topic =
        this.current.topic && this.current.topic === this.currentTopic?.id
          ? this.currentTopic
          : undefined;
      const context = reviewContext(
        doc,
        head,
        p.doc.chapters[index].title,
        list.items,
        include ? p.doc.cards : [],
        prior,
        this.rounds,
        p.doc.chapters.map((ch) => ch.id),
        this.chapter,
      );
      if (!context.lines.length) {
        if (automatic) return;
        throw Error("这章还没有可以检查的正文。随文思路不会参与检查。");
      }
      if (topic) {
        const listed = new Set(list.items.map((item) => normal(item.text)));
        const notes = topic.memories.filter(
          (m) =>
            m.kind !== "proposal" &&
            m.kind !== "goal" &&
            !m.text.includes("…") &&
            !listed.has(normal(m.text)),
        );
        context.references.unshift(
          ...notes.slice(-6).map((m) => ({
            title: "话题约定 · 作者第" + m.ordinal + "轮",
            text: m.text,
          })),
        );
      }
      if (this.current.earlier && index > 1) {
        const used = new Set<string>();
        for (const query of lookupTerms(context, include ? p.doc.cards : [])) {
          if (!valid()) return;
          const hits = await call("assistant.search", {
            ...bookVersion(p),
            query,
            includeNotes: false,
            bookendsBefore: p.doc.chapters[index - 1].id,
          });
          for (const h of hits) {
            if (used.has(h.chapter + "." + h.line)) continue;
            used.add(h.chapter + "." + h.line);
            context.references.push({
              title: h.title + " · 第 " + h.line + " 行",
              text: h.text,
            });
          }
        }
      }
      if (!valid()) return;
      if (automatic && !this.current.auto) return;
      if (automatic && pending && !this.ready()) {
        // A modal, hidden window or new foreground task during the local
        // reads defers the same pause. No request has left the device.
        this.before = pending;
        this.head = head;
        this.patch({ waiting: true });
        this.timer = setTimeout(this.pause, 3000);
        return;
      }
      if (topic) {
        await this.coordinator.topics.verifyReview(topic.id);
        if (!valid() || this.currentTopic !== topic) return;
      }
      this.lastCheck = Date.now();
      const answer = await this.coordinator.review(
        context,
        head,
        control.signal,
      );
      if (!valid()) return;
      const latest = await this.ledger.fetch(true);
      if (topic && valid())
        await this.coordinator.topics.verifyReview(topic.id);
      if (!valid()) return;
      if (topic && this.currentTopic !== topic) {
        this.patch({ error: "话题约定已变化，本次结果已作废。" });
        return;
      }
      if (latest.generation !== list.generation) {
        this.patch({ error: "跟进事项已变化，本次结果已作废。" });
        return;
      }
      if (
        include &&
        JSON.stringify(this.studio.get().project?.doc.cards) !==
          JSON.stringify(p.doc.cards)
      ) {
        this.patch({ error: "参考素材已变化，本次结果已作废。" });
        return;
      }
      const report = decodeReview(answer, context);
      const blocked = new Set(list.items.map((i) => normal(i.text)));
      const findings = report.findings.filter(
        (f) =>
          !(automatic && this.skipped.has(evidence(f))) &&
          (f.type !== "thread" || !blocked.has(normal(f.title))),
      );
      const additions = findings
        .filter((f) => f.type === "thread")
        .map((f) => ({ text: f.title, kind: "thread" as const }));
      // Hitting the book limit must not hide unrelated logic or continuity
      // findings. Extra leads remain visible, without evicting the writer's list.
      const fitting = additions.slice(0, Math.max(0, 300 - list.items.length));
      if (fitting.length) {
        const saved = await this.ledger.add(fitting, "story", valid);
        if (!valid()) return;
        for (const f of findings) {
          if (f.type === "thread")
            f.item = saved.find((i) => normal(i.text) === normal(f.title));
        }
      }
      this.rounds++;
      this.patch({
        result: {
          ...report,
          findings,
          name: context.name,
          omitted: context.omitted,
          remaining: context.remaining,
          count: context.items.length,
          at: Date.now(),
        },
        unread: findings.length > 0,
      });
    } catch (e) {
      if (valid()) this.patch({ error: explain(e) });
    } finally {
      if (this.controller === control) {
        this.controller = undefined;
        this.patch({ running: false });
      }
    }
  }
  jump(f: Finding) {
    const view = this.view();
    if (
      !view ||
      f.from === undefined ||
      !f.quote ||
      view.state.doc.sliceString(f.from, f.from + f.quote.length) !== f.quote
    )
      return;
    view.dispatch({
      selection: { anchor: f.from, head: f.from + f.quote.length },
      scrollIntoView: true,
    });
    this.studio.assistant(false);
    view.focus();
  }
}

export function useReview(
  studio: Studio,
  chapter: string,
  ledger: Ledger,
  coordinator: Coordinator,
) {
  const [review] = useState(() => new PauseReview(studio, ledger, coordinator));
  useLayoutEffect(() => review.bind(chapter), [chapter, review]);
  const check = useSyncExternalStore(review.subscribe, review.get);
  return { review, check };
}

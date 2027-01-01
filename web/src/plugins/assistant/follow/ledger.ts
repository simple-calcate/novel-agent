import { useEffect, useState, useSyncExternalStore } from "react";
import type { Studio } from "../../../host/studio";
import { newId } from "../../../host/queue";
import { call, explain, RpcError } from "../../../host/bridge";
import type {
  FollowItem,
  FollowKind,
  FollowList,
  FollowSource,
} from "../../../host/protocol";
import { cleanItem, kindOf, normal } from "./intent";

type Snapshot = FollowList & { error?: string; ready: boolean };
export type Idea = { text: string; kind?: FollowKind };
export class Ledger {
  private snapshot: Snapshot = { ready: false, generation: 0, items: [] };
  private listeners = new Set<() => void>();
  private tail = Promise.resolve();
  constructor(
    private readonly studio: Studio,
    readonly book: string,
  ) {}
  get = () => this.snapshot;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private update(next: Snapshot) {
    this.snapshot = next;
    this.listeners.forEach((fn) => fn());
  }
  private check() {
    const project = this.studio.get().project;
    if (!project || this.book !== project.doc.id)
      throw Error("已经切换作品，请回到原书继续。");
    return project;
  }
  private queue<T>(act: () => Promise<T>) {
    const run = this.tail.then(act);
    this.tail = run.then(
      () => {},
      () => {},
    );
    return run;
  }
  private async load() {
    if (!this.check().revision) return;
    try {
      const data = await call("assistant.followups", { id: this.book });
      this.update({ ...data, ready: true });
    } catch (e) {
      this.update({ ...this.snapshot, error: explain(e), ready: false });
      throw e;
    }
  }
  fetch = (fresh = false) =>
    this.queue(async () => {
      if (fresh || !this.snapshot.ready) await this.load();
      return this.snapshot;
    });
  // Repeating an existing commitment links the same entry, including
  // its subsequent edits or status changes, instead of making a copy.
  references(texts: string[]) {
    const requested = new Set(texts.map((s) => normal(cleanItem(s))));
    return this.snapshot.items
      .filter((i) => i.status !== "done" && requested.has(normal(i.text)))
      .map((i) => i.id);
  }
  private commit<T>(
    edit: (
      items: FollowItem[],
      chapter: string,
    ) => { items: FollowItem[]; result: T },
    valid: () => boolean = () => true,
  ) {
    return this.queue(async () => {
      const p = this.check();
      if (!p.revision) {
        // A deliberate commitment can be the very first thing an author
        // writes. Give an empty first page its book ID without inserting text.
        await this.studio.flush();
        if (!this.check().revision)
          await this.studio.change({
            type: "describe",
            details: p.doc.details,
          });
      }
      if (!this.snapshot.ready) await this.load();
      const chapter = this.check().doc.active;
      if (!valid()) throw Error("书稿已变化，本次检查已取消。");
      const before = this.snapshot;
      const { items, result } = edit(before.items, chapter);
      if (items === before.items) return result;
      try {
        const data = await call("assistant.remember", {
          id: this.book,
          generation: before.generation,
          items,
        });
        this.update({ ...data, ready: true });
        return result;
      } catch (e) {
        if (e instanceof RpcError && e.code === "follow_conflict")
          await this.load();
        throw e;
      }
    });
  }
  add(ideas: Idea[], source: FollowSource = "author", valid?: () => boolean) {
    const rows = ideas.map((i) => ({ ...i, text: cleanItem(i.text) }));
    if (
      !rows.length ||
      rows.length > 12 ||
      rows.some((i) => !normal(i.text) || Array.from(i.text).length > 500)
    )
      return Promise.reject(
        Error("一次可记 1 到 12 件事，每条用不超过 500 字的一句话。"),
      );
    return this.commit((items, chapter) => {
      const added: FollowItem[] = [];
      const seen = new Set(
        items
          .filter((i) => source === "story" || i.status !== "done")
          .map((i) => normal(i.text)),
      );
      for (const row of rows) {
        const key = normal(row.text);
        if (seen.has(key)) continue;
        seen.add(key);
        added.push({
          id: newId(),
          text: row.text,
          kind: row.kind ?? kindOf(row.text),
          source,
          status: source === "author" ? "open" : "suggested",
          chapter,
          createdAt: Date.now(),
        });
      }
      return {
        items: added.length ? [...added, ...items] : items,
        result: added,
      };
    }, valid);
  }
  amend(
    id: string,
    changes: Partial<Pick<FollowItem, "text" | "kind" | "status">> | "remove",
  ) {
    return this.commit((items) => {
      const index = items.findIndex((i) => i.id === id);
      if (index < 0) throw Error("这条事项已移除。");
      const next = items.slice();
      if (changes === "remove") next.splice(index, 1);
      else {
        const item = { ...items[index], ...changes };
        item.text = cleanItem(item.text);
        if (!normal(item.text)) throw Error("请先填写要记住的事情。");
        if (
          changes.text &&
          items.some(
            (i) =>
              i.id !== id &&
              i.status !== "done" &&
              normal(i.text) === normal(item.text),
          )
        )
          throw Error("已经有这条事项。");
        next[index] = item;
      }
      return { items: next, result: true };
    });
  }
}

export function useLedger(studio: Studio, book: string, created: boolean) {
  const [ledger] = useState(() => new Ledger(studio, book));
  const list = useSyncExternalStore(ledger.subscribe, ledger.get);
  useEffect(() => {
    if (created) void ledger.fetch().catch(() => {});
  }, [created, ledger]);
  return { ledger, list };
}

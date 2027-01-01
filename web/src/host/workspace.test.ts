import { expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { patches } from "../editor/buffer";
import { SaveQueue, type Pending, recoveryEntries, draftKey } from "./queue";
import { count, splitChapters } from "./text";
import { Positions, resumeAt } from "./positions";
import { discover } from "./discovery";
import {
  loadViews,
  registerViews,
  writingMethods,
  type Presentation,
} from "./views";
import type { Plan } from "./bridge";

class MemoryStorage {
  private data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  key(n: number) {
    return [...this.data.keys()][n] ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
  clear() {
    this.data.clear();
  }
}
const step = { type: "rename", chapter: "c", title: "江河" } as const;
function empty(): Pending {
  return { session: "s1", id: "b", revision: 1, sending: null, steps: [] };
}
it("keeps in-flight IDs across lost acknowledgements and drains later actions in order", async () => {
  const storage = new MemoryStorage(),
    key = draftKey("home", "s1");
  const send = vi.fn().mockRejectedValueOnce(Error("network"));
  const q = new SaveQueue(empty(), key, storage, () => {}, send);
  q.push(step, 12);
  const failed = q.flush();
  q.push({ ...step, title: "归来" }, 13);
  await expect(failed).rejects.toThrow("network");
  expect(q.dirty).toBe(true);
  expect(q.blocked).toBe(true);
  const requests = recoveryEntries("home", storage, "other");
  expect(requests).toHaveLength(1);
  expect(recoveryEntries("another", storage, "other")).toHaveLength(0);
  const retry = vi
    .fn()
    .mockResolvedValueOnce({ revision: 2, updatedAt: 1, words: {} })
    .mockResolvedValueOnce({ revision: 3, updatedAt: 2, words: {} });
  const restored = new SaveQueue(
    requests[0].value,
    key,
    storage,
    () => {},
    retry,
  );
  await Promise.all([restored.flush(), restored.flush()]);
  expect(retry).toHaveBeenCalledTimes(2);
  expect(retry.mock.calls[0][0]).toEqual(send.mock.calls[0][0]);
  expect(retry.mock.calls[1][0].revision).toBe(2);
  expect(retry.mock.calls[1][0].steps[0].at).toBe(13);
  expect(restored.dirty).toBe(false);
  expect(storage.length).toBe(0);
});
it("can still commit if the local draft quota runs out", async () => {
  const s = new MemoryStorage();
  s.setItem = () => {
    throw Error("full");
  };
  const notify = vi.fn();
  const q = new SaveQueue(empty(), "key", s, notify, async () => ({
    revision: 2,
    updatedAt: 7,
    words: {},
  }));
  q.push(step);
  expect(notify.mock.calls[0][0].durable).toBe(false);
  await q.flush();
  expect(q.dirty).toBe(false);
});
it("merges IME candidates into one final, replayable Unicode change", () => {
  const start = EditorState.create({ doc: "江🚣云" });
  const t1 = start.update({ changes: { from: 3, insert: "shui" } });
  const t2 = t1.state.update({ changes: { from: 3, to: 7, insert: "水" } });
  expect(patches(start, t1.changes.compose(t2.changes))).toEqual([
    { from: 3, removed: "", inserted: "水" },
  ]);
  expect(count(" 江🚣 云\t\n水")).toBe(4);
  expect(count("\uFEFF\u0085")).toBe(1);
  expect(count("\u0085")).toBe(0);
});
it("imports chapter headings without discarding a prologue", () => {
  expect(
    splitChapters("\ufeff前言\r\n第一章 河\r\n正文\n第2章\n再见", false),
  ).toEqual([
    { title: "序章", body: "前言" },
    { title: "第一章 河", body: "正文" },
    { title: "第2章", body: "再见" },
  ]);
  expect(splitChapters("# 小说\n## 风\n山\n## 雨\n水", true)).toEqual([
    { title: "风", body: "山" },
    { title: "雨", body: "水" },
  ]);
  expect(
    splitChapters("# 小说\n\n## 风\n\n山\n\n\n## 雨\n\n\n水", true),
  ).toEqual([
    { title: "风", body: "山\n" },
    { title: "雨", body: "\n水" },
  ]);
  expect(() => splitChapters("\n\n  ", false)).toThrow();
  expect(() => splitChapters("bad\0file", false)).toThrow();
});
it("stores only the last cursor per chapter and never resumes inside a surrogate pair", () => {
  const storage = new MemoryStorage();
  const marks = new Positions("one", storage);
  const place = { head: 2, length: 8, top: 109 };
  marks.set("book", "chapter", place);
  expect(resumeAt("风🚣雨", marks.get("book", "chapter"))).toBe(1);
  marks.set("book", "chapter", { ...place, head: 8 });
  expect(resumeAt("风🚣雨", marks.get("book", "chapter"))).toBe(4);
  expect(storage.length).toBe(1);
  marks.set("book2", "chapter", place);
  new Positions("two", storage).set("book", "chapter", place);
  marks.forget("book");
  expect(marks.get("book2", "chapter")).toEqual(place);
  marks.forget();
  expect(storage.length).toBe(1);
});
it("rejects duplicate UIs and missing capabilities before rendering", () => {
  const plan = { api: 1, modules: [{ methods: ["book.list"] }] } as Plan;
  const view = {
    api: 1,
    id: "test",
    requires: ["book.list"],
    name: "测试",
    description: "",
    load: vi.fn(),
  } as Presentation;
  expect(registerViews(plan, [view])).toHaveLength(1);
  expect(() => registerViews(plan, [view, view])).toThrow("重复");
  expect(() =>
    registerViews(plan, [{ ...view, Options: "invalid" as never }]),
  ).toThrow("无效");
  expect(() =>
    registerViews(plan, [{ ...view, requires: ["unknown"] }]),
  ).toThrow("缺少接口");
  expect(() => registerViews(plan, [{ ...view, api: 2 }])).toThrow("不兼容");
  for (const patch of [
    { priority: Infinity },
    { priority: 0.5 },
    { catalog: "invalid" },
    { timeline: "invalid" },
    { requires: ["book.list", "book.list"] },
  ]) {
    expect(() =>
      registerViews(plan, [{ ...view, ...patch } as Presentation]),
    ).toThrow("无效");
  }
  expect(() =>
    registerViews({ ...plan, modules: [...plan.modules, ...plan.modules] }, [
      view,
    ]),
  ).toThrow("重复");
  expect(view.load).not.toHaveBeenCalled();
});

it("独立界面同时加载，按优先级和标识装配，报错顺序也保持一致", async () => {
  const plan = { api: 1, modules: [{ methods: ["book.list"] }] } as Plan;
  const view = (id: string, priority = 0): Presentation => ({
    api: 1,
    id,
    name: id,
    priority,
    requires: ["book.list"],
    description: "",
    load: vi.fn(async () => ({ default: () => null })),
  });
  const primary = view("z-reader", 8);
  const next = view("b-reader");
  const first = view("a-reader");
  let finish!: () => void;
  const waiting = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const slow = vi.fn(async () => {
    await waiting;
    return { default: () => null };
  });
  const loading = loadViews(
    registerViews(plan, [next, first, { ...primary, load: slow }]),
  );
  for (const load of [first.load, next.load, slow])
    expect(load).toHaveBeenCalledOnce();
  finish();
  const loaded = await loading;
  expect([...loaded.keys()]).toEqual(["z-reader", "a-reader", "b-reader"]);
  expect(Object.isFrozen(loaded.get("z-reader"))).toBe(true);

  const failed = loadViews(
    registerViews(plan, [
      {
        ...next,
        load: () => {
          throw Error("sync");
        },
      },
      {
        ...primary,
        load: async () => {
          await Promise.resolve();
          throw Error("async");
        },
      },
      first,
    ]),
  );
  await expect(failed).rejects.toThrow("无法加载界面 · z-reader");
  expect(first.load).toHaveBeenCalledTimes(2);
});
it("freezes a checked frontend plan and binds custom overlays in a stable order", async () => {
  const plan = { api: 1, modules: [{ methods: ["book.list"] }] } as Plan;
  const order: string[] = [];
  const overlay = () => null;
  const app = (id: string): Presentation => ({
    api: 1,
    id,
    name: "阅读",
    requires: ["book.list"],
    description: "",
    load: async () => {
      order.push(id);
      return { default: () => null, Overlay: overlay, Companion: overlay };
    },
  });
  const installed = registerViews(plan, [
    app("reader"),
    { ...app("studio"), priority: 5 },
    app("folio"),
  ]);
  expect(Object.isFrozen(installed[0].requires)).toBe(true);
  const renderers = await loadViews(installed);
  expect(order).toEqual(["studio", "folio", "reader"]);
  expect(renderers.get("reader")?.Overlay).toBe(overlay);
  expect(renderers.get("reader")?.Companion).toBe(overlay);
  expect(() => registerViews(plan, [{ ...app("no"), name: " " }])).toThrow();
  await expect(
    loadViews([{ ...app("broken"), load: vi.fn() }]),
  ).rejects.toThrow("无法装配");
});

it("discovers all built-in manifests without a circular bootstrap dependency", () => {
  const modules = registerViews(
    { api: 1, modules: [{ methods: [...writingMethods] }] } as Plan,
    discover(),
  );
  expect(modules.map((m) => m.id)).toEqual(
    expect.arrayContaining(["studio", "folio", "lake"]),
  );
  expect(modules.find((m) => m.id === "lake")?.Options).toBeTypeOf("function");
});

it("drains edits queued by a microtask after the final acknowledgement", async () => {
  const storage = new MemoryStorage();
  const send = vi
    .fn()
    .mockResolvedValueOnce({ revision: 2, updatedAt: 1, words: {} })
    .mockResolvedValueOnce({ revision: 3, updatedAt: 2, words: {} });
  const writes = new SaveQueue(
    empty(),
    "outbox",
    storage,
    (_status, ack) => {
      if (ack?.revision === 2)
        queueMicrotask(() => writes.push({ ...step, title: "归舟" }, 22));
    },
    send,
  );
  writes.push(step, 21);
  await writes.flush();
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][0]).toMatchObject({
    revision: 2,
    steps: [{ at: 22, op: { title: "归舟" } }],
  });
  expect(writes.dirty).toBe(false);
  expect(storage.length).toBe(0);
});

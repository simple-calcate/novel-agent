import type { ComponentType } from "react";
import type { Plan } from "./bridge";
import type { Methods } from "./protocol";
import type { Props } from "./studio";

export interface Frontend {
  id: string;
  name: string;
  description: string;
  api: number;
  requires: readonly string[];
  Options?: ComponentType<Props>;
  // Higher priority wins on a fresh install. A saved choice always wins.
  priority?: number;
  catalog?: "sidebar" | "drawer";
  timeline?: "list" | "split";
}

// Keep the render root, transient overlays and shortcut policy replaceable.
// The engine, draft queue and open editor live outside all three.
export interface Renderer {
  default: ComponentType<Props>;
  Overlay?: ComponentType<Props>;
  Companion?: ComponentType<Props>;
  shortcut?: (event: KeyboardEvent, studio: Props["studio"]) => boolean;
}
export interface Presentation extends Frontend {
  load: () => Promise<Renderer>;
}

// The shipped renderers share these workflows. Custom readers can declare
// just the endpoints they use. The host always fetches the library on startup.
export const writingMethods = [
  "book.list",
  "book.desk",
  "growth.summary",
  "growth.day",
  "growth.configure",
  "publication.list",
  "publication.prepare",
  "publication.mark",
  "book.create",
  "book.open",
  "book.restore",
  "book.snapshot",
  "book.trash",
  "book.erase",
  "chapter.read",
  "card.list",
  "history.record",
  "history.clear",
  "history.list",
  "history.replay",
  "history.export",
  "history.inspect",
  "history.passage",
  "library.search",
  "training.preview",
  "manuscript.commit",
  "manuscript.notes",
] as const satisfies readonly (keyof Methods)[];

export function registerViews(plan: Plan, modules: Presentation[]) {
  if (plan.api !== 1) throw Error("本地引擎与界面协议版本不一致。");
  const available = new Set<string>();
  for (const { methods } of plan.modules) {
    for (const method of methods) {
      if (typeof method !== "string" || !method || available.has(method))
        throw Error("引擎接口无效或重复 · " + method);
      available.add(method);
    }
  }
  if (!available.has("book.list")) throw Error("书房缺少接口 book.list");
  const ids = new Set<string>();
  for (const m of modules) {
    if (
      !m ||
      typeof m.id !== "string" ||
      !/^[a-z][a-z0-9.-]{0,63}$/.test(m.id) ||
      ids.has(m.id) ||
      m.api !== plan.api ||
      typeof m.load !== "function" ||
      (m.priority !== undefined && !Number.isSafeInteger(m.priority)) ||
      (m.catalog !== undefined &&
        m.catalog !== "sidebar" &&
        m.catalog !== "drawer") ||
      (m.timeline !== undefined &&
        m.timeline !== "list" &&
        m.timeline !== "split") ||
      (m.Options !== undefined && typeof m.Options !== "function") ||
      typeof m.name !== "string" ||
      !m.name.trim() ||
      typeof m.description !== "string" ||
      !Array.isArray(m.requires) ||
      new Set(m.requires).size !== m.requires.length
    )
      throw Error("界面清单无效、标识重复或协议不兼容 · " + (m?.id ?? "未知"));
    for (const method of m.requires)
      if (!available.has(method)) throw Error(m.name + " 缺少接口 " + method);
    ids.add(m.id);
  }
  if (!ids.size) throw Error("没有可用的前端界面。");
  return Object.freeze(
    modules
      .map((m) =>
        Object.freeze({ ...m, requires: Object.freeze([...m.requires]) }),
      )
      .sort(
        (a, b) =>
          (b.priority ?? 0) - (a.priority ?? 0) || (a.id < b.id ? -1 : 1),
      ),
  );
}

export async function loadViews(modules: readonly Presentation[]) {
  // Start independent chunk loads together. Inspect their results in manifest
  // order so a slow import never changes the selected view or reported error.
  const loaded = await Promise.allSettled(modules.map(async (m) => m.load()));
  const views = new Map<string, Renderer>();
  for (const [index, m] of modules.entries()) {
    const result = loaded[index];
    if (result.status === "rejected")
      throw Error("无法加载界面 · " + m.name, { cause: result.reason });
    const renderer = result.value;
    if (
      typeof renderer?.default !== "function" ||
      (renderer.Overlay !== undefined &&
        typeof renderer.Overlay !== "function") ||
      (renderer.Companion !== undefined &&
        typeof renderer.Companion !== "function") ||
      (renderer.shortcut !== undefined &&
        typeof renderer.shortcut !== "function")
    )
      throw Error("无法装配界面 · " + m.name);
    views.set(m.id, Object.freeze({ ...renderer }));
  }
  return views as ReadonlyMap<string, Renderer>;
}

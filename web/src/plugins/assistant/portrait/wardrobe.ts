import { useLayoutEffect, useSyncExternalStore } from "react";
import type { Studio } from "../../../host/studio";
import { original, readProfile, same, type Profile } from "./profile";

type Closet = { current: Profile[]; saved: Profile[] };
const empty = (): Closet => ({ current: [], saved: [] });
export function readCloset(raw: string | null): Closet {
  if (!raw) return empty();
  try {
    const stored = JSON.parse(raw) as Closet;
    const list = (rows: unknown) =>
      Array.isArray(rows) ? rows.map(readProfile).filter((x) => !!x) : [];
    return { current: list(stored.current), saved: list(stored.saved) };
  } catch {
    return empty();
  }
}
export function active(closet: Closet, book?: string) {
  return (
    closet.current.find((p) => p.book === book) ??
    closet.current.find((p) => !p.book) ??
    original
  );
}
export function favorites(closet: Closet, book?: string) {
  return closet.saved.filter((p) => !p.book || p.book === book);
}
export class Wardrobe {
  private snapshot: Closet = empty();
  private readonly listeners = new Set<() => void>();
  constructor(private key: string) {
    this.refresh();
  }
  private refresh = () => {
    try {
      this.snapshot = readCloset(localStorage.getItem(this.key));
      this.listeners.forEach((fn) => fn());
    } catch {
      /* Offline, read-only storage still allows try-ons. */
    }
  };
  private changed = (event: StorageEvent) => {
    if (event.key === this.key || event.key === null) this.refresh();
  };
  subscribe = (fn: () => void) => {
    if (!this.listeners.size) window.addEventListener("storage", this.changed);
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
      if (!this.listeners.size)
        window.removeEventListener("storage", this.changed);
    };
  };
  get = () => this.snapshot;
  private save(closet: Closet) {
    const raw = JSON.stringify(closet);
    if (raw.length > 1600000 || closet.saved.length > 40)
      throw Error("本机搭档收藏已满，请先移除几套旧造型。");
    try {
      localStorage.setItem(this.key, raw);
    } catch {
      throw Error("无法保存搭档，请检查本机可用空间或浏览器存储权限。");
    }
    this.snapshot = closet;
    this.listeners.forEach((fn) => fn());
  }
  wear(next: Profile, book?: string) {
    if (next.book && next.book !== book)
      throw Error("这位人物来自另一部作品。");
    // Book characters stay with their book. A regular companion follows
    // the writer, unless a particular book has its own cast member.
    const previous = this.snapshot.current;
    const current = [
      next,
      ...previous.filter((p) => p.book !== book && p.book !== next.book),
    ];
    this.save({ ...this.snapshot, current });
    // A switch from a book character to a personal companion can change
    // both slots. Restore both, retaining any subsequent favorite edits.
    return {
      current,
      undo: () => {
        if (this.snapshot.current !== current)
          throw Error("另一处已经更换了搭档。");
        this.save({ ...this.snapshot, current: previous });
      },
    };
  }
  forget = (book: string) => {
    const { current, saved } = this.snapshot;
    const other = (p: Profile) => p.book !== book;
    if (current.every(other) && saved.every(other)) return;
    this.save({ current: current.filter(other), saved: saved.filter(other) });
  };
  favorite(next: Profile) {
    const rows = this.snapshot.saved;
    const saved = rows.some((p) => same(p, next))
      ? rows.filter((p) => !same(p, next))
      : [next, ...rows];
    this.save({ ...this.snapshot, saved });
  }
}
const stores = new WeakMap<Studio, Wardrobe>();
export function wardrobe(studio: Studio) {
  let store = stores.get(studio);
  if (!store) {
    store = new Wardrobe(studio.prefKey + ":companions");
    stores.set(studio, store);
  }
  return store;
}
export function useCloset(studio: Studio) {
  const store = wardrobe(studio);
  useLayoutEffect(() => studio.onBookErased(store.forget), [store, studio]);
  return useSyncExternalStore(store.subscribe, store.get);
}

// Keep a small local thumbnail. Never store a filename, EXIF, remote URL
// or the original high-resolution photograph. The native window needs only
// this bounded thumbnail, not access to the writer's file system.
export async function thumbnail(blob: Blob) {
  const invalid = "请选择 8 MiB 以内的 PNG、JPG 或 WebP 图像。";
  if (!blob.size || blob.size > 8 * 1024 * 1024) throw Error(invalid);
  const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  const tag = String.fromCharCode(...bytes);
  if (!(
    tag.startsWith("\x89PNG\r\n\x1a\n") ||
    tag.startsWith("\xff\xd8\xff") ||
    (tag.startsWith("RIFF") && tag.endsWith("WEBP"))
  ))
    throw Error(invalid);
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw Error(invalid);
    });
    const w = img.naturalWidth,
      h = img.naturalHeight;
    if (!w || !h || w * h > 32000000)
      throw Error("请使用 3200 万像素以内的图片。");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 192;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("这张图片未能载入。");
    const size = Math.min(w, h);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(
      img,
      (w - size) / 2,
      (h - size) / 2,
      size,
      size,
      0,
      0,
      192,
      192,
    );
    const photo = canvas.toDataURL("image/webp", 0.91);
    if (!photo.startsWith("data:image/") || photo.length > 235000)
      throw Error("图像太大，请换张图再试。");
    return photo;
  } finally {
    URL.revokeObjectURL(url);
  }
}

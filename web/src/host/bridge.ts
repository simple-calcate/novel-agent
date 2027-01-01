import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Methods, SampleOptions } from "./protocol";
export interface ModuleReport {
  id: string;
  name: string;
  version: string;
  api: number;
  requires: Record<string, string>;
  capabilities: string[];
  variant?: string;
  variants?: string[];
  methods: string[];
  micros: number;
}
export interface Plan {
  api: number;
  version: string;
  fingerprint: string;
  modules: ModuleReport[];
  micros: number;
  contributions: {
    cards: { id: string; label: string; prompt: string }[];
    snippets: { title: string; body: string }[];
  };
}
export interface Boot {
  workspace: string;
  plan: Plan;
  builtinOnly?: boolean;
}
export type ModuleChoice = { module: string; variant: string | null };
export interface Contracts extends Methods {
  "system.boot": [Record<string, never>, Boot];
  "system.recover": [Record<string, never>, Boot];
  "system.reload": [Record<string, never>, Boot];
  "system.select": [ModuleChoice & { fingerprint: string }, Boot];
  "system.schema": [
    Record<string, never>,
    { api: number; methods: Record<string, unknown> },
  ];
}
export class RpcError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export function explain(e: unknown) {
  if (e && typeof e === "object" && "message" in e) return String(e.message);
  return String(e);
}
export const native = typeof window !== "undefined" && isTauri();
// Used only for presentation and routing. Rust also compiles desktop-only
// commands out of the Android binary.
export const android = native && /\bAndroid\b/i.test(navigator.userAgent);
export const desktop = native && !android;
export const touchInput =
  android ||
  (typeof window !== "undefined" &&
    window.matchMedia("(pointer: coarse)").matches);
export const transport = android ? "android" : desktop ? "desktop" : "web";
export function setPaperTheme(night: boolean) {
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]',
  );
  if (meta) meta.content = night ? "#1b2221" : "#fbfaf7";
  try {
    if (night) localStorage.setItem("yanzhou:night", "1");
    else localStorage.removeItem("yanzhou:night");
  } catch {
    // The initial colour is optional. Keep applying the in-memory theme.
  }
  if (android)
    void invoke("paper_theme", { night }).catch((e) =>
      console.warn("无法调整系统栏颜色", explain(e)),
    );
}
export async function request<T>(method: string, params: unknown): Promise<T> {
  if (native) {
    try {
      return await invoke<T>("dispatch", { method, params });
    } catch (e) {
      throw new RpcError((e as { code: string })?.code || "native", explain(e));
    }
  }
  let response: Response;
  try {
    response = await fetch("/api/v1/" + encodeURIComponent(method), {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-yanzhou": "1" },
      body: JSON.stringify(params),
      cache: "no-store",
    });
  } catch {
    throw new RpcError(
      "connection",
      "本地引擎未连接，草稿会保留在此窗口。请检查本地服务。",
    );
  }
  if (response.status === 413)
    throw new RpcError("size", "单次传输超过 64 MiB，请分批导入。");
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || !("result" in data)) {
    throw new RpcError(
      data?.error?.code ?? "connection",
      data?.error?.message ?? "无法连接本地引擎，请检查启动日志。",
    );
  }
  return data.result as T;
}
export function call<K extends keyof Contracts>(
  method: K,
  params: Contracts[K][0],
) {
  return request<Contracts[K][1]>(method, params);
}
export async function openExternal(url: URL) {
  if (url.protocol !== "https:" || url.username || url.password)
    throw Error("请选择安全的 HTTPS 网址。");
  if (native) return invoke<void>("open_portal", { address: url.href });
  window.open(url.href, "_blank", "noopener,noreferrer");
}
export function safeName(title: string) {
  return (
    Array.from(title.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_").trim())
      .slice(0, 70)
      .join("") || "未命名"
  );
}
export async function saveText(
  name: string,
  parts: string[],
  mime = "text/plain",
) {
  if (native)
    return await invoke<boolean>("save_text", {
      name,
      content: parts.join(""),
    });
  return download(name, new Blob(parts, { type: mime + ";charset=utf-8" }));
}
function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 15000);
  return true;
}
export type FileFormat = "txt" | "md" | "json" | "jsonl" | "activities";
export async function saveExport(
  name: string,
  request: {
    id: string;
    revision: number;
    format: FileFormat | "samples";
    options?: SampleOptions;
    includeCards: boolean;
  },
) {
  if (native) return invoke<boolean>("save_export", { name, request });
  let response: Response;
  try {
    response = await fetch("/api/v1/files/export", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-yanzhou": "1" },
      cache: "no-store",
      body: JSON.stringify(request),
    });
  } catch {
    throw new RpcError("connection", "无法连接本地引擎，文件未导出。");
  }
  if (
    !response.ok ||
    response.headers.get("content-type") !== "application/octet-stream"
  ) {
    const data = await response.json().catch(() => null);
    throw new RpcError(
      data?.error?.code ?? "export",
      data?.error?.message ?? "无法导出文件，请稍后重试。",
    );
  }
  const blob = await response.blob();
  const size = response.headers.get("content-length");
  if (size && Number(size) !== blob.size)
    throw Error("下载不完整，请重新导出。");
  return download(name, blob);
}

/** Plain text only, including on WebKit where a modal makes body inert. */
export async function copyPlain(text: string) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // A WebView may implement Clipboard but deny asynchronous access.
    }
  }
  const focused = document.activeElement;
  const field = document.createElement("textarea");
  field.value = text;
  field.style.cssText = "position:fixed;left:-200vw;top:0";
  (document.querySelector("dialog[open]") ?? document.body).append(field);
  try {
    field.select();
    if (!document.execCommand("copy"))
      throw Error("无法访问剪贴板，请选中正文手动复制。");
  } finally {
    field.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }
}

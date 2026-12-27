import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { native, explain } from "../../host/bridge";
import type { Tool } from "../../host/protocol";
import type { Studio } from "../../host/studio";
import { newId } from "../../host/queue";
export interface Model {
  endpoint: string;
  model: string;
  painter?: string;
  key: string;
  tools: boolean;
}
export function validateEndpoint(value: string) {
  const url = new URL(value.trim());
  const local =
    ["localhost", "[::1]"].includes(url.hostname) ||
    /^127(?:\.\d+){3}$/u.test(url.hostname);
  if (
    !(url.protocol === "https:" || (url.protocol === "http:" && local)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    /[?#]/u.test(value)
  )
    throw Error("使用 HTTPS 或本机 HTTP 地址。不要把密钥或参数写进地址。");
  return url.href.replace(/\/+$/u, "");
}
class Connection {
  version = 0;
  private value: Model = { endpoint: "", model: "", tools: true, key: "" };
  private listeners = new Set<() => void>();
  readonly name: string;
  constructor(studio: Studio) {
    this.name = studio.prefKey + ":assistant";
    try {
      const saved = JSON.parse(localStorage.getItem(this.name) ?? "null");
      if (saved && typeof saved.model === "string" && saved.endpoint)
        this.value = {
          endpoint: validateEndpoint(saved.endpoint),
          model: saved.model,
          tools: saved.tools !== false,
          painter:
            typeof saved.painter === "string" ? saved.painter.trim() : "",
          key: "",
        };
    } catch {
      /* Invalid or absent settings leave networking disconnected. */
    }
  }
  get = () => this.value;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  configure(value: Model) {
    const endpoint = validateEndpoint(value.endpoint);
    if (!value.model.trim()) throw Error("请填写模型名称。");
    const saved = {
      endpoint,
      model: value.model.trim(),
      tools: value.tools,
      painter: value.painter?.trim(),
    };
    localStorage.setItem(this.name, JSON.stringify(saved));
    this.value = { ...saved, key: value.key.trim() };
    this.version++;
    this.listeners.forEach((fn) => fn());
  }
  clear() {
    localStorage.removeItem(this.name);
    this.value = { endpoint: "", model: "", tools: true, key: "" };
    this.version++;
    this.listeners.forEach((fn) => fn());
  }
}
const connections = new WeakMap<Studio, Connection>();
export function connection(studio: Studio) {
  let local = connections.get(studio);
  if (!local) {
    local = new Connection(studio);
    connections.set(studio, local);
  }
  return local;
}
export function useModel(studio: Studio) {
  const config = connection(studio);
  return useSyncExternalStore(config.subscribe, config.get);
}
export type ToolCall = {
  id: string;
  type: "function";
  function: { name: Tool; arguments: string };
};
export type Message = {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
};
const headers = { "Content-Type": "application/json", "x-yanzhou": "1" };
export async function chat(
  model: Model,
  messages: Message[],
  tools: Tool[],
  signal: AbortSignal,
): Promise<Message> {
  return dispatch<Message>(
    "chat",
    {
      endpoint: model.endpoint,
      model: model.model,
      key: model.key,
      tools,
      messages,
    },
    signal,
  );
}
export function illustrate(model: Model, prompt: string, signal: AbortSignal) {
  if (!model.painter?.trim()) throw Error("请先填写绘图模型。");
  return dispatch<string>(
    "portrait",
    { endpoint: model.endpoint, model: model.painter, key: model.key, prompt },
    signal,
  );
}
async function dispatch<T>(
  action: "chat" | "portrait",
  data: Record<string, unknown>,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const requestId = newId();
  const request = { ...data, requestId };
  const cancel = () => {
    if (native)
      void invoke("assistant_cancel", { id: requestId }).catch(() => {});
    else
      void fetch("/api/v1/assistant/cancel", {
        method: "POST",
        headers,
        body: JSON.stringify(requestId),
      }).catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    if (native) return await invoke<T>("assistant_" + action, { request });
    const response = await fetch("/api/v1/assistant/" + action, {
      method: "POST",
      headers,
      body: JSON.stringify(request),
      cache: "no-store",
      signal,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.result)
      throw Error(
        data?.error?.message ?? "请求没有完成，请检查服务设置和对话长度。",
      );
    return data.result as T;
  } catch (e) {
    signal.throwIfAborted();
    throw Error(explain(e));
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

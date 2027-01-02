import { Channel, invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { native, explain } from "../../host/bridge";
import type { Tool } from "../../host/protocol";
import type { Studio } from "../../host/studio";
import { newId } from "../../host/queue";
export interface Model {
  endpoint: string;
  model: string;
  painter?: string;
  worker?: string;
  sequential?: boolean;
  stream?: boolean;
  key: string;
  tools: boolean;
  client?: string;
  remember?: boolean;
  resolveTopics?: boolean;
  contextTokens?: number;
  workerTokens?: number;
  outputTokens?: number;
  encoding?: string;
  workerEncoding?: string;
}
export const defaultWindow = 32768;
export const encodings = [
  "auto",
  "o200k_base",
  "cl100k_base",
  "qwen2",
  "qwen3_5",
  "deepseek_v3",
  "deepseek_v4",
  "bytes",
];
function tokenLimit(n?: number, min = 1024) {
  return typeof n === "number" &&
    Number.isSafeInteger(n) &&
    n >= min &&
    n <= 16777216
    ? n
    : undefined;
}
function memoryOptions(input: Model) {
  return {
    remember: input.remember !== false,
    resolveTopics: input.resolveTopics === true,
    contextTokens: tokenLimit(input.contextTokens),
    workerTokens: tokenLimit(input.workerTokens),
    outputTokens: tokenLimit(input.outputTokens, 128),
    encoding: encodings.find((e) => e === input.encoding) ?? "auto",
    workerEncoding: encodings.find((e) => e === input.workerEncoding) ?? "auto",
  };
}
export function workerModel(model: Model): Model {
  if (!model.worker || model.worker === model.model) return model;
  return {
    ...model,
    model: model.worker,
    contextTokens: model.workerTokens,
    encoding: model.workerEncoding ?? "auto",
  };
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
      if (saved && typeof saved.model === "string" && saved.endpoint) {
        this.value = {
          ...memoryOptions(saved),
          client:
            typeof saved.client === "string" &&
            /^[\w.-]{1,80}$/u.test(saved.client)
              ? saved.client
              : newId(),
          endpoint: validateEndpoint(saved.endpoint),
          model: saved.model,
          tools: saved.tools !== false,
          worker: typeof saved.worker === "string" ? saved.worker.trim() : "",
          sequential: saved.sequential === true,
          stream: saved.stream === true,
          painter:
            typeof saved.painter === "string" ? saved.painter.trim() : "",
          key: "",
        };
        if (saved.client !== this.value.client) {
          const { key: _private, ...safe } = this.value;
          localStorage.setItem(this.name, JSON.stringify(safe));
        }
      }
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
    if (
      (value.contextTokens !== undefined && !tokenLimit(value.contextTokens)) ||
      (value.workerTokens !== undefined && !tokenLimit(value.workerTokens)) ||
      (value.outputTokens !== undefined &&
        (!tokenLimit(value.outputTokens, 128) ||
          value.outputTokens >
            Math.min(
              value.contextTokens ?? defaultWindow,
              value.worker?.trim()
                ? (value.workerTokens ?? defaultWindow)
                : Infinity,
            ) /
              2))
    )
      throw Error(
        "上下文窗口至少 1024，回复预留至少 128，且不能超过最小窗口的一半。",
      );
    const same =
      endpoint === this.value.endpoint &&
      value.model.trim() === this.value.model &&
      (value.worker?.trim() ?? "") === (this.value.worker ?? "") &&
      this.value.remember !== false;
    const saved = {
      ...memoryOptions(value),
      client: same && this.value.client ? this.value.client : newId(),
      endpoint,
      model: value.model.trim(),
      tools: value.tools,
      painter: value.painter?.trim(),
      worker: value.worker?.trim(),
      sequential: !!value.sequential,
      stream: !!value.stream,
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
export type ToolName = Tool | `keel_${string}`;
export type ToolCall = {
  id: string;
  type: "function";
  function: { name: ToolName; arguments: string };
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
  tools: ToolName[],
  signal: AbortSignal,
  progress?: (text: string) => void,
): Promise<Message> {
  return dispatch<Message>(
    model.stream && progress ? "stream" : "chat",
    {
      endpoint: model.endpoint,
      model: model.model,
      key: model.key,
      tools,
      messages,
    },
    signal,
    model.stream ? progress : undefined,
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
export function probeLimits(model: Model, signal: AbortSignal) {
  return dispatch<{ main: number | null; worker: number | null }>(
    "limits",
    {
      endpoint: validateEndpoint(model.endpoint),
      model: model.model.trim(),
      worker: model.worker?.trim() || undefined,
      key: model.key,
    },
    signal,
  );
}
export type Measurement = { encoding: string; tools: number; parts: number[] };
export function measure(
  model: Model,
  parts: string[],
  tools: ToolName[],
  signal: AbortSignal,
) {
  return dispatch<Measurement>(
    "measure",
    { model: model.model, encoding: model.encoding ?? "auto", parts, tools },
    signal,
  );
}
async function readStream<T>(
  response: Response,
  receive: (delta: string) => void,
): Promise<T> {
  if (!response.body) throw Error("未收到模型回复。");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop()!;
      for (const line of lines) {
        const row = JSON.parse(line);
        if (row.error) throw Error(row.error);
        if (row.result) return row.result as T;
        if (typeof row.delta === "string") receive(row.delta);
      }
    }
  } finally {
    reader.releaseLock();
  }
  throw Error("模型回复中断，未提交这次结果。");
}
async function dispatch<T>(
  action: "chat" | "portrait" | "stream" | "measure" | "limits",
  data: Record<string, unknown>,
  signal: AbortSignal,
  progress?: (text: string) => void,
) {
  signal.throwIfAborted();
  let partial = "";
  const receive = (delta: string) => {
    if (!progress || signal.aborted) return;
    partial += delta;
    progress(partial);
  };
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
    if (native) {
      if (action === "stream") {
        const chunks = new Channel<string>();
        chunks.onmessage = receive;
        return await invoke<T>("assistant_stream", { request, chunks });
      }
      return await invoke<T>("assistant_" + action, { request });
    }
    const response = await fetch("/api/v1/assistant/" + action, {
      method: "POST",
      headers,
      body: JSON.stringify(request),
      cache: "no-store",
      signal,
    });
    if (action === "stream" && response.ok)
      return await readStream<T>(response, receive);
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
    progress = undefined;
    signal.removeEventListener("abort", cancel);
  }
}

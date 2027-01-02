import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronDown,
  Pencil,
  Play,
  Plus,
  Puzzle,
  Power,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { call, explain } from "../../../host/bridge";
import type {
  PluginInfo,
  PluginAction,
  PluginResult,
  PluginSpec,
} from "../../../host/protocol";
import { useStudio, type Studio } from "../../../host/studio";
import { cursor, privateAccess, selectionText } from "../tools";
import type { Model } from "../connection";
import { backendName, supportsPlugins, target } from "./session";
import "./panel.css";

type Reading = {
  key: string;
  title: string;
  value?: number;
  error?: string;
  revision: string;
};
const nearby = (studio: Studio) => {
  const now = cursor(studio);
  return now ? selectionText(now, { ...privateAccess, context: "nearby" }) : "";
};

// Only run on the existing pause transition. One edit clears a visible result.
// No author note, model request, automatic edit or persisted result.
export function usePluginPause(
  studio: Studio,
  book?: string,
  chapter?: string,
) {
  const [reports, show] = useState<Reading[]>([]);
  const epoch = useRef(0);
  const reset = useCallback(() => {
    epoch.current++;
    show((rows) => (rows.length ? [] : rows));
  }, []);
  useEffect(() => {
    if (!book || !chapter || !supportsPlugins(studio)) return;
    // Opening the assistant wakes the UI. Retain the result until the
    // manuscript actually changes, even if the editor has lost focus.
    let written: (() => void) | undefined;
    const unbind = studio.rhythm.subscribe(() => {
      const rhythm = studio.rhythm.get();
      if (rhythm.phase !== "pause" || document.hidden) return;
      const current = ++epoch.current;
      const view = studio.buffer.view;
      const doc = view?.state.doc;
      const valid = () =>
        current === epoch.current &&
        studio.get().project?.doc.id === book &&
        studio.get().project?.doc.active === chapter &&
        studio.rhythm.get().phase !== "writing" &&
        studio.buffer.view?.state.doc === doc &&
        !view?.composing &&
        !document.hidden;
      const run = async () => {
        if (!doc || !valid() || !studio.get().project?.revision) return;
        const tools = (await call("assistant.plugins", { id: book })).filter(
          (p) => p.enabled && p.pause,
        );
        if (!tools.length || !valid()) return;
        const text = nearby(studio);
        if (!text) return;
        const rows: Reading[] = [];
        for (const p of tools) {
          if (!valid()) return;
          const { key, title, revision } = p;
          try {
            const { output } = await call("assistant.pluginRun", {
              target: target(book, p),
              pause: true,
              input: { text },
            });
            rows.push({ key, title, revision, value: output.value });
          } catch (e) {
            rows.push({ key, title, revision, error: explain(e) });
          }
        }
        if (valid()) {
          written?.();
          written = studio.buffer.onWritten(() => {
            written?.();
            written = undefined;
            reset();
          });
          show(rows);
        }
      };
      void run().catch(() => {
        /* A closing book must not interrupt the writer. */
      });
    });
    return () => {
      unbind();
      written?.();
      reset();
    };
  }, [studio, book, chapter, reset]);
  return { reports, reset };
}

type Props = {
  studio: Studio;
  book: string;
  model: Model;
  back: () => void;
  compose: (q: string) => void;
  setup: () => void;
  reports: Reading[];
  reset: () => void;
};
type Change = PluginAction | "rollback";
function PluginRow({
  studio,
  book,
  p,
  client,
  modify,
  busy,
  compose,
  reading,
}: {
  studio: Studio;
  book: string;
  p: PluginInfo;
  client?: string;
  busy: boolean;
  modify: (action: Change) => void;
  compose: Props["compose"];
  reading?: Reading;
}) {
  const [code, setCode] = useState<PluginSpec>();
  const [error, fail] = useState("");
  const [result, show] = useState<PluginResult>();
  const [waiting, setWaiting] = useState(false);
  const [remove, confirm] = useState(false);
  const link = target(book, p);
  const assigned = !!client && client === p.client;
  const tryAction = async (run: boolean) => {
    setWaiting(true);
    fail("");
    try {
      if (!run) setCode(await call("assistant.pluginSource", link));
      else {
        show(undefined);
        const text = nearby(studio);
        if (!text) throw Error("光标附近暂时没有正文。");
        show(
          await call("assistant.pluginRun", {
            target: link,
            input: { text },
            pause: false,
          }),
        );
      }
    } catch (e) {
      fail(explain(e));
    } finally {
      setWaiting(false);
    }
  };
  return (
    <article className="book-plugin" data-off={!p.enabled || undefined}>
      <div className="plugin-line">
        <h4>{p.title}</h4>
        <button
          aria-label={(p.enabled ? "停用" : "启用") + p.title}
          onClick={() => modify(p.enabled ? "disable" : "enable")}
          disabled={busy}
        >
          <Power size={13} />
          {p.enabled ? "已启用" : "已停用"}
        </button>
      </div>
      <p>{p.description}</p>
      {reading && (
        <p className="plugin-metric">
          上次停笔 · {reading.error ?? reading.value}
        </p>
      )}
      <fieldset disabled={busy || waiting}>
        {p.enabled && (
          <>
            {!!client && (
              <label>
                <input
                  type="checkbox"
                  checked={assigned}
                  onChange={() => modify(assigned ? "disconnect" : "connect")}
                />
                允许当前模型调用
              </label>
            )}
            <label>
              <input
                type="checkbox"
                checked={p.pause}
                onChange={() => modify(p.pause ? "offPause" : "onPause")}
              />
              停笔小结出现时在本机运行
            </label>
          </>
        )}
        <div className="plugin-actions">
          {p.enabled && (
            <button type="button" onClick={() => void tryAction(true)}>
              <Play size={13} />
              试用附近正文
            </button>
          )}
          {assigned && p.enabled && (
            <button
              type="button"
              onClick={() =>
                compose(
                  "帮我更新插件 " +
                    p.key +
                    "，先查看当前源码和测试。新的要求是",
                )
              }
            >
              <Pencil size={12} />
              让助手改
            </button>
          )}
          {p.previous && p.enabled && (
            <button type="button" onClick={() => modify("rollback")}>
              <RotateCcw size={13} />
              回退一版
            </button>
          )}
        </div>
        {result && (
          <p className="plugin-result" role="status">
            {backendName(result.backend)} · 结果 {result.output.value}
            {!!result.output.marks.length && (
              <span>标记 {result.output.marks.join("、")}</span>
            )}
          </p>
        )}
        <div className="plugin-line">
          <button
            type="button"
            aria-expanded={!!code}
            onClick={() => (code ? setCode(undefined) : void tryAction(false))}
          >
            <ChevronDown size={13} />
            源码与 {p.tests} 项测试
          </button>
          {!remove && (
            <button
              type="button"
              aria-label={"移除" + p.title}
              onClick={() => confirm(true)}
            >
              <Trash2 size={13} />
              移除
            </button>
          )}
        </div>
        {code && (
          <div className="plugin-code">
            <code>keel_{p.key}</code>
            <pre>{code.source}</pre>
            <ol>
              {code.tests.map((t, i) => (
                <li key={i}>
                  <code>
                    {JSON.stringify(
                      Object.fromEntries(
                        Object.entries(t.input).filter(([, v]) => !!v),
                      ),
                    )}
                  </code>{" "}
                  → {t.expect}
                  {!!t.marks?.length && " · 标记 " + t.marks.join("、")}
                </li>
              ))}
            </ol>
          </div>
        )}
        {remove && (
          <div className="plugin-confirm">
            <p>同时移除本书保存的源码、测试和上一版。</p>
            <button type="button" onClick={() => confirm(false)}>
              取消
            </button>
            <button type="button" onClick={() => modify("remove")}>
              确认移除
            </button>
          </div>
        )}
      </fieldset>
      {error && (
        <p className="connection-error" role="alert">
          {error}
        </p>
      )}
    </article>
  );
}

export function PluginPanel({
  studio,
  book,
  model,
  back,
  compose,
  setup,
  reports,
  reset,
}: Props) {
  const { prefs, growth } = useStudio(studio);
  const [rows, set] = useState<PluginInfo[]>();
  const [error, fail] = useState("");
  const [busy, lock] = useState(false);
  const client = model.tools && model.endpoint ? model.client : undefined;
  const refresh = useCallback(async () => {
    try {
      set(await call("assistant.plugins", { id: book }));
    } catch (e) {
      fail(explain(e));
    }
  }, [book]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const modify = async (p: PluginInfo, action: Change) => {
    lock(true);
    fail("");
    try {
      const ref = target(book, p);
      if (action === "rollback") {
        const receipt = await call("assistant.pluginRevert", ref);
        if (studio.get().project?.doc.id !== book) return;
        if (!receipt.ticket) throw Error("未能取得回退凭据，请重试。");
        await call("assistant.pluginPublish", {
          id: book,
          client: p.client,
          ticket: receipt.ticket,
        });
        await refresh();
      } else {
        set(
          await call("assistant.pluginChange", {
            target: ref,
            action,
            client: action === "connect" ? client : undefined,
          }),
        );
      }
      reset();
    } catch (e) {
      fail(explain(e));
      await refresh();
    } finally {
      lock(false);
    }
  };
  return (
    <section className="follow-panel plugin-panel" aria-label="本书插件管理">
      <div className="follow-title">
        <button type="button" onClick={back}>
          <ArrowLeft size={15} />
          回到对话
        </button>
        {client ? (
          <button type="button" onClick={() => compose("帮我写一个插件，")}>
            <Plus size={15} />
            编写插件
          </button>
        ) : (
          <button type="button" onClick={setup}>
            连接并开启工具
          </button>
        )}
      </div>
      <h3>
        <Puzzle size={16} />
        本书插件
      </h3>
      <p>
        插件只计算传入的数据。试用和停笔运行只读光标附近的正文，不含思路，也不发送给模型。
      </p>
      {(!prefs.pauseStats || !growth?.enabled) &&
        rows?.some((p) => p.pause) && (
          <p className="plugin-hint">
            启用成长记录和停笔小结后，插件才会在停笔时运行。
          </p>
        )}
      {error && (
        <p role="alert" className="connection-error">
          {error}
        </p>
      )}
      {rows && !rows.length && (
        <div className="plugin-start">
          <strong>把常做的检查交给助手</strong>
          <p>直接告诉它要检查什么，测试通过后就能在这本书里使用。</p>
          {client && (
            <button
              type="button"
              onClick={() =>
                compose(
                  "帮我写一个插件，统计“仿佛”出现了几次，标记它重复出现的行号。",
                )
              }
            >
              试试「重复用词」
            </button>
          )}
        </div>
      )}
      {rows?.map((p) => (
        <PluginRow
          key={p.revision}
          p={p}
          client={client}
          book={book}
          studio={studio}
          busy={busy}
          compose={compose}
          modify={(action) => void modify(p, action)}
          reading={reports.find((r) => r.revision === p.revision)}
        />
      ))}
      {!!rows?.length && (
        <p className="plugin-hint">
          允许调用会向当前连接提供名称和用法。更新插件时助手可查看源码和测试。更新或回退后，需要重新开启停笔运行。
        </p>
      )}
    </section>
  );
}

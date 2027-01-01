import {
  useEffect,
  useState,
  useRef,
  type Dispatch,
  type SetStateAction,
} from "react";
import { explain } from "../../../host/bridge";
import { SwitchControl } from "../../../shared/ui";
import {
  encodings,
  defaultWindow,
  probeLimits,
  type Model,
} from "../connection";

export function BudgetSettings({
  model,
  set,
}: {
  model: Model;
  set: Dispatch<SetStateAction<Model>>;
}) {
  const [reading, read] = useState(false);
  const [status, inform] = useState("");
  const pending = useRef<AbortController | undefined>(undefined);
  const worker =
    !!model.worker?.trim() && model.worker.trim() !== model.model.trim();
  useEffect(() => {
    inform("");
    read(false);
    return () => pending.current?.abort();
  }, [model.endpoint, model.key, model.model, model.worker]);
  const probe = async () => {
    const request = new AbortController();
    pending.current = request;
    read(true);
    try {
      const limits = await probeLimits(model, request.signal);
      if (request.signal.aborted) return;
      set((current) =>
        current.endpoint === model.endpoint &&
        current.model === model.model &&
        current.worker === model.worker &&
        current.key === model.key
          ? {
              ...current,
              contextTokens: limits.main ?? current.contextTokens,
              workerTokens: limits.worker ?? current.workerTokens,
            }
          : current,
      );
      inform(
        "主模型" +
          (limits.main ? " " + limits.main : "未提供窗口") +
          (worker
            ? "，子模型" + (limits.worker ? " " + limits.worker : "未提供窗口")
            : "") +
          "。保存后生效。",
      );
    } catch (error) {
      if (!request.signal.aborted) inform(explain(error));
    } finally {
      if (!request.signal.aborted) read(false);
    }
  };
  const pair = (
    name: string,
    key: "contextTokens" | "workerTokens",
    tokenizer: "encoding" | "workerEncoding",
  ) => (
    <div className="token-inputs">
      <label>
        {name}上下文窗口
        <input
          className="field"
          type="number"
          min="1024"
          max="16777216"
          step="1"
          inputMode="numeric"
          value={model[key] ?? ""}
          placeholder={"暂按 " + defaultWindow}
          onChange={(e) =>
            set({
              ...model,
              [key]: e.target.value ? Number(e.target.value) : undefined,
            })
          }
        />
      </label>
      <label>
        {name}分词器
        <select
          className="field"
          value={model[tokenizer] ?? "auto"}
          onChange={(e) => set({ ...model, [tokenizer]: e.target.value })}
        >
          {encodings.map((name) => (
            <option key={name} value={name}>
              {name === "auto"
                ? "按模型名识别"
                : name === "bytes"
                  ? "按字节保守估算"
                  : name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
  return (
    <details className="budget-settings">
      <summary>话题记忆与上下文窗口</summary>
      <div className="setting-row">
        <div>
          <strong>在本机保留本书话题</strong>
          <p className="tip">
            每部作品单独保存公开问答和摘要。可在创作跟进里继续、结束或删除。关闭只影响之后的对话。
          </p>
        </div>
        <SwitchControl
          label="在本机保留本书话题"
          on={model.remember !== false}
          onChange={() => set({ ...model, remember: model.remember === false })}
        />
      </div>
      <div className="setting-row">
        <div>
          <strong>请主模型辨别模糊话题</strong>
          <p className="tip">
            默认在本机判断。开启后，遇到拿不准的请求，会额外发送当前问题和候选话题的简短标题，可能计费。
          </p>
        </div>
        <SwitchControl
          label="请主模型辨别模糊话题"
          on={!!model.resolveTopics}
          onChange={() =>
            set({ ...model, resolveTopics: !model.resolveTopics })
          }
        />
      </div>
      <p className="tip">
        按服务实际配置填写，单位为
        token。下方的读取按钮只用当前地址和密钥查询模型列表，不发送聊天或书稿。
      </p>
      <button
        type="button"
        className="link"
        disabled={reading || !model.model.trim() || !model.endpoint}
        onClick={() => void probe()}
      >
        {reading ? "正在读取…" : "从服务读取窗口"}
      </button>
      {status && (
        <p className="tip" role="status">
          {status}
        </p>
      )}
      <fieldset disabled={reading}>
        {pair("主模型", "contextTokens", "encoding")}
        {worker && pair("子模型", "workerTokens", "workerEncoding")}
        <label>
          回复预留
          <input
            type="number"
            className="field"
            min="128"
            step="1"
            inputMode="numeric"
            value={model.outputTokens ?? ""}
            placeholder="随窗口调整，最多预留 4096"
            onChange={(e) =>
              set({
                ...model,
                outputTokens: e.target.value
                  ? Number(e.target.value)
                  : undefined,
              })
            }
          />
        </label>
      </fieldset>
      <p className="tip">
        此处预留会减少可用输入空间。未识别的分词器按 UTF-8
        字节保守估算，消息格式和工具仍会留出余量。
      </p>
    </details>
  );
}

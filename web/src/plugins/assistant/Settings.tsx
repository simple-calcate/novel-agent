import { useState } from "react";
import { type Props, useStudio } from "../../host/studio";
import { floatPet } from "./Desktop";
import { desktop, explain } from "../../host/bridge";
import { SwitchControl } from "../../shared/ui";
import { connection, useModel } from "./connection";
import { BudgetSettings } from "./topics/BudgetSettings";
export function AssistantSettings({ studio }: Props) {
  const {
    prefs,
    floating,
    changingFloat,
    assistantName = "小鹭",
  } = useStudio(studio);
  const config = useModel(studio);
  const [model, set] = useState(config);
  const [error, tell] = useState("");
  return (
    <div className="assistant-settings">
      <div className="setting-row">
        <div>
          <strong>桌边的{assistantName}</strong>
          <p className="tip">
            点对话里的头像能改造型，也可以直接说「变成一只白狐」。专注或通读时自动收起。
            {studio.keyLabel("assistant") &&
              "随时按 " + studio.keyLabel("assistant") + " 打开。"}
          </p>
        </div>
        <SwitchControl
          label={"显示" + assistantName}
          on={!prefs.assistantHidden}
          onChange={() =>
            studio.preferences({ assistantHidden: !prefs.assistantHidden })
          }
        />
      </div>
      {desktop && (
        <div className="setting-row">
          <div>
            <strong>桌面悬浮</strong>
            <p className="tip">
              窗口最小化后也能继续聊。只在本次运行有效，退出砚舟时收起。
            </p>
          </div>
          <SwitchControl
            label="桌面悬浮"
            disabled={changingFloat}
            on={!!floating}
            onChange={() => void floatPet(studio, !floating)}
          />
        </div>
      )}
      <form
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          tell("");
          try {
            connection(studio).configure(model);
            studio.close();
            studio.assistant(true);
          } catch (err) {
            tell(
              err instanceof TypeError
                ? "请填写完整的接口地址。"
                : explain(err),
            );
          }
        }}
      >
        <p className="tip">
          使用兼容 Chat Completions
          的本机或远程服务。发送时，服务方能看到问题、搭档口吻、同一话题的上下文和你授权的资料。设计搭档时只发本次要求和当前造型描述。
        </p>
        <label>
          接口地址
          <input
            className="field"
            required
            maxLength={1000}
            type="url"
            value={model.endpoint}
            onChange={(e) =>
              set({
                ...model,
                endpoint: e.target.value,
                key: "",
                contextTokens: undefined,
                workerTokens: undefined,
              })
            }
            placeholder="http://127.0.0.1:11434/v1"
          />
        </label>
        <label>
          模型名称
          <input
            className="field"
            required
            maxLength={180}
            value={model.model}
            onChange={(e) =>
              set({
                ...model,
                model: e.target.value,
                contextTokens: undefined,
                encoding: "auto",
              })
            }
            placeholder="填入服务中可用的模型 ID"
          />
        </label>
        <label>
          API 密钥
          <input
            className="field"
            autoComplete="off"
            type="password"
            maxLength={8192}
            placeholder="仅本次窗口有效，本机服务可留空"
            value={model.key}
            onChange={(e) => set({ ...model, key: e.target.value })}
          />
        </label>
        <div className="setting-row">
          <div>
            <strong>工具调用</strong>
            <p className="tip">
              可查询已授权的稿件和素材，提交待确认的草稿。若模型只支持普通对话，可关闭此项。
            </p>
          </div>
          <SwitchControl
            label="工具调用"
            on={model.tools}
            onChange={() => set({ ...model, tools: !model.tools })}
          />
        </div>
        <details className="worker-settings">
          <summary>主对话与后台分工</summary>
          <p className="tip">
            主对话负责协调。写作请求默认交给子对话，同时最多两项。分工、汇总和中途修改方向可能产生多次请求，按服务方规则计费。
          </p>
          <label>
            子对话模型
            <input
              className="field"
              type="text"
              maxLength={180}
              value={model.worker ?? ""}
              onChange={(e) =>
                set({
                  ...model,
                  worker: e.target.value,
                  workerTokens: undefined,
                  workerEncoding: "auto",
                })
              }
              placeholder="留空沿用主对话模型"
            />
          </label>
          <p className="tip">
            使用相同的服务地址和密钥。主对话和子对话共用你在稿纸上选定的分享范围。
          </p>
          <div className="setting-row">
            <div>
              <strong>子任务逐项处理</strong>
              <p className="tip">
                适合一次只能承担少量工作的模型。主对话仍可接话。
              </p>
            </div>
            <SwitchControl
              label="子任务逐项处理"
              on={!!model.sequential}
              onChange={() => set({ ...model, sequential: !model.sequential })}
            />
          </div>
          <div className="setting-row">
            <div>
              <strong>边生成边显示</strong>
              <p className="tip">
                需要服务支持流式对话。收到完整回复后才会展示可采纳的草稿。
              </p>
            </div>
            <SwitchControl
              label="边生成边显示"
              on={!!model.stream}
              onChange={() => set({ ...model, stream: !model.stream })}
            />
          </div>
        </details>
        <BudgetSettings model={model} set={set} />
        <details
          className="paint-settings"
          open={!!config.painter || undefined}
        >
          <summary>AI 绘图（选填）</summary>
          <p className="tip">
            文字模型就能设计会动的搭档。想另画一张插画，可填写同一服务的绘图模型，需支持
            /images/generations 并返回
            b64_json。每次绘图前都能检查描述，服务可能收费。
          </p>
          <label>
            绘图模型
            <input
              type="text"
              className="field"
              value={model.painter ?? ""}
              maxLength={180}
              onChange={(e) => set({ ...model, painter: e.target.value })}
              placeholder="填入服务中可用的绘图模型 ID"
            />
          </label>
        </details>
        <p className="tip">
          密钥只保留到本次退出。
          {model.remember === false
            ? "本次聊天仅保留在窗口里。"
            : "本书的公开问答会保存在本机。可在「话题记忆」中关闭。"}
          更换服务或模型后需手动接回旧话题。
        </p>
        {error && (
          <p className="connection-error" role="alert">
            {error}
          </p>
        )}
        <div className="connection-actions">
          {config.endpoint && (
            <button
              className="link"
              type="button"
              onClick={() => {
                connection(studio).clear();
                set(connection(studio).get());
                tell("");
              }}
            >
              清除连接设置
            </button>
          )}
          <span className="spacer" />
          <button className="btn primary" type="submit">
            保存并打开对话
          </button>
        </div>
      </form>
    </div>
  );
}

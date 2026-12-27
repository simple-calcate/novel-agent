import { useState } from "react";
import { type Props, useStudio } from "../../host/studio";
import { floatPet } from "./Desktop";
import { native, explain } from "../../host/bridge";
import { SwitchControl } from "../../shared/ui";
import { connection, useModel } from "./connection";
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
      {native && (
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
          的本机或远程服务。只有发送问题时才连接，服务方能看到问题、搭档的名字和口吻、对话上下文和你允许使用的书稿资料。设计搭档时只发本次要求和当前造型描述。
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
              set({ ...model, endpoint: e.target.value, key: "" })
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
            onChange={(e) => set({ ...model, model: e.target.value })}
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
          只在本机记住地址、模型名与工具开关。切换作品或重新保存设置会结束当前对话。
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

import { touchInput } from "../host/bridge";
import { useStudio, type Props } from "../host/studio";
import { SwitchControl } from "../shared/ui";
import {
  defaultRhythm,
  paceLabels,
  pauseItems,
  writingItems,
  type Pace,
} from "./rhythmOptions";

function Options<T extends string>({
  title,
  items,
  values,
  change,
}: {
  title: string;
  items: Record<T, string>;
  values: T[];
  change: (next: T[]) => void;
}) {
  return (
    <fieldset>
      <legend>{title}</legend>
      {(Object.keys(items) as T[]).map((key) => {
        const on = values.includes(key);
        return (
          <button
            key={key}
            type="button"
            aria-pressed={on}
            onClick={() =>
              change(on ? values.filter((k) => k !== key) : [...values, key])
            }
          >
            {items[key]}
          </button>
        );
      })}
    </fieldset>
  );
}

export function RhythmPreferences({ studio }: Props) {
  const { prefs, growth } = useStudio(studio);
  return (
    <>
      <div className="setting-row">
        <div>
          <strong>动笔时自动专注</strong>
          <p className="tip">
            {touchInput
              ? "动笔后工具自动淡出，轻点稿纸就能唤回。"
              : "写起来后淡出工具。移动鼠标、轻点稿纸或按 Esc 就能找回。"}
          </p>
        </div>
        <SwitchControl
          label="动笔时自动专注"
          on={prefs.autoFocus}
          onChange={() => studio.preferences({ autoFocus: !prefs.autoFocus })}
        />
      </div>
      <div className="setting-row">
        <div>
          <strong>停笔小结</strong>
          <p className="tip">
            {growth?.enabled === false
              ? "成长记录已暂停。开启后才能显示本次数据。"
              : "在稿纸留白处看字数、休息时间和故事里的细节。只在本机计算。"}
          </p>
        </div>
        <SwitchControl
          label="停笔小结"
          on={prefs.pauseStats}
          onChange={() =>
            studio.preferences({
              pauseStats: !prefs.pauseStats,
              pauseShow: prefs.pauseShow.length
                ? prefs.pauseShow
                : defaultRhythm.pauseShow,
            })
          }
        />
      </div>
      {(prefs.autoFocus || prefs.pauseStats) && (
        <div className="setting-row pause-delay">
          <div>
            <strong>等多久算停笔</strong>
            <p className="tip">
              {prefs.pauseDelay === "natural"
                ? "句末和换段等 8 秒，句中等 15 秒。"
                : "助手的停笔检查单独计时。"}
            </p>
          </div>
          <div className="chips" role="group" aria-label="等多久算停笔">
            {(Object.keys(paceLabels) as Pace[]).map((delay) => (
              <button
                key={delay}
                aria-pressed={prefs.pauseDelay === delay}
                onClick={() => studio.preferences({ pauseDelay: delay })}
              >
                {paceLabels[delay]}
              </button>
            ))}
          </div>
        </div>
      )}
      <details className="rhythm-options">
        <summary>选择动笔和停笔时显示的内容</summary>
        <Options
          title="动笔时保留"
          items={writingItems}
          values={prefs.writingKeep}
          change={(writingKeep) =>
            studio.preferences({ autoFocus: true, writingKeep })
          }
        />
        <p className="tip">
          只保留已经打开的目录或助手。字数和计时需要开启成长记录。
        </p>
        <Options
          title="停笔时展示"
          items={pauseItems}
          values={prefs.pauseShow}
          change={(pauseShow) =>
            studio.preferences({ pauseStats: pauseShow.length > 0, pauseShow })
          }
        />
        <p className="tip">
          有内容才展示。点小结可以看详情。也可以对助手说「写作时只留计时，停笔时加上人物」。
        </p>
        <button
          type="button"
          className="link"
          onClick={() => studio.preferences(defaultRhythm)}
        >
          恢复动笔和停笔的默认设置
        </button>
      </details>
    </>
  );
}

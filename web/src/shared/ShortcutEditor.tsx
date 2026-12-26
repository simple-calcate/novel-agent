import { useEffect, useState } from "react";
import { RotateCcw } from "lucide-react";
import { useStudio, type Props } from "../host/studio";
import {
  commands,
  commandIds,
  matchCommand,
  chord,
  display,
  type Command,
} from "../host/shortcuts";

const reserved = new Set([
  "Ctrl+C",
  "Ctrl+X",
  "Ctrl+V",
  "Ctrl+Z",
  "Ctrl+Y",
  "Ctrl+Shift+Z",
  "Ctrl+A",
  "Ctrl+Shift+V",
]);
export function ShortcutEditor({ studio }: Props) {
  const {
    prefs: { shortcuts },
  } = useStudio(studio);
  const [active, listen] = useState<Command>();
  const [error, tell] = useState("");
  useEffect(() => {
    if (!active) return;
    function key(e: KeyboardEvent) {
      if (!active || e.isComposing || e.keyCode === 229) return;
      if (e.key === "Tab") {
        listen(undefined);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        listen(undefined);
        return;
      }
      if (["Control", "Meta", "Alt", "Shift"].includes(e.key)) return;
      const unset =
        e.key === "Backspace" &&
        !e.altKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.shiftKey;
      const value = unset ? "" : chord(e);
      if (!unset && !value) {
        tell("请同时按下 Ctrl、Alt 等修饰键，或使用功能键。");
        return;
      }
      if (reserved.has(value)) {
        tell("这个组合用于基础编辑，请换一个组合。");
        return;
      }
      const used = matchCommand(shortcuts, value);
      if (used && used !== active) {
        tell("已用于「" + commands[used][0] + "」，请先改掉它或换一个组合。");
        return;
      }
      studio.preferences({ shortcuts: { ...shortcuts, [active]: value } });
      listen(undefined);
    }
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [active, shortcuts, studio]);
  return (
    <section className="shortcut-editor">
      <div className="key-intro">
        <p className="tip">点按键位后直接按新组合。退格键清除，Esc 取消。</p>
        <button
          className="link"
          onClick={() => {
            listen(undefined);
            studio.preferences({ shortcuts: {} });
          }}
        >
          <RotateCcw size={14} />
          恢复默认
        </button>
      </div>
      {commandIds.map((id) => (
        <div className="key-row" key={id}>
          <span>{commands[id][0]}</span>
          <button
            aria-label={"更改" + commands[id][0] + "快捷键"}
            className="key-capture"
            aria-pressed={active === id}
            onClick={() => {
              tell("");
              listen(active === id ? undefined : id);
            }}
          >
            {active === id ? "请按新组合…" : display(shortcuts, id) || "未设置"}
          </button>
          {active === id && error && <small role="alert">{error}</small>}
        </div>
      ))}
      <p className="tip">
        在思路里用 @ 标人物，# 标大纲，&amp; 标设定，~ 标时间线，+
        调用素材和模板。按 Tab
        接受候选。选中正文中的名字后再按引用快捷键，可以直接在段下补充说明。
      </p>
    </section>
  );
}

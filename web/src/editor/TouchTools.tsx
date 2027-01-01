import {
  AtSign,
  BookOpenText,
  Clock3,
  Focus,
  Hash,
  History,
  LibraryBig,
  MapPin,
  PencilLine,
  Redo2,
  Search,
  Shapes,
  SlidersHorizontal,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { execute } from "../host/actions";
import { type Props, useMetrics, useStudio } from "../host/studio";
import { IconButton, Menu, MenuItem } from "../shared/ui";
import "./touch.css";

const tools = {
  undo: ["撤销", Undo2],
  redo: ["重做", Redo2],
  person: ["引用人物", AtSign],
  outline: ["引用大纲", Hash],
  world: ["引用设定", MapPin],
  time: ["引用时间线", Clock3],
  extra: ["素材与模板", Shapes],
  lookup: ["查阅素材", LibraryBig],
  find: ["查找替换", Search],
  history: ["创作轨迹", History],
  chapters: ["作品目录", BookOpenText],
  focus: ["专注写作", Focus],
} satisfies Record<string, [string, LucideIcon]>;
type Tool = keyof typeof tools;
const ids = Object.keys(tools) as Tool[];
function pinned(value?: string[]): [Tool, Tool] {
  if (
    !Array.isArray(value) ||
    value.length !== 2 ||
    value[0] === value[1] ||
    !value.every((v) => ids.includes(v as Tool))
  )
    return ["undo", "redo"];
  return [value[0] as Tool, value[1] as Tool];
}

export function TouchPreferences({ studio }: Props) {
  const { prefs } = useStudio(studio);
  const picks = pinned(prefs.touchTools);
  return (
    <section className="touch-options">
      <h3>把常用动作放在拇指旁</h3>
      <p className="tip">
        底栏留两个位置。其他动作随时点「写作工具」就能找到。
      </p>
      {picks.map((tool, i) => {
        const Icon = tools[tool][1];
        return (
          <label key={i} className="setting-row">
            <Icon size={19} aria-hidden />
            <span>第{i ? "二" : "一"}个按钮</span>
            <select
              className="field"
              value={tool}
              onChange={(e) => {
                const next = e.target.value as Tool;
                const index = picks.indexOf(next);
                const changed = [...picks];
                if (index !== -1) changed[index] = tool;
                changed[i] = next;
                studio.preferences({ touchTools: changed });
              }}
            >
              {ids.map((id) => (
                <option key={id} value={id}>
                  {tools[id][0]}
                </option>
              ))}
            </select>
          </label>
        );
      })}
      <div className="touch-demo" aria-hidden>
        <PencilLine size={16} />
        <span>稿纸</span>
        {picks.map((id) => {
          const [label, Icon] = tools[id];
          return (
            <i key={id}>
              <Icon size={19} />
              {label}
            </i>
          );
        })}
        <i>
          <SlidersHorizontal size={19} />
          写作工具
        </i>
      </div>
      <h3>在稿纸上</h3>
      <p>
        长按选中人名，点「写作工具 →
        引用人物」，就能在原段下写设定。没有选字时，点「引用人物」可调出已有角色。
      </p>
      <p>轻点「正文」或「思路」转换这一段。工具淡出后，轻点稿纸即可唤回。</p>
    </section>
  );
}

export function TouchTools({ studio, compact }: Props & { compact: boolean }) {
  const { prefs } = useStudio(studio);
  const { canUndo, canRedo } = useMetrics(studio);
  const disabled = (id: Tool) =>
    (id === "undo" && !canUndo) || (id === "redo" && !canRedo);
  function run(id: Tool) {
    // Keep the tool IDs stored by earlier mobile builds.
    const command =
      id === "lookup" ? "materials" : id === "chapters" ? "catalog" : id;
    execute(studio, command, "touch");
  }
  return (
    <div className="touch-tools" onMouseDown={(e) => e.preventDefault()}>
      {!compact &&
        pinned(prefs.touchTools).map((id) => (
          <IconButton
            key={id}
            icon={tools[id][1]}
            label={tools[id][0]}
            disabled={disabled(id)}
            onClick={() => run(id)}
          />
        ))}
      <Menu
        label="写作工具"
        trigger={<SlidersHorizontal size={18} />}
        menuClass="touch-palette"
      >
        {ids.map((id) => (
          <MenuItem
            key={id}
            icon={tools[id][1]}
            onClick={() => run(id)}
            disabled={disabled(id)}
          >
            {tools[id][0]}
          </MenuItem>
        ))}
        <MenuItem
          icon={PencilLine}
          onClick={() => studio.show({ type: "settings", tab: "keys" })}
        >
          自定义底栏
        </MenuItem>
      </Menu>
    </div>
  );
}

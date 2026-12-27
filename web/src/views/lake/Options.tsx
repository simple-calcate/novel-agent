import { RotateCcw } from "lucide-react";
import { type Props, type Studio, useStudio } from "../../host/studio";

export const positions = [
  ["nw", "左上", "outline"],
  ["ne", "右上", "person"],
  ["sw", "左下", "page:history"],
  ["se", "右下", "time"],
] as const;

export function actions(studio: Studio) {
  const names = new Map(
    studio.boot.plan.contributions.cards.map((c) => [c.id, c.label]),
  );
  names.set("page:history", "创作轨迹");
  names.set("page:publish", "章节发布");
  const prefs = studio.get().prefs.options?.lake;
  const defaults = positions.map((p) => p[2]);
  const valid =
    Array.isArray(prefs) &&
    prefs.length === positions.length &&
    new Set(prefs).size === prefs.length &&
    prefs.every((s) => typeof s === "string" && names.has(s));
  const slots: string[] = valid
    ? prefs
    : [...new Set([...defaults, ...names.keys()])]
        .filter((k) => names.has(k))
        .slice(0, 4);
  return { names, slots };
}

export function Options({ studio }: Props) {
  const { prefs } = useStudio(studio);
  const { names, slots } = actions(studio);
  const update = (lake?: string[]) =>
    studio.preferences({ options: { ...prefs.options, lake } });
  const move = (index: number, id: string) => {
    const next = slots.slice();
    const previous = next.indexOf(id);
    if (previous >= 0) next[previous] = slots[index];
    next[index] = id;
    update(next);
  };
  return (
    <div className="lake-options">
      <div>
        <strong>「镜湖」书房入口</strong>
        <button className="link" onClick={() => update()}>
          <RotateCcw size={13} />
          恢复默认
        </button>
      </div>
      <p className="tip">中间固定写正文。选中已有的入口会交换两个位置。</p>
      <div className="lake-slots">
        {positions.map(([position, label], i) => (
          <label key={position} className="check">
            {label}
            <select
              className="select"
              aria-label={label + "入口"}
              value={slots[i]}
              onChange={(e) => move(i, e.target.value)}
            >
              {Array.from(names, ([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
    </div>
  );
}

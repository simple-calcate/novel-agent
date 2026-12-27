// One per-library map drives both the labels and actual command routing.
export const commands = {
  prose: ["转下一段正文", "Shift+Enter"],
  thought: ["另起一段思路", "Ctrl+J"],
  convert: ["切换正文与思路", "Ctrl+/"],
  person: ["引用人物", "Alt+1"],
  outline: ["引用大纲", "Alt+2"],
  world: ["引用世界观", "Alt+3"],
  time: ["引用时间线", "Alt+4"],
  extra: ["调用素材与模板", "Alt+5"],
  assistant: ["唤起写作助手", "Alt+A"],
  next: ["直接写下一章", "Ctrl+Enter"],
  back: ["回到落笔处", "Alt+ArrowLeft"],
  publish: ["准备发布", "Ctrl+Alt+P"],
  preview: ["只看正文", "Ctrl+Shift+P"],
  focus: ["专注写作", "Ctrl+Shift+F"],
  search: ["搜索书房", "Ctrl+K"],
  save: ["保存文稿", "Ctrl+S"],
  find: ["查找与替换", "Ctrl+F"],
  create: ["新建作品或章节", "Ctrl+Alt+N"],
  blank: ["空白稿纸", "Ctrl+Shift+N"],
  catalog: ["切换目录", "Alt+C"],
  materials: ["查看作品素材", "Alt+M"],
  history: ["创作轨迹", "Alt+H"],
} as const;
export type Command = keyof typeof commands;
export type Bindings = Partial<Record<Command, string>>;
export const commandIds = Object.keys(commands) as Command[];
export function binding(map: Bindings, id: Command) {
  return map[id] ?? commands[id][1];
}
export function display(map: Bindings, id: Command) {
  const key = binding(map, id);
  return key
    .replace("ArrowLeft", "←")
    .replace("ArrowRight", "→")
    .replace("ArrowDown", "↓")
    .replace("ArrowUp", "↑")
    .replaceAll("+", " ")
    .replace(
      "Ctrl",
      typeof navigator !== "undefined" && navigator.platform.includes("Mac")
        ? "⌘"
        : "Ctrl",
    );
}
const special: Record<string, string> = {
  Slash: "/",
  Period: ".",
  Comma: ",",
  Semicolon: ";",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Quote: "'",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  Space: "Space",
};
export function chord(e: KeyboardEvent) {
  if (
    e.isComposing ||
    e.keyCode === 229 ||
    e.getModifierState?.("AltGraph") ||
    [
      "Control",
      "Shift",
      "Meta",
      "Alt",
      "Dead",
      "Unidentified",
      "Process",
      "Escape",
      "Tab",
      "CapsLock",
    ].includes(e.key)
  )
    return "";
  if (
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !/^F([1-9]|1[0-9]|2[0-4])$/u.test(e.key) &&
    !(e.shiftKey && e.key === "Enter")
  )
    return "";
  const key =
    special[e.code] ??
    (/^(Digit\d|Key[A-Z])$/u.test(e.code)
      ? e.code.slice(-1)
      : e.key.length === 1
        ? e.key.toUpperCase()
        : e.key);
  return [
    e.ctrlKey || e.metaKey ? "Ctrl" : "",
    e.altKey ? "Alt" : "",
    e.shiftKey ? "Shift" : "",
    key,
  ]
    .filter(Boolean)
    .join("+");
}
export function matchCommand(map: Bindings, key: string) {
  if (!key) return;
  return commandIds.find((id) => binding(map, id) === key);
}

export const writingItems = {
  toolbar: "工具栏",
  status: "状态栏",
  sidebar: "章节目录",
  companion: "助手",
  words: "本次字数",
  elapsed: "计时",
} as const;
export const pauseItems = {
  words: "正文字数",
  thoughts: "思路字数",
  revised: "删改字数",
  elapsed: "本次用时",
  duration: "写作用时",
  time: "起止时刻",
  rest: "本次休息",
  totalRest: "累计休息",
  characters: "出场人物",
  dialogue: "对白",
  sentences: "句子",
  paragraphs: "段落",
  goal: "今日目标",
  scenery: "山水",
} as const;
export type WritingItem = keyof typeof writingItems;
export type PauseItem = keyof typeof pauseItems;
export type Pace = "short" | "natural" | "long";
export const paceLabels = { short: "5 秒", natural: "随行文", long: "30 秒" };
export type RhythmOptions = {
  autoFocus: boolean;
  pauseStats: boolean;
  pauseDelay: Pace;
  writingKeep: WritingItem[];
  pauseShow: PauseItem[];
};
export const defaultRhythm: RhythmOptions = {
  autoFocus: true,
  pauseStats: true,
  pauseDelay: "natural",
  writingKeep: [],
  pauseShow: [
    "words",
    "thoughts",
    "revised",
    "elapsed",
    "duration",
    "time",
    "rest",
    "characters",
    "dialogue",
    "sentences",
    "paragraphs",
    "goal",
    "scenery",
  ],
};

// Only expose the rhythm preferences to the assistant. Never include unrelated
// settings (especially recording, review, AI access or desktop permissions).
export function rhythmOptions(p: RhythmOptions): RhythmOptions {
  const list = <T extends string>(
    value: T[],
    labels: Record<T, string>,
    defaults: T[],
  ) =>
    Array.isArray(value)
      ? (Object.keys(labels) as T[]).filter((k) => value.includes(k))
      : defaults;
  return {
    autoFocus: p.autoFocus !== false,
    pauseStats: p.pauseStats !== false,
    pauseDelay:
      p.pauseDelay === "short" || p.pauseDelay === "long"
        ? p.pauseDelay
        : "natural",
    writingKeep: list(p.writingKeep, writingItems, defaultRhythm.writingKeep),
    pauseShow: list(p.pauseShow, pauseItems, defaultRhythm.pauseShow),
  };
}

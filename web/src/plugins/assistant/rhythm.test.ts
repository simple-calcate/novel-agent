import { expect, it } from "vitest";
import {
  defaultRhythm as base,
  type RhythmOptions,
} from "../../editor/rhythmOptions";
import { displayAction, displayReply } from "./rhythm";

function ask(q: string, p: RhythmOptions = base, scope?: "pause" | "writing") {
  const action = displayAction(q, p, scope);
  expect(action?.kind, q).toBe("update");
  return displayReply(action!, p);
}
it("understands the two phases in one request, and a local follow-up", () => {
  const a = ask("写的时候只留字数和计时，休息的时候只看人物和休息时间。");
  expect(a.apply?.writingKeep).toEqual(["words", "elapsed"]);
  expect(a.apply?.pauseShow).toEqual(["rest", "characters"]);
  const b = ask("再加上对白", a.apply, a.scope);
  expect(b.apply?.pauseShow).toEqual(["rest", "characters", "dialogue"]);
  const c = ask("去掉人物", b.apply, b.scope);
  expect(c.apply?.pauseShow).toEqual(["rest", "dialogue"]);
  const restored = displayReply(
    displayAction("撤销刚才的显示设置", c.apply!)!,
    c.apply!,
    c.change,
  );
  expect(restored.apply).toEqual(b.apply);
  expect(displayReply({ kind: "undo" }, base, c.change).apply).toBeUndefined();
});
it("keeps opt-in controls and their off switches separate", () => {
  const a = ask("写的时候别藏工具栏");
  expect(a.apply?.writingKeep).toEqual(["toolbar"]);
  const b = ask("动笔时增加助手和状态栏", a.apply);
  expect(b.apply?.writingKeep).toEqual(["toolbar", "status", "companion"]);
  expect(ask("写作时隐藏工具栏", b.apply).apply?.writingKeep).toEqual([
    "status",
    "companion",
  ]);
  expect(ask("关闭自动专注").apply?.autoFocus).toBe(false);
  expect(ask("关掉停笔小结").apply?.pauseStats).toBe(false);
  expect(ask("关闭停笔小结，写作时只留计时").apply).toMatchObject({
    pauseStats: false,
    writingKeep: ["elapsed"],
  });
  expect(ask("停笔等30秒再显示").apply?.pauseDelay).toBe("long");
  expect(ask("停笔时取消山水和本次用时").apply?.pauseShow).not.toContain(
    "scenery",
  );
  expect(ask("休息时只看时间和人物").apply?.pauseShow).toEqual([
    "elapsed",
    "duration",
    "time",
    "rest",
    "characters",
  ]);
});
it("ignores creative requests, model and tracking directions, and avoids partial application", () => {
  for (const q of [
    "记住，下一章让沈霜出场",
    "关闭停笔自动检查",
    "我停笔了",
    "设计一只休息时的橘猫",
    "帮我写一段人物对白",
    "“写作时关闭助手。”她说。",
    "写作时隐藏工具栏会更好吗？",
    "如果我写作时只看字数呢",
    "停止所有任务",
    "帮我写一个休息场景",
    "取消自动检查",
  ])
    expect(displayAction(q, base), q).toBeUndefined();
  expect(
    displayAction("动笔时只显示工具栏，停笔时再加上天气预报", base)?.kind,
  ).toBe("unknown");
  expect(displayAction("停笔时能显示什么？", base)?.kind).toBe("help");
  const cmd = displayAction("停笔时增加累计休息", base)!;
  const result = displayReply(
    cmd,
    { ...base, assistantHidden: true } as RhythmOptions,
    undefined,
    false,
  );
  expect(result.apply).not.toHaveProperty("assistantHidden");
  expect(result.note).toContain("成长记录已暂停");
});

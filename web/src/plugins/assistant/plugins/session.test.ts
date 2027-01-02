import { describe, expect, it } from "vitest";
import { pluginIntent, pluginPermission } from "./session";

describe("聊天里明确交付的插件任务", () => {
  it.each([
    "帮我写一个统计“仿佛”的插件，不要改稿",
    "请给自己写一个插件，圈出反复出现的动作",
    "小鹭，帮我改进插件 echo，标出所在行",
    "做个插件检查对白长度",
    "帮我写个插件，先测试再启用",
    "帮我更新插件 rain，先查看当前源码和测试。新的要求是统计重复词",
  ])("只从作者的直接请求开始 %s", (text) => {
    expect(pluginIntent(text)).toBe(true);
    expect(pluginPermission(text)).toBe("install");
  });
  it.each([
    "帮我写一个插件，只测试",
    "请写个插件，但先不要启用",
    "改进插件 rain，等我确认后再发布",
    "写个插件，本次别自动安装",
  ])("遵守只测试的要求 %s", (text) => {
    expect(pluginIntent(text)).toBe(true);
    expect(pluginPermission(text)).toBe("test");
  });
  it.each([
    "帮我写一个关于开发插件的小说",
    "写一段人物对白，讨论插件",
    "给我写个插件的说明",
    "你会写插件吗？",
    "怎么给自己写插件",
    "请不要写插件",
    "写个插件，只讨论方案",
    "> 帮我写一个插件",
    "「帮我写一个插件」",
    "更新我的小说大纲，主人公完成了一个插件",
  ])("提问、引文和创作内容不授权 %s", (text) =>
    expect(pluginIntent(text)).toBe(false),
  );
});

import { expect, it } from "vitest";
import type { Message } from "../connection";
import {
  fitHistory,
  handoff,
  historyQuestion,
  withQuote,
  messageBytes,
} from "./history";

it("引用旧文字时保留未发内容，不重复粘贴，也不悄悄截字", () => {
  const text = withQuote("接着写吗？", "顾青\n渡口", "原问")!;
  expect(text).toBe("此前的原问\n> 顾青\n> 渡口\n\n接着写吗？");
  expect(withQuote(text, "顾青\n渡口", "原问")).toBe(text);
  expect(withQuote("保留这句", "🌙".repeat(4000), "答复")).toBeUndefined();
});

it("先保留全部补充，交由模型预算决定是否压缩，交接摘要保留首尾", () => {
  const change = "改成" + "𠮷".repeat(3999);
  const initial = "约定" + "船".repeat(7998);
  const request = historyQuestion(
    initial,
    ["后续场景。".repeat(400), change],
    initial,
  );
  expect(request.startsWith("约定")).toBeTruthy();
  expect(request.endsWith(change)).toBeTruthy();
  expect(request).not.toContain("中段已省略");
  expect(Array.from(request).length).toBeGreaterThan(9000);
  expect(handoff(request, 9000)).toContain("中段已省略");
  expect(historyQuestion("讨论人物", ["名字不变"], "讨论人物")).toBe(
    "讨论人物\n名字不变",
  );
  expect(historyQuestion("分头", [], "大纲")).toBe("分头\n大纲");
  const exact = "🌧".repeat(6000);
  expect(handoff(exact, 6000)).toBe(exact);
  expect(handoff(exact + "末", 6000)).toMatch(/🌧末$/u);
});

const earlier: Message[] = [
  { role: "system", content: "本轮范围" },
  { role: "user", content: "一" },
  { role: "assistant", content: "甲" },
  { role: "user", content: "二" },
  { role: "assistant", content: "乙" },
  { role: "user", content: "当前问题和选段" },
];
it("只按实际 UTF-8 字节数删整对历史，无需裁剪时保留原数组", () => {
  const text = (content: string): Message[] => [
    ...earlier,
    { role: "user", content },
  ];
  const ascii = text("a".repeat(210000));
  expect(fitHistory(ascii, 4)).toBe(ascii);
  const capacity =
    messageBytes - new TextEncoder().encode(JSON.stringify(text(""))).length;
  const exact = text(
    "潮".repeat(Math.floor(capacity / 3)) + "a".repeat(capacity % 3),
  );
  expect(fitHistory(exact, 4)).toBe(exact);
  const over = text(exact.at(-1)!.content + "𠮷");
  expect(fitHistory(over, 4)).toEqual([over[0], ...over.slice(3)]);
  expect(over.length).toBe(7);
  const huge = text("船".repeat(220000));
  expect(fitHistory(huge, 4)).toEqual([huge[0], ...huge.slice(5)]);
});
it("跨过 512 条消息也只删旧问答，当前指令和工具结果不能动", () => {
  const calls: Message[] = Array.from({ length: 254 }, (_, k): Message[] => [
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "c" + k,
          type: "function",
          function: { name: "find_materials", arguments: "{}" },
        },
      ],
    },
    { role: "tool", content: "[]", tool_call_id: "c" + k },
  ]).flat();
  const all = [...earlier, ...calls];
  expect(fitHistory(all, 4)).toEqual([earlier[0], ...all.slice(3)]);
  const onlyCurrent = [earlier[0], earlier[5], ...calls, ...calls];
  expect(fitHistory(onlyCurrent, 0)).toBe(onlyCurrent);
  expect(fitHistory(onlyCurrent, 4)).toBe(onlyCurrent);
});

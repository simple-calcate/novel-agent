import { EditorState } from "@codemirror/state";
import { expect, it } from "vitest";
import { protectThoughts } from "./boundaries";
import { prose } from "./notation";
it("删除分隔标点、段落边界或跨思路剪切都不会把未选中的思路变成正文", () => {
  for (const [doc, from, to, insert] of [
    ["原句。// 隐藏", 2, 3, ""],
    ["原句\n// 隐藏", 2, 3, ""],
    ["原句\n// 先隐藏", 2, 7, ""],
    ["原句 // 隐藏", 2, 3, "改过"],
  ] as const) {
    const start = EditorState.create({ doc, extensions: [protectThoughts] });
    const next = start
      .update({
        changes: { from, to, insert },
        userEvent: insert ? "input.type" : "delete.cut",
      })
      .newDoc.toString();
    expect(prose(next)).toBe("原句" + insert);
    expect(next).toContain("隐藏");
    expect(next).not.toContain("////");
  }
});
it("用户主动切换段落类型时可以恢复正文", () => {
  const s = EditorState.create({
    doc: "// 变成正文",
    extensions: [protectThoughts],
  });
  const tx = s.update({
    changes: { from: 0, to: 3 },
    userEvent: "input.comment",
  });
  expect(prose(tx.newDoc.toString())).toBe("变成正文");
});

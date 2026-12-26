import { Text } from "@codemirror/state";
import { expect, it } from "vitest";
import { selectedSource, placeFragment } from "./clipboard";
import { prose, visibleSource } from "./notation";
it("复制部分思路只取选区，粘贴时分开两侧的正文", () => {
  const doc = Text.of(["正文。 // 私人设定", "// 开船", "到站"]);
  const source = selectedSource(doc, doc.line(1).to - 2, doc.line(2).to);
  expect(visibleSource(source)).toBe("设定\n开船");
  const inserted = placeFragment(source, "船到", "渡口");
  expect(prose("船到" + inserted + "渡口")).toBe("船到\n渡口");
  expect(visibleSource(inserted)).not.toContain("//");
});
it("在思路里粘贴混合段落不会混入正文", () => {
  const raw = "正文\n// 提纲\n下一段";
  const inserted = placeFragment(raw, "// 保留", "后续");
  expect(prose("// 保留" + inserted + "后续")).toBe("");
  expect(visibleSource(inserted)).toBe(visibleSource(raw));
});

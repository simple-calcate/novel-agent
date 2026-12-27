import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { Methods, Summary } from "../web/src/host/protocol";
import { resumeWriting } from "./preferences";
test.beforeEach(resumeWriting);
const btn = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true }).first();
const editor = (p: Page) => p.getByRole("textbox", { name: "章节正文" });
const save = async (p: Page) => {
  await p.keyboard.press("Control+s");
  await expect(p.locator(".save-indicator")).toHaveText("已保存到本机");
};
const list = async (p: Page): Promise<Summary[]> => {
  const r = await p.request.post("/api/v1/book.list", {
    headers: { "x-yanzhou": "1" },
    data: {},
  });
  return (await r.json()).result;
};
const named = async (page: Page, title: string) => {
  await page.locator(".book-crumb").click();
  await page.getByLabel("作品名称").fill(title);
  await page.keyboard.press("Enter");
  await expect(editor(page)).toBeFocused();
};
const blank = async (p: Page) => {
  await p.goto("/");
  await expect(editor(p)).toBeFocused();
  await p.keyboard.press("Control+Shift+n");
  await expect(p.locator(".fresh")).toBeVisible();
  await expect(editor(p)).toBeFocused();
};
test("第一句话就是第一步，空白页没有残留；重开后光标就在原句中", async ({
  page,
}) => {
  const before = await list(page);
  await page.goto("/");
  await expect(editor(page)).toBeFocused();
  if (before.some((b) => !b.trashed && b.origin !== "sample"))
    await page.keyboard.press("Control+Shift+n");
  await expect(page.locator(".fresh")).toBeVisible();
  await page.keyboard.press("Control+s");
  await btn(page, "返回书房").click();
  await expect(btn(page, "本地就绪")).toBeVisible();
  expect((await list(page)).length).toBe(before.length);
  await page.keyboard.press("Control+Shift+n");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("舟过🚣江。");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await save(page);
  const added = (await list(page)).filter(
    (b) => !before.some((old) => old.id === b.id),
  );
  expect(added).toHaveLength(1);
  expect(added[0].words).toBe(5);
  expect(added[0].recording).toBe(true);
  await named(page, "深夜的第一句");
  await save(page);
  await page.reload();
  await expect(editor(page)).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.insertText("长");
  await expect(editor(page)).toHaveText("舟过🚣长江。");
  await save(page);
});
test("首笔回执丢失，再次保存既不多建作品也不重复第一句", async ({ page }) => {
  await blank(page);
  const before = (await list(page)).length;
  let failed = false;
  await page.route("**/api/v1/manuscript.commit", async (route) => {
    const body = route
      .request()
      .postDataJSON() as Methods["manuscript.commit"][0];
    if (!failed && body.firstPage) {
      failed = true;
      expect((await route.fetch()).ok()).toBeTruthy();
      await route.abort("failed");
    } else await route.continue();
  });
  await page.keyboard.insertText("夜色温柔。");
  await btn(page, "保存失败").click();
  await btn(page, "重试保存").click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("晚安。");
  await save(page);
  expect(await list(page)).toHaveLength(before + 1);
  await page.reload();
  await expect(editor(page)).toHaveText("夜色温柔。晚安。");
});
test("直接输入注释、标记、续行和回车，交稿屏显与文件一致，关闭后继续输入", async ({
  page,
}) => {
  await blank(page);
  await named(page, "渡口");
  const type = (s: string) => page.keyboard.insertText(s);
  await type("天色将晚。");
  await page.keyboard.press("Enter");
  await type("@沈砚：不识水性。");
  await page.keyboard.press("Enter");
  await type("#渡口：先让船空着。");
  await page.keyboard.press("Enter");
  await type("&云州：入夜后禁渡。");
  await page.keyboard.press("Shift+Enter");
  await type("走在前面的");
  await type("@");
  await expect(
    page.getByRole("option").filter({ hasText: "沈砚" }),
  ).toBeVisible();
  await page.keyboard.press("Tab");
  await type("停住了。 // 这里慢一点");
  await page.keyboard.press("Shift+Enter");
  await type("“还有船吗？”");
  await expect(page.locator(".cm-note-line")).toHaveCount(3);
  await expect(page.locator(".cm-note-text")).toHaveCount(4);
  await expect(page.locator(".cm-reference").last()).toHaveText("沈砚");
  await page.locator(".cm-reference").last().hover();
  await expect(page.locator(".definition-text")).toContainText("不识水性");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await save(page);
  const body = "天色将晚。\n走在前面的沈砚停住了。\n“还有船吗？”";
  const words = Array.from(body.replaceAll("\n", "")).length;
  await expect(page.locator(".writer-status")).toContainText(
    "本章 " + words + " 字",
  );
  await page.keyboard.press("Control+Shift+p");
  await expect(page.locator(".clean-sheet .cm-line")).toHaveText(
    body.split("\n"),
  );
  await btn(page, "导出").click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    btn(page, "导出 TXT").click(),
  ]);
  expect(await readFile(await download.path(), "utf8")).toBe(
    "渡口\n\n第一章\n\n" + body,
  );
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeFocused();
  await type("她问。");
  await expect(editor(page)).toContainText("“还有船吗？”她问。");
  await page.keyboard.press("Control+z");
  await expect(editor(page)).not.toContainText("她问。");
  await expect(editor(page)).toContainText("“还有船吗？”");
  await save(page);
});
test("跨章查人物、纲要与设定，跳到出处再回到原句，仍可撤销", async ({
  page,
}) => {
  await blank(page);
  await named(page, "原地查阅");
  const type = (s: string) => page.keyboard.insertText(s);
  await type(
    "话说在前。\n// @顾白：怕火。\n// #重逢：先写耳环。\n// &红楼：只有一扇窗。",
  );
  await page.keyboard.press("Control+Enter");
  // Author can continue immediately even before the first acknowledgement.
  await type("门关了。");
  await expect(page.locator(".chapter-heading")).toHaveText("第2章");
  await page.locator(".chapter-heading button").click();
  await page.getByLabel("章节名称").fill("灯影");
  await page.keyboard.press("Enter");
  await expect(editor(page)).toBeFocused();
  await type("@");
  await expect(
    page.getByRole("option").filter({ hasText: "怕火" }),
  ).toBeVisible();
  await page.keyboard.press("Tab");
  await type("来了。");
  await page.keyboard.press("Control+j");
  await type("#");
  await expect(
    page.getByRole("option").filter({ hasText: "重逢" }),
  ).toBeVisible();
  await page.keyboard.press("Tab");
  await type(" &");
  await expect(
    page.getByRole("option").filter({ hasText: "红楼" }),
  ).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(editor(page)).toContainText("#重逢 &红楼");
  await expect(editor(page)).not.toContainText("//");
  await page.keyboard.press("Shift+Enter");
  await type("把灯熄了。");
  await page.keyboard.press("ArrowLeft");
  await btn(page, "作品素材").click();
  await page.locator(".inline-list button").filter({ hasText: "顾白" }).click();
  await expect(page.locator(".chapter-heading")).toHaveText("第一章");
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(page.locator(".chapter-heading")).toHaveText("灯影");
  await expect(editor(page)).toBeFocused();
  await type("吧");
  await expect(editor(page)).toContainText("把灯熄了吧。");
  await page.keyboard.press("Control+k");
  await expect(page.locator(".hit").first()).toContainText("第一章");
  await page.keyboard.press("Enter");
  await expect(page.locator(".chapter-heading")).toHaveText("第一章");
  await btn(page, "回到落笔处").click();
  await expect(page.locator(".chapter-heading")).toHaveText("灯影");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect(editor(page)).toContainText("把灯熄了。");
  await expect(editor(page)).toContainText("门关了。顾白来了。");
  await save(page);
  await page.reload();
  await expect(editor(page)).toBeFocused();
  await expect(
    page.locator(".cm-reference").filter({ hasText: "顾白" }),
  ).toBeVisible();
});
test("补全不抢回车，取消提示不离开专注，选中段落可直接切换注释", async ({
  page,
}) => {
  await blank(page);
  await page.keyboard.insertText("// @小舟：船夫。");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+Shift+f");
  await page.keyboard.insertText("@");
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".leave-focus")).toBeVisible();
  await page.keyboard.press("Backspace");
  await page.keyboard.insertText("@小舟");
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("远山。");
  await expect(page.locator(".cm-line").last()).toHaveText("远山。");
  await page.keyboard.press("Control+/");
  await expect(page.locator(".cm-note-line")).toHaveCount(2);
  await page.keyboard.press("Control+/");
  await expect(page.locator(".cm-note-line")).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(page.locator(".writer-top")).toBeVisible();
  await save(page);
});
test("通读时复制纯正文，双击同一句话可在原稿中直接改字", async ({ page }) => {
  await blank(page);
  await page.keyboard.insertText(
    "// 这句藏起来\n第一句。 // 尾注\n第二句很短。\n// 最后一条注释",
  );
  // Keep the host clipboard untouched in the test process.
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: (s: string) => {
          document.body.dataset.copied = s;
          return Promise.resolve();
        },
      },
    }),
  );
  await btn(page, "只看正文 (Ctrl Shift P)").click();
  await btn(page, "复制本章").click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-copied",
    "第一句。\n第二句很短。",
  );
  const row = page.locator(".clean-sheet .cm-line").nth(1);
  const point = await row.evaluate((el) => {
    const range = document.createRange();
    range.setStart(el.firstChild!, 3);
    range.setEnd(el.firstChild!, 4);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + 1, y: rect.top + rect.height / 2 };
  });
  await page.mouse.dblclick(point.x, point.y);
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("也");
  await expect(editor(page)).toContainText("第二句也很短。");
  await expect(editor(page)).toContainText("最后一条注释");
  await save(page);
});
test("偏好可关闭续写，关闭轨迹的首笔仍会自动保存，未写文字不留记录", async ({
  page,
}) => {
  await blank(page);
  await page.locator(".record-button").click();
  await btn(page, "暂停记录").click();
  await expect(page.locator(".fresh")).toBeVisible();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("不用回放的第一句");
  await named(page, "私密稿件");
  await save(page);
  const current = (await list(page)).find(
    (b) => b.details.title === "私密稿件",
  )!;
  expect(current.recording).toBeFalsy();
  const records = await page.request.post("/api/v1/history.list", {
    headers: { "x-yanzhou": "1" },
    data: { id: current.id, limit: 20 },
  });
  expect((await records.json()).result.total).toBe(0);
  await btn(page, "更多写作选项").click();
  await page.getByRole("menuitem", { name: "设置" }).click();
  await page.getByRole("switch", { name: "启动时接着写" }).click();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(btn(page, "本地就绪")).toBeVisible();
  await expect(editor(page)).toHaveCount(0);
});
test("在注释中粘贴多行或取用模板，整段都不会进入交稿正文", async ({ page }) => {
  await blank(page);
  await page.keyboard.insertText("江静。");
  await page.keyboard.press("Control+j");
  await editor(page).evaluate((el) => {
    const d = new DataTransfer();
    d.setData("text/plain", "草稿一\n草稿二\n// 草稿三");
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: d,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect(page.locator(".cm-note-line")).toHaveCount(3);
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("+场景提纲");
  await page.getByRole("option", { name: /场景提纲/ }).click();
  await expect(page.locator(".cm-note-line")).toHaveCount(8);
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.insertText("天青。");
  await save(page);
  await page.keyboard.press("Control+Shift+p");
  await expect(page.locator(".clean-sheet .cm-line")).toHaveText([
    "江静。",
    "天青。",
  ]);
});
test("按住 Ctrl 点人物名查看原句，返回时仍从点击前的光标续写", async ({
  page,
}) => {
  await blank(page);
  await page.keyboard.insertText("// @云生：桥边等人。\n云生未到。");
  await page.keyboard.press("ArrowLeft");
  await page
    .locator(".cm-reference")
    .last()
    .click({ modifiers: ["Control"] });
  await expect(btn(page, "回到落笔处")).toBeVisible();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("三日。");
  await expect(page.locator(".cm-note-line")).toContainText("桥边等人。三日。");
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("桥边");
  await expect(page.locator(".cm-line").last()).toHaveText("云生未到桥边。");
});
test("书房素材索引直达注释原句，改动保存在稿件里，不产生重复素材", async ({
  page,
}) => {
  await blank(page);
  await named(page, "旧事");
  await page.keyboard.insertText(
    "她推开门。\n// @顾白：总带着刀。\n楼下无人。",
  );
  await btn(page, "返回书房").click();
  await btn(page, "作品素材").click();
  await btn(page, "人物").click();
  const row = page.locator(".work-index button").filter({ hasText: "顾白" });
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("刀背有缺口。");
  await expect(page.locator(".cm-note-line")).toContainText(
    "总带着刀。刀背有缺口。",
  );
  await btn(page, "返回书房").click();
  await btn(page, "作品素材").click();
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("刀背有缺口");
  expect(
    (await list(page)).find((b) => b.details.title === "旧事")?.cards,
  ).toBe(0);
});

test("长章滚动时让出章名，回章首、在前文添字、通读和换界面都能接着写", async ({
  page,
}) => {
  await blank(page);
  const paragraphs = Array.from({ length: 250 }, (_, i) =>
    i % 4 ? "第" + (i + 1) + "段。风顺着河湾吹来。" : "// 随手记住这一点。",
  );
  await page.keyboard.insertText(
    paragraphs.join("\n") + "\n这是现在写的那一句。",
  );
  await page.keyboard.press("ArrowLeft");
  const last = page
    .locator(".editor-mount:not(.clean-sheet) .cm-line")
    .filter({ hasText: "这是现在写的那一句" });
  const heading = page.locator(".chapter-heading");
  await expect(last).toBeInViewport();
  await expect(heading).not.toBeInViewport();
  await page.locator(".chapter-path").click();
  await expect(heading).toBeInViewport();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("序。\n");
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(last).toBeInViewport();
  await page.keyboard.insertText("话");
  await expect(last).toHaveText("这是现在写的那一句话。");
  await page.keyboard.press("Control+Shift+p");
  await expect(
    page.locator(".clean-sheet .cm-line").filter({ hasText: "这是现在写" }),
  ).toBeInViewport();
  await expect(page.locator(".clean-sheet .cm-content")).not.toContainText(
    "//",
  );
  await page.keyboard.press("Escape");
  await expect(last).toBeInViewport();
  await btn(page, "切换界面").click();
  await expect(last).toBeInViewport();
  await page.keyboard.insertText("呀");
  await expect(last).toHaveText("这是现在写的那一句话呀。");
  await save(page);
});

test("查人物时中断，下次打开仍能回到当时那一笔，返回后书签消失", async ({
  page,
}) => {
  await blank(page);
  await page.keyboard.insertText("月色很好。\n// @季白：船在对岸。");
  await page.keyboard.press("Control+Enter");
  await page.keyboard.insertText("季白看着🚣。");
  await page.keyboard.press("ArrowLeft");
  await page
    .locator(".cm-reference")
    .filter({ hasText: "季白" })
    .click({ modifiers: ["Control"] });
  await expect(page.locator(".chapter-heading")).toHaveText("第一章");
  await save(page);
  await page.reload();
  await expect(page.locator(".chapter-heading")).toHaveText("第一章");
  await expect(btn(page, "回到落笔处")).toBeVisible();
  const origin = () =>
    page.evaluate(() =>
      Object.keys(localStorage)
        .filter((k) => k.endsWith(":~origin"))
        .map((k) => JSON.parse(localStorage[k])),
    );
  const markers = await origin();
  expect(markers).toHaveLength(1);
  expect(Object.keys(markers[0]).sort()).toEqual(["chapter", "head"]);
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(page.locator(".chapter-heading")).toHaveText("第2章");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("远去");
  await expect(editor(page)).toHaveText("季白看着🚣远去。");
  expect(await origin()).toHaveLength(0);
  await save(page);
  await page.reload();
  await expect(editor(page)).toBeFocused();
  await expect(btn(page, "回到落笔处")).toHaveCount(0);
});

test("新稿的轨迹偏好适用于空白页和命名新建，已写的稿件仍沿用各自选择", async ({
  page,
}) => {
  await blank(page);
  const toggle = async () => {
    await btn(page, "更多写作选项").click();
    await page.getByRole("menuitem", { name: "设置" }).click();
    await page.getByRole("switch", { name: "新稿默认记录创作轨迹" }).click();
    await page.keyboard.press("Escape");
    await expect(editor(page)).toBeFocused();
  };
  await toggle();
  await expect(page.locator(".record-button")).toHaveText("记录已关闭");
  await page.keyboard.insertText("雨天。\n// 船在岸边");
  await save(page);
  await page.reload();
  await expect(page.locator(".record-button")).toHaveText("记录已关闭");
  await page.keyboard.press("Control+Shift+n");
  await expect(page.locator(".fresh")).toBeVisible();
  await expect(page.locator(".record-button")).toHaveText("记录已关闭");
  await btn(page, "返回书房").click();
  await page.keyboard.press("Control+Alt+n");
  await expect(
    page.getByRole("switch", { name: "保留创作轨迹" }),
  ).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await btn(page, "写正文").click();
  await expect(editor(page)).toContainText("船在岸边");
  await toggle();
  await expect(page.locator(".record-button")).toHaveText("记录已关闭");
  await page.keyboard.press("Control+Shift+n");
  await expect(page.locator(".record-button")).toHaveText("轨迹记录中");
});

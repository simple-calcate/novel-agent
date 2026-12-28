import { test, expect, type Page } from "@playwright/test";
import { resumeWriting } from "./preferences";
test.beforeEach(resumeWriting);
const editor = (page: Page) => page.getByRole("textbox", { name: "章节正文" });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).first();
const summary = (page: Page) => page.locator(".pause-line[data-show]");
async function ready(
  page: Page,
  body = "旧字。\n// @沈霜：掌灯的人\n沈霜望着江面。",
) {
  const res = await page.request.post("/api/v1/book.create", {
    headers: { "x-yanzhou": "1" },
    data: {
      details: {
        title: "停泊" + Date.now(),
        genre: "悬疑",
        synopsis: "",
        goal: 0,
        cover: "ink",
      },
      chapters: [{ title: "回潮", body }],
      origin: "original",
      recording: true,
    },
  });
  expect(res.ok(), await res.text()).toBeTruthy();
  await page.clock.install({ time: new Date() });
  await page.goto("/");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Shift+Enter");
  await expect(page.locator(".save-indicator")).toHaveText("已保存到本机");
}
async function ask(page: Page, s: string) {
  const text = page.locator(".ask textarea");
  await text.fill(s);
  await expect(page.locator(".ask")).toContainText("显示偏好");
  await text.press("Enter");
  await expect(text).toHaveValue("");
}
test("动笔让出视线，轻歇时在正文下展示本次数据，继续写时保留位置", async ({
  page,
}) => {
  await ready(page);
  // Exclude the wall time spent waiting for layout and assertions. Our two
  // simulated rests add up to 34.82s, close to the next displayed second.
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  const surface = page.locator(".cm-scroller").first();
  const box = await surface.boundingBox();
  await page.keyboard.insertText("沈");
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-quiet",
    "writing",
  );
  await page.keyboard.insertText("霜走到桥头。");
  await expect(page.locator("html")).toHaveAttribute("data-quiet", "writing");
  await expect(page.locator(".writer-top")).toHaveCSS("opacity", "0");
  await expect(page.locator(".writer-status")).toHaveCSS("opacity", "0");
  expect(await surface.boundingBox()).toEqual(box);
  await page.clock.fastForward(4000);
  await page.keyboard.insertText("沈霜问：“还等吗？”沈霜又问：“还走吗？”");
  const last = page.locator(".cm-line").last();
  const before = await last.boundingBox();
  await page.clock.fastForward(6200);
  await expect(summary(page)).toHaveCount(0);
  await page.clock.fastForward(2020);
  await expect(summary(page)).toHaveAttribute("data-place", "landscape");
  await expect(summary(page)).toContainText("写到最多的人物是沈霜，共 3 次");
  await expect(summary(page)).toContainText("已歇 00:08");
  const bounds = await summary(page).boundingBox();
  expect(bounds!.y).toBeGreaterThan(before!.y + before!.height);
  expect(await last.boundingBox()).toEqual(before);
  await expect(editor(page)).toBeFocused();
  await page.clock.fastForward(11000);
  await expect(summary(page)).toContainText("已歇 00:19");
  await page.keyboard.insertText("又");
  await expect(summary(page)).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("data-quiet", "writing");
  await page.clock.fastForward(9000);
  await expect(summary(page)).toHaveCount(0);
  await page.clock.fastForward(6600);
  await summary(page).locator("button").click();
  const review = page.locator(".writing-review");
  await expect(review).toContainText("已停笔 2 次");
  await expect(review).toContainText("有 2 处引语");
  await expect(
    review.locator("dl div").filter({ hasText: "累计休息" }).locator("dd"),
  ).toHaveText("00:34");
  await page.clock.resume();
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeFocused();
  await expect(editor(page)).toContainText("？”又");
});
test("短暂调出工具和查看成长不算停笔，超过句末等待时间才开始计休息", async ({
  page,
}) => {
  await ready(page);
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  await page.keyboard.insertText("落日。");
  await page.keyboard.press("Escape");
  await page.clock.fastForward(3000);
  await page.locator(".today-written").click();
  const review = page.locator(".writing-review");
  const rest = review
    .locator("dl div")
    .filter({ hasText: "累计休息" })
    .locator("dd");
  await expect(review).toContainText("已停笔 0 次");
  await expect(rest).toHaveText("00:00");
  await page.clock.fastForward(5000);
  await expect(review).toContainText("已停笔 1 次");
  await expect(rest).toHaveText("00:08");
  await page.clock.resume();
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeFocused();
});
test("主对话离线调节两阶段，撤销后设置仍生效，不改文稿", async ({ page }) => {
  await ready(page);
  const before = await editor(page).innerText();
  await page.keyboard.press("Alt+a");
  await ask(page, "写的时候只留字数和工具栏，休息时只看休息时间和人物");
  await expect(page.locator(".tailor-note").last()).toContainText("本次字数");
  await ask(page, "再加上对白");
  await expect(page.locator(".tailor-note").last()).toContainText("对白");
  await button(page, "撤销设置").click();
  await expect(page.locator(".tailor-note").last()).toContainText("已撤销");
  await expect(page.locator(".tailor-note").last()).not.toContainText("对白");
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeFocused();
  expect(await editor(page).innerText()).toBe(before);
  await page.reload();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("沈霜回头。沈霜抬头。沈霜问：“谁？”");
  await expect(page.locator(".live-writing")).toContainText("字");
  await expect(page.locator(".writer-top")).toHaveCSS("opacity", "1");
  await expect(page.locator(".writer-status")).toHaveCSS("opacity", "0");
  await page.clock.fastForward(8200);
  await expect(summary(page)).toContainText("沈霜");
  await expect(summary(page)).toContainText("已歇");
  await expect(summary(page)).not.toContainText("正文");
  await expect(summary(page).locator("svg")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(summary(page)).toHaveCount(0);
  await expect(page.locator(".writer-status")).toHaveCSS("opacity", "1");
});
test("长章窄屏不盖住字，回到工具、手动专注和切换前端都不抢输入", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 668 });
  await ready(page, "一盏灯，隔着两岸雾。\n".repeat(60));
  await page.keyboard.insertText("月亮从水里升起来了。");
  await expect(page.locator("html")).toHaveAttribute("data-quiet", "writing");
  await page.clock.fastForward(8100);
  await expect(summary(page)).toHaveAttribute("data-place", "head");
  const copy = await summary(page).boundingBox();
  const scroller = await page.locator(".cm-scroller").first().boundingBox();
  expect(copy!.y + copy!.height).toBeLessThanOrEqual(scroller!.y + 1);
  await page.mouse.move(22, 12);
  await expect(summary(page)).toHaveCount(0);
  await page.keyboard.press("Control+Shift+f");
  await page.keyboard.insertText("来了一只白鹭。");
  await page.clock.fastForward(10200);
  await expect(summary(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1200, height: 780 });
  await button(page, "切换界面").click();
  await expect(page.locator(".folio-paper")).toBeVisible();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("又来了一只。");
  await expect(page.locator(".folio-bar")).toHaveCSS("opacity", "0");
  await page.clock.fastForward(8100);
  await expect(summary(page)).toBeVisible();
  await expect(editor(page)).toBeFocused();
});
test("中文候选期间不出小结，思路不混入正文，关闭小结后恢复常规界面", async ({
  page,
}) => {
  await ready(page);
  await page.keyboard.insertText("河上有雾。");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("沈霜沈霜沈霜。");
  await editor(page).dispatchEvent("compositionstart");
  await page.clock.fastForward(18000);
  await expect(summary(page)).toHaveCount(0);
  await editor(page).dispatchEvent("compositionend");
  await page.clock.fastForward(8500);
  await expect(summary(page)).toContainText("正文 5 字");
  await expect(summary(page)).toContainText("思路 7 字");
  await expect(summary(page)).not.toContainText("沈霜");
  await page.keyboard.press("Escape");
  await button(page, "更多写作选项").click();
  await page.getByRole("menuitem", { name: "设置", exact: true }).click();
  await page.getByRole("switch", { name: "停笔小结" }).click();
  await button(page, "5 秒").click();
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("稍后写进大纲。");
  await expect(page.locator("html")).toHaveAttribute("data-quiet", "writing");
  await page.clock.fastForward(5500);
  await expect(summary(page)).toHaveCount(0);
  await expect(page.locator(".writer-top")).toHaveCSS("opacity", "1");
});

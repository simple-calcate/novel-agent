import { expect, test, type Page, type CDPSession } from "@playwright/test";
import type { Methods } from "../web/src/host/protocol";

test.use({
  viewport: { width: 393, height: 568 },
  hasTouch: true,
  isMobile: true,
  userAgent:
    "Mozilla/5.0 (Linux; Android 16; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/133.0.0.0 Mobile Safari/537.36",
});
const paper = (page: Page) => page.getByRole("textbox", { name: "章节正文" });
async function open(page: Page) {
  const req = await page.request.post("/api/v1/book.create", {
    headers: { "x-yanzhou": "1" },
    data: {
      origin: "original",
      recording: true,
      details: {
        title: "临江" + Date.now(),
        genre: "悬疑",
        goal: 0,
        cover: "ink",
        synopsis: "",
      },
      chapters: [{ title: "归舟", body: "" }],
    },
  });
  expect(req.ok(), await req.text()).toBeTruthy();
  await page.goto("/");
  await page.locator(".lake-write").tap();
  await paper(page).tap();
  await expect(paper(page)).toBeFocused();
  return page.context().newCDPSession(page);
}
async function selectWord(cdp: CDPSession, text: string) {
  for (const pinyin of ["pin", "pinyin"])
    await cdp.send("Input.imeSetComposition", {
      text: pinyin,
      selectionStart: pinyin.length,
      selectionEnd: pinyin.length,
    });
  await cdp.send("Input.insertText", { text });
}
test("安卓输入法的拼音候选不能进入字数、轨迹或停笔小结", async ({ page }) => {
  const cdp = await open(page);
  const steps: Methods["manuscript.commit"][0]["steps"] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/manuscript.commit"))
      steps.push(...r.postDataJSON().steps);
  });
  await selectWord(cdp, "沈砚抬起灯。");
  await selectWord(cdp, "江上只有一叶扁舟。");
  await expect(paper(page)).toHaveText("沈砚抬起灯。江上只有一叶扁舟。");
  await expect(page.locator(".writer-status")).toContainText("本章 15 字");
  await expect.poll(() => steps.length).toBeGreaterThan(0);
  await expect(page.locator(".save-indicator")).toHaveText("已保存到本机");
  const edits = steps.flatMap(({ op }) => (op.type === "edit" ? [op] : []));
  expect(edits.map((e) => e.changes)).toEqual([
    [{ from: 0, removed: "", inserted: "沈砚抬起灯。" }],
    [{ from: 6, removed: "", inserted: "江上只有一叶扁舟。" }],
  ]);
  await expect(page.locator(".pause-line[data-show]")).toContainText(
    "正文 15 字",
    { timeout: 11000 },
  );
});
test("软键盘上用回车连续写思路，轻点续正文不改上一段", async ({ page }) => {
  const cdp = await open(page);
  const next = page.getByRole("button", { name: "续正文", exact: true });
  await selectWord(cdp, "船开了。");
  await expect(page.locator("html")).toHaveAttribute("data-quiet", "writing");
  await expect(next).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator(".cm-note-line")).toHaveCount(1);
  await selectWord(cdp, "先交代灯的来历。");
  await page.keyboard.press("Enter");
  await expect(page.locator(".cm-note-line")).toHaveCount(2);
  await selectWord(cdp, "她在等谁？");
  await expect(page.locator(".cm-note-line")).toHaveCount(2);
  await next.tap();
  await expect(page.locator("html")).toHaveAttribute("data-quiet", "writing");
  await expect(paper(page)).toBeFocused();
  await selectWord(cdp, "又一盏灯亮起来。");
  await expect(page.locator(".cm-line")).toHaveText([
    "船开了。",
    "先交代灯的来历。",
    "她在等谁？",
    "又一盏灯亮起来。",
  ]);
  await expect(page.locator(".writing-kind")).toHaveText("正文");
  await expect(page.locator(".writer-status")).toContainText("本章 12 字");
  await page.keyboard.press("Enter");
  await expect(page.locator(".cm-note-line")).toHaveCount(3);
  await next.tap();
  await expect(page.locator("html")).toHaveAttribute("data-quiet", "writing");
  await selectWord(cdp, "有风。");
  await expect(page.locator(".cm-line")).toHaveCount(5);
  await expect(page.locator(".cm-note-line")).toHaveCount(2);
  await expect(page.locator(".writer-status")).toContainText("本章 15 字");
  await page.setViewportSize({ width: 320, height: 440 });
  const width = await page
    .locator(".writer-status")
    .evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(width).toBe(0);
  await page.locator(".pause-line[data-show] button").tap({ timeout: 11000 });
  await expect(page.locator(".writing-review")).toContainText("已停笔 1 次");
});
test("横屏软键盘弹出后仍能看见当前行，再转回竖屏保持正文和选区", async ({
  page,
}) => {
  // Native WebViews only allow runtime styles with the document nonce.
  // Without the CodeMirror base sheet its scroller expands under the footer.
  await page.route("**/", async (route) => {
    const response = await route.fetch();
    const html = (await response.text()).replace(
      "<style>",
      '<style nonce="eWFuemhvdQ==">',
    );
    await route.fulfill({
      response,
      body: html,
      headers: {
        ...response.headers(),
        "content-security-policy":
          "default-src 'self'; style-src 'self' 'nonce-eWFuemhvdQ=='; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'",
      },
    });
  });
  const cdp = await open(page);
  await expect(page.locator(".cm-scroller")).toHaveCSS("display", "flex");
  const line = "沈砚从船尾望去，岸边的灯还亮着。".repeat(12);
  await selectWord(cdp, line);
  await expect(paper(page)).toHaveText(line);
  const inView = () =>
    paper(page).evaluate((el) => {
      const selection = getSelection();
      const port = el.closest(".cm-scroller")!.getBoundingClientRect();
      const top = document
        .querySelector(".writer-top")!
        .getBoundingClientRect().bottom;
      const bottom = document
        .querySelector(".writer-status")!
        .getBoundingClientRect().top;
      if (
        !selection?.rangeCount ||
        port.bottom > bottom + 1 ||
        port.top < top - 1
      )
        return false;
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      return (
        rect.height > 0 &&
        rect.top >= Math.max(top, port.top) - 1 &&
        rect.bottom <= Math.min(bottom, port.bottom) + 1
      );
    });
  await page.setViewportSize({ width: 814, height: 144 });
  await expect.poll(inView).toBe(true);
  await selectWord(cdp, "天亮了。");
  await expect.poll(inView).toBe(true);
  await page.setViewportSize({ width: 393, height: 675 });
  await expect.poll(inView).toBe(true);
  await expect(paper(page)).toHaveText(line + "天亮了。");
  await expect(paper(page)).toBeFocused();
});

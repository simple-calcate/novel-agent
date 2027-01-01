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

test("触屏收起小鹭再打开，有本章提醒也显示聊天，键盘升降不遮掉末条", async ({
  page,
}) => {
  await open(page);
  const pet = page.getByRole("button", { name: "小鹭写作助手", exact: true });
  await pet.tap();
  const ask = page.locator(".ask textarea");
  await expect(ask).toBeFocused();
  const send = page.getByRole("button", { name: "发送问题" });
  for (const text of [
    "记住，本章回收铜钱的伏笔",
    "写的时候只留字数和计时，休息时只看人物和时间",
    "再加上对白",
  ]) {
    await ask.fill(text);
    await send.tap();
    await expect(ask).toHaveValue("");
  }
  const log = page.locator('.conversation[role="log"]');
  await expect(log.locator(".author-question")).toHaveCount(3);
  await page.getByRole("button", { name: "收起小鹭" }).tap();
  const badge = page.locator(".pet-notice");
  await expect(badge).toHaveText("本章有 1 项约定");
  await expect.soft(badge).toBeInViewport({ ratio: 0.99, timeout: 1200 });
  await pet.tap();
  await expect(log).toBeVisible({ timeout: 1600 });
  await expect(ask).not.toBeFocused({ timeout: 1200 });
  await expect(log.locator(".author-question").first()).toHaveText(
    "记住，本章回收铜钱的伏笔",
  );
  await ask.tap();
  await expect(ask).toBeFocused();
  await page.setViewportSize({ width: 390, height: 420 });
  await expect(log.locator(".tailor-note").last()).toBeInViewport();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".follow-status").tap();
  await expect(
    page.getByRole("region", { name: "本书创作跟进" }),
  ).toContainText("铜钱");
  await expect(ask).not.toBeFocused();
  await page.getByRole("button", { name: "回到对话" }).tap();
  await ask.fill("没写完的追问");
  await page.getByRole("button", { name: "收起小鹭" }).tap();
  await pet.tap();
  await expect(ask).toHaveValue("没写完的追问");
  await expect(ask).toBeFocused();
});

test("带着多行引用继续输入，键盘升起和旋转后最后一行完整可见，回看原文不抢滚动", async ({
  page,
}) => {
  await page.setViewportSize({ width: 411, height: 842 });
  await open(page);
  await page.getByRole("button", { name: "小鹭写作助手", exact: true }).tap();
  const input = page.locator(".ask textarea");
  const quote =
    "此前的答复\n> " + "江上有灯，船上却没有人。".repeat(18) + "\n\n";
  const question = quote + "全新话题，沈霜的妹妹名叫沈禾。";
  await input.fill(question);
  await input.press("End");
  const bottomGap = () =>
    input.evaluate(
      (el: HTMLTextAreaElement) =>
        el.scrollHeight - el.clientHeight - el.scrollTop,
    );
  await expect.poll(bottomGap).toBeLessThan(2);
  for (const size of [
    { width: 411, height: 608 },
    { width: 395, height: 405 },
    { width: 808, height: 192 },
    { width: 411, height: 608 },
  ]) {
    await page.setViewportSize(size);
    await expect.poll(bottomGap, { timeout: 1200 }).toBeLessThan(2);
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(question);
  }
  await input.evaluate(
    (el) =>
      new Promise<void>((done) => {
        el.addEventListener("scroll", () => done(), { once: true });
        el.scrollTop = 0;
      }),
  );
  await page.setViewportSize({ width: 411, height: 420 });
  await page.evaluate(
    () =>
      new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      ),
  );
  expect(await input.evaluate((el) => el.scrollTop)).toBeLessThan(2);
  await input.evaluate((el: HTMLTextAreaElement) =>
    el.setSelectionRange(8, 30),
  );
  await page.setViewportSize({ width: 411, height: 650 });
  expect(
    await input.evaluate((el: HTMLTextAreaElement) =>
      el.value.slice(el.selectionStart, el.selectionEnd),
    ),
  ).toBe(question.slice(8, 30));
});

test("横屏键盘展开时，能读上文、接着输入、发送和收起，转回竖屏仍是原对话", async ({
  page,
}) => {
  await open(page);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const input = page.locator(".ask textarea");
  const send = button("发送问题");
  const fold = button("收起小鹭");
  const pet = button("小鹭写作助手");
  await pet.tap();
  await input.fill("记住，这章请让守灯人出场");
  await send.tap();
  await expect(page.locator(".conversation .tailor-note")).toContainText(
    "记下",
  );
  for (const connected of [false, true]) {
    if (connected) {
      await button("连接写作模型").tap();
      await page.getByLabel("接口地址").fill("http://127.0.0.1:11434/v1");
      await page.getByLabel("模型名称").fill("仅检查布局");
      await button("保存并打开对话").tap();
    }
    const request = "这样写会不会让守灯人显得太着急？";
    await input.tap();
    await input.fill(request);
    for (const [width, height] of [
      [818, 126],
      [625, 157],
      [812, 238],
      [396, 362],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(input).toBeFocused();
      await expect(input).toBeInViewport({ ratio: 0.96, timeout: 1200 });
      await expect(send).toBeInViewport({ ratio: 0.96 });
      await expect(fold).toBeInViewport({ ratio: 0.96 });
      await expect(page.locator(".conversation")).toBeInViewport({
        ratio: 0.96,
      });
      if (!connected)
        await expect(page.locator(".tailor-note").last()).toBeInViewport();
      await expect(input).toHaveValue(request);
      if (connected)
        await expect(page.locator(".ai-access summary")).toBeInViewport();
    }
    await page.setViewportSize({ width: 818, height: 126 });
    await fold.tap();
    await page.setViewportSize({ width: 818, height: 378 });
    await pet.tap();
    await expect(input).toHaveValue(request);
    await page.setViewportSize({ width: 818, height: 126 });
    const adjustment = "写的时候只留字数和计时，休息时只看人物和时间";
    await input.fill(adjustment);
    await send.tap();
    await expect(input).toHaveValue("");
    await page.setViewportSize({ width: 393, height: 844 });
    await expect(page.locator(".author-question").last()).toHaveText(
      adjustment,
    );
    await expect(page.locator(".tailor-note").last()).toBeInViewport();
  }
});

const pcHint = /快捷键|Ctrl|Shift|\bEsc\b|\bAlt\b|\bEnter\b|鼠标|↑↓|⌘/i;
test("手机设置用触控替代键位，底栏可换位，重启后保留，所有标签都能点到", async ({
  page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.goto("/");
  await button("设置").tap();
  const dialog = page.getByRole("dialog");
  await page
    .locator("html")
    .evaluate((el) => el.toggleAttribute("data-update", true));
  for (const width of [320, 393, 800]) {
    await page.setViewportSize({ width, height: 620 });
    expect(
      await dialog
        .locator(".tabs")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBe(0);
    const tab = dialog.locator('[data-section="about"]');
    const bounds = (await tab.boundingBox())!;
    expect(bounds.width).toBeGreaterThanOrEqual(42);
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    expect(
      await tab.evaluate((el) =>
        parseFloat(getComputedStyle(el, "::after").right),
      ),
    ).toBeGreaterThanOrEqual(0);
    for (const name of ["写作", "助手", "界面", "模块", "关于", "触控"]) {
      await dialog
        .locator(".tabs")
        .getByRole("button", { name, exact: true })
        .tap();
      await expect(dialog).not.toContainText(pcHint);
      expect(
        await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBe(0);
    }
  }
  const first = dialog.getByRole("combobox").first();
  await first.selectOption("redo");
  await expect(dialog.getByRole("combobox").last()).toHaveValue("undo");
  await first.selectOption("person");
  await page.reload();
  await page.locator(".lake-write").tap();
  await expect(button("引用人物")).toBeVisible();
  await expect(button("撤销")).toBeVisible();
  await button("更多写作选项").tap();
  await expect(page.getByRole("menu")).not.toContainText(pcHint);
  await page.getByRole("menuitem", { name: "自定义底栏" }).tap();
  await expect(first).toHaveValue("person");
});

test("长按选择的人名可以从触控工具写到原段下，撤销和重做不丢光标", async ({
  page,
}) => {
  const cdp = await open(page);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await selectWord(cdp, "沈砚到了渡口。");
  await paper(page).tap();
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-quiet",
    "writing",
  );
  // A native selection, like the selection handles created by Android.
  await paper(page)
    .locator(".cm-line")
    .first()
    .evaluate((el) => {
      const range = document.createRange();
      const node = el.firstChild!;
      range.setStart(node, 0);
      range.setEnd(node, 2);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
    });
  await expect(page.locator(".writer-status")).toContainText("已选 2 字");
  await button("写作工具").tap();
  const actions = page.getByRole("menu", { name: "写作工具" });
  await expect(actions).not.toContainText(pcHint);
  await actions.getByRole("menuitem", { name: "引用人物" }).tap();
  await expect(paper(page).locator(".cm-line")).toHaveText([
    "沈砚到了渡口。",
    "@沈砚：",
  ]);
  await expect(paper(page)).toBeFocused();
  await paper(page).tap();
  await button("撤销").tap();
  await expect(paper(page)).toHaveText("沈砚到了渡口。");
  await button("写作工具").tap();
  await actions.getByRole("menuitem", { name: "重做" }).tap();
  await expect(paper(page).locator(".cm-note-line")).toHaveText("@沈砚：");
});

test("话题和分享选项在窄屏与横屏键盘上可操作，不会弄丢未发的追问", async ({
  page,
}) => {
  await open(page);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).first();
  const answer = "有人在桥头等她。";
  let requests = 0;
  await page.route("**/api/v1/assistant/chat", (r) => {
    requests++;
    return r.fulfill({
      json: { result: { role: "assistant", content: answer } },
    });
  });
  await button("小鹭写作助手").tap();
  await button("连接写作模型").tap();
  await page.getByLabel("接口地址").fill("http://127.0.0.1:11434/v1");
  await page.getByLabel("模型名称").fill("触屏本机测试");
  await button("保存并打开对话").tap();
  const input = page.locator(".ask textarea");
  await input.fill("只聊聊，沈霜重回青桐渡。她先看到谁？");
  await button("发送问题").tap();
  await expect(page.locator(".ai-answer")).toContainText(answer);
  await input.fill("他们还会再见吗？");
  const sharing = page.locator(".ai-access summary");
  const permission = page.getByLabel("允许参考本话题相关的待跟进事项");
  for (const [width, height] of [
    [320, 568],
    [390, 420],
    [844, 390],
    [818, 144],
  ]) {
    await page.setViewportSize({ width, height });
    await button("切换本书话题").tap();
    await page.locator(".topic-name").first().tap();
    await button("查看原文").tap();
    await expect(page.locator(".topic-originals")).toContainText(answer);
    await button("回到对话").tap();
    await expect(input).toHaveValue("他们还会再见吗？");
    await sharing.tap();
    await permission.scrollIntoViewIfNeeded();
    await expect(permission).toBeInViewport({ ratio: 0.99 });
    await expect(sharing).toBeInViewport({ ratio: 0.95 });
    if (height === 144) {
      await permission.tap();
      await expect(permission).toBeChecked();
    }
    await sharing.tap();
    await expect(input).toHaveValue("他们还会再见吗？");
    await expect(button("发送问题")).toBeInViewport();
  }
  expect(requests).toBe(1);
});

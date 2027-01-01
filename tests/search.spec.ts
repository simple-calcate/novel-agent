import { expect, test, type Page } from "@playwright/test";

const first = "铁皮邮局的信箱";
const second = "塔顶的赤铜铃";
const endpoint = "**/api/v1/library.search";
test.use({ hasTouch: true });
const searchBox = (page: Page) =>
  page.getByRole("textbox", { name: "搜索书房" });
const editor = (page: Page) => page.getByRole("textbox", { name: "章节正文" });

test.beforeAll(async ({ request }) => {
  const result = await request.post("/api/v1/book.create", {
    headers: { "x-yanzhou": "1" },
    data: {
      details: {
        title: "雾岛寄信人",
        genre: "奇幻",
        cover: "ink",
        goal: 200000,
        synopsis: "",
      },
      recording: true,
      origin: "original",
      chapters: [
        {
          title: "第一章 邮局",
          body:
            first +
            "不见了。那天一直下雨，船夫指着İ岛的青石说，KaI-42 才是线索。",
        },
        { title: "第二章 钟楼", body: second + "响了三次。" },
      ],
    },
  });
  expect(result.ok()).toBeTruthy();
});
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "全局搜索" }).click();
  await expect(searchBox(page)).toBeFocused();
});

async function hold(page: Page, fail = false) {
  let resume!: () => void;
  const delayed = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const started = page.waitForRequest(endpoint);
  const finished = page.waitForResponse(endpoint);
  await page.route(
    endpoint,
    async (route) => {
      const response = await route.fetch();
      await delayed;
      if (fail)
        await route.fulfill({
          json: { error: { code: "test", message: "上一轮搜索已过期" } },
        });
      else await route.fulfill({ response });
    },
    { times: 1 },
  );
  return {
    started,
    release: async () => {
      resume();
      await finished;
    },
  };
}

test("搜索换词立即撤下旧结果，提前按回车只打开新词对应的一章", async ({
  page,
}) => {
  const input = searchBox(page);
  await input.fill(first);
  await expect(page.locator(".hit").first()).toContainText(first);
  const query = await hold(page);
  await input.fill(second);
  await query.started;
  const old = await page.locator(".hit").allTextContents();
  await input.press("Enter");
  await query.release();
  expect(old).toEqual([]);
  await expect(editor(page)).toContainText(second);
  await expect(editor(page)).toBeFocused();
  await expect(page.locator(".chapter-heading")).toHaveText("第二章 钟楼");
  await expect(page.locator("[data-entry]")).toHaveCount(0);
});

test("旧词的回车和迟到的报错都不能接管新的搜索", async ({ page }) => {
  const input = searchBox(page);
  const query = await hold(page, true);
  await input.fill(first);
  await input.press("Enter");
  await query.started;
  await input.fill(second);
  await expect(page.locator(".hit").first()).toContainText(second);
  await query.release();
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(input).toBeFocused();
  await expect(page.getByText("上一轮搜索已过期")).toHaveCount(0);
  await page.locator(".hit").first().click();
  await expect(editor(page)).toContainText(second);
});

test("没有命中和请求失败各自给出反馈，失败后原地重试", async ({ page }) => {
  const input = searchBox(page);
  await input.fill("九十九束不存在的山茶");
  await expect(page.getByText("没有找到相关内容")).toBeVisible();
  await page.route(
    endpoint,
    (route) =>
      route.fulfill({
        json: { error: { code: "test", message: "暂时无法读取目录" } },
      }),
    { times: 1 },
  );
  await input.fill(second);
  await expect(page.getByText("暂时无法读取目录")).toBeVisible();
  await expect(page.getByText("没有找到相关内容")).toHaveCount(0);
  await page.getByRole("button", { name: "重新搜索" }).click();
  await expect(input).toHaveValue(second);
  await expect(page.locator(".hit").first()).toContainText(second);
  await expect(input).toBeFocused();
});

test("拼音选词不提交音节、不误开书，取消对话也会取消回车", async ({ page }) => {
  const input = searchBox(page);
  const queries: string[] = [];
  const opened: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("library.search"))
      queries.push(request.postDataJSON().query);
    if (request.url().endsWith("book.open"))
      opened.push(request.postDataJSON().id);
  });
  await page.clock.install();
  await input.dispatchEvent("compositionstart", { data: "" });
  await input.fill("tading");
  await page.clock.fastForward(500);
  await input.dispatchEvent("keydown", {
    key: "Enter",
    keyCode: 229,
    isComposing: true,
  });
  await input.fill(second);
  await input.dispatchEvent("compositionend", { data: second });
  await page.clock.fastForward(500);
  await expect(page.locator(".hit").first()).toContainText(second);
  expect(queries).toEqual([second]);
  const next = await hold(page);
  await input.fill(first);
  await input.press("Enter");
  await page.clock.fastForward(500);
  await next.started;
  await input.press("Escape");
  await next.release();
  await page.clock.fastForward(500);
  await expect(page.locator(".lake-write")).toBeVisible();
  expect(opened).toEqual([]);
});

test("横屏键盘上方换词时搜索框保持位置，第一条结果可以点", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 124 });
  const input = searchBox(page);
  await expect(input).toBeInViewport({ ratio: 1 });
  const top = (await input.boundingBox())!.y;
  await input.fill("未开出的又一列火车");
  await expect(page.getByText("没有找到相关内容")).toBeInViewport({ ratio: 1 });
  await input.fill("kai-42");
  await expect(page.locator(".hit mark").first()).toHaveText("KaI-42");
  await expect(page.locator(".hit mark").first()).toBeInViewport({ ratio: 1 });
  await input.fill(first);
  const hit = page.locator(".hit").filter({ hasText: first }).first();
  await expect(hit).toBeVisible();
  await expect(input).toBeInViewport({ ratio: 1 });
  expect((await input.boundingBox())!.y).toBeCloseTo(top, 0);
  await expect(hit).toBeInViewport({ ratio: 1 });
  await hit.tap();
  await expect(editor(page)).toContainText(first);
});

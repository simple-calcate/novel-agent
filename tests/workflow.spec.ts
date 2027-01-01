import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { Event, Methods } from "../web/src/host/protocol";
import { resumeWriting } from "./preferences";
test.beforeEach(resumeWriting);
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true }).first();
const menu = (p: Page, name: string) =>
  p.getByRole("menuitem", { name, exact: true }).first();
const editor = (p: Page) => p.getByRole("textbox", { name: "章节正文" });
const saved = async (p: Page) => {
  await expect(p.locator(".save-indicator")).toHaveText("已保存到本机");
};
const rpc = async <K extends keyof Methods>(
  p: Page,
  method: K,
  data: Methods[K][0],
) => {
  const response = await p.request.post("/api/v1/" + method, {
    headers: { "x-yanzhou": "1" },
    data,
  });
  expect(response.ok()).toBeTruthy();
  return (await response.json()).result as Methods[K][1];
};
const getBook = async (p: Page, title: string) => {
  const book = (await rpc(p, "book.list", {})).find(
    (b) => b.details.title === title,
  );
  if (!book) throw Error("作品不存在");
  return book;
};
const create = async (p: Page, title: string, record = true) => {
  await button(p, "新建作品").click();
  await p.getByLabel("作品名称").fill(title);
  if (!record) await p.getByRole("switch", { name: "保留创作轨迹" }).click();
  await button(p, "开始写作").click();
  await expect(editor(p)).toBeVisible();
};
const data = async (p: Page, title: string, includeCards = true) => {
  await saved(p);
  const b = await getBook(p, title);
  return (
    await rpc(p, "history.export", {
      id: b.id,
      revision: b.revision,
      includeCards,
      after: 0,
      limit: 500,
    })
  ).events;
};
async function download(p: Page, name: string) {
  const [file] = await Promise.all([
    p.waitForEvent("download"),
    button(p, name).click(),
  ]);
  return await readFile(await file.path(), "utf8");
}
const errors = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const errs: string[] = [];
  errors.set(page, errs);
  page.on("pageerror", (e) => errs.push(e.message));
  page.on("console", (msg) => {
    if (
      msg.type() === "error" &&
      !msg.text().includes("Failed to load resource")
    )
      errs.push(msg.text());
  });
  await page.goto("/");
  await expect(editor(page)).toBeFocused();
  await button(page, "返回书房").click();
  await expect(page.getByText("本地就绪")).toBeVisible();
});
test.afterEach(async ({ page }) => {
  expect(errors.get(page)).toEqual([]);
});

test("只读引导、真实装配清单、夜间与窄屏导航", async ({ page }) => {
  await button(page, "本地就绪").click();
  await expect(page.getByText("启动检查通过")).toBeVisible();
  expect(
    await page.locator(".module-list details").count(),
  ).toBeGreaterThanOrEqual(7);
  const schema = JSON.parse(await download(page, "接口定义"));
  expect(schema.methods["manuscript.commit"].params.title).toBe("Batch");
  await page.keyboard.press("Escape");
  await button(page, "新手指南").click();
  await button(page, "下一步").click();
  await button(page, "下一步").click();
  await button(page, "知道了").click();
  await button(page, "切换到夜间模式").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "night");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "night");
  await button(page, "返回书房").click();
  await page.setViewportSize({ width: 390, height: 820 });
  await button(page, "切换导航栏").click();
  await button(page, "作品素材").click();
  await expect(page.getByRole("heading", { name: /作品素材/ })).toBeVisible();
  await button(page, "切换导航栏").click();
  await button(page, "我的书房").click();
  await page.locator(".shelf-toggle").click();
  await button(page, "打开《山河照夜》").click();
  await expect(editor(page)).toContainText("沈砚");
  await button(page, "切换目录").click();
  await page.getByRole("button", { name: /02 第二章 纸上行舟/ }).click();
  await expect(editor(page)).toContainText("船小得很");
});

test("未保存时一键替换前端，保留正文、光标与撤销重做，重载后持久化", async ({
  page,
}) => {
  await create(page, "潮痕");
  await editor(page).click();
  await page.keyboard.insertText("山🚣海");
  await page.keyboard.press("ArrowLeft");
  await button(page, "切换界面").click();
  await expect(page.locator(".folio-paper")).toBeVisible();
  await editor(page).focus();
  await page.keyboard.insertText("和");
  await expect(editor(page)).toHaveText("山🚣和海");
  await button(page, "撤销 (Ctrl Z)").click();
  await expect(editor(page)).toHaveText("山🚣海");
  await button(page, "重做 (Ctrl Shift Z)").click();
  await expect(editor(page)).toHaveText("山🚣和海");
  await button(page, "切换界面").click();
  await expect(editor(page)).toHaveText("山🚣和海");
  await page.keyboard.press("Control+Shift+f");
  await expect(page.locator(".writer-top")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await button(page, "返回书房").click();
  await expect(button(page, "全局搜索")).toBeVisible();
  await page.reload();
  await expect(editor(page)).toBeFocused();
  await expect(editor(page)).toHaveText("山🚣和海");
  const events = await data(page, "潮痕");
  const edits = events.flatMap((e) =>
    e.payload.type === "action" && e.payload.step.op.type === "edit"
      ? [e.payload.step.op.via]
      : [],
  );
  expect(edits).toContain("undo");
  expect(edits).toContain("redo");
});

test("中文输入法只记录上屏结果，思路在正文中输入，默认轨迹不含注释", async ({
  page,
}) => {
  await create(page, "雪线");
  await editor(page).click();
  const cdp = await page.context().newCDPSession(page);
  for (const text of ["x", "xu", "xue"]) {
    await cdp.send("Input.imeSetComposition", {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
  }
  await cdp.send("Input.insertText", { text: "雪" });
  await expect(editor(page)).toHaveText("雪");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+j");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("让她想到冬至");
  await expect(editor(page)).toContainText("雪");
  await expect(page.locator(".cm-note-line")).toHaveText("让她想到冬至");
  await expect(page.locator(".writer-status")).toContainText("本章 1 字");
  await button(page, "作品素材").click();
  await expect(page.locator(".inline-list")).toContainText("冬至");
  await button(page, "收起面板").click();
  await button(page, "更多写作选项").click();
  await menu(page, "导出").click();
  await page.getByRole("button", { name: /JSONL.*原始编辑记录/ }).click();
  const raw = await download(page, "导出 JSONL");
  const lines: Event[] = raw
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s));
  expect(lines[0].payload.type).toBe("baseline");
  const inputs = lines.flatMap((e) =>
    e.payload.type === "action" && e.payload.step.op.type === "edit"
      ? [e.payload.step.op]
      : [],
  );
  expect(inputs).toHaveLength(1);
  expect(inputs[0].via).toBe("composition");
  expect(inputs[0].changes).toEqual([{ from: 0, removed: "", inserted: "雪" }]);
  expect(raw).not.toContain("xue");
  expect(raw).not.toContain("私人写作动机");
  expect(raw).not.toContain("冬至");
  const full = await data(page, "雪线");
  expect(JSON.stringify(full)).toContain("让她想到冬至");
  await button(page, "返回书房").click();
  await expect(button(page, "全局搜索")).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.getByRole("textbox", { name: "搜索书房" }).fill("冬至");
  await page.locator(".hit").first().click();
  await expect(page.locator(".cm-note-line")).toContainText("让她想到冬至");
  await expect(page.locator(".cm-search")).toHaveCount(0);
  await expect(editor(page)).toBeFocused();
});

test("回看标记，恢复章节，暂停、重启轨迹与清除", async ({ page }) => {
  await create(page, "山风");
  await editor(page).click();
  await page.keyboard.insertText("风从东北来。");
  await button(page, "创作轨迹").click();
  await button(page, "标记版本").click();
  await page.getByLabel("版本名称").fill("初稿");
  await button(page, "保存标记").click();
  await editor(page).focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("第二句话。");
  await saved(page);
  await page.locator(".event-checkpoint").click();
  await expect(page.locator(".replay-content")).toContainText("风从东北来。");
  await expect(page.locator(".replay-content")).not.toContainText("第二句话");
  await button(page, "恢复本章正文").click();
  await button(page, "恢复正文").click();
  await expect(editor(page)).toHaveText("风从东北来。");
  await button(page, "暂停记录").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "暂停记录" })
    .click();
  await expect(button(page, "开启记录")).toBeVisible();
  await editor(page).focus();
  await page.keyboard.insertText("安静");
  await expect(editor(page)).toContainText("安静");
  expect(JSON.stringify(await data(page, "山风"))).not.toContain("安静");
  await button(page, "开启记录").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "开启记录" })
    .click();
  expect(JSON.stringify(await data(page, "山风"))).toContain("安静");
  await button(page, "暂停记录").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "暂停记录" })
    .click();
  await button(page, "清除创作轨迹").click();
  await button(page, "清除轨迹").click();
  await expect(page.locator(".event-row")).toHaveCount(0);
  await expect(editor(page)).toContainText("安静");
});

test("文稿导入、拆章、改名、调整顺序、Markdown 导出和回收站", async ({
  page,
}) => {
  await page.locator("input[type=file]").setInputFiles({
    name: "南窗.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      "\ufeff序言\r\n第一章 风\r\n青山在。\n第二章 雨\n绿水长流。",
    ),
  });
  await expect(page.getByText(/已识别 3 章/)).toBeVisible();
  await expect(
    page.getByRole("switch", { name: "保留创作轨迹" }),
  ).toHaveAttribute("aria-checked", "false");
  await button(page, "导入并打开").click();
  await expect(editor(page)).toHaveText("序言");
  await button(page, "切换目录").click();
  await page.getByRole("button", { name: "02 第一章 风" }).click();
  await expect(editor(page)).toHaveText("青山在。");
  await page.locator(".chapter-heading button").click();
  await page.getByLabel("章节名称").fill("过桥");
  await page.keyboard.press("Enter");
  await expect(editor(page)).toBeFocused();
  await button(page, "新建章节").click();
  await page.getByLabel("章节名称").fill("登楼");
  await button(page, "创建章节").click();
  await expect(page.locator(".chapter-heading")).toHaveText("登楼");
  await editor(page).focus();
  await page.keyboard.insertText("登楼望远。");
  await button(page, "管理章节 登楼").click();
  await menu(page, "下移").click();
  await expect(page.locator(".chapter-row").last()).toContainText("登楼");
  await button(page, "更多写作选项").click();
  await menu(page, "导出").click();
  await page.getByRole("button", { name: /MD.*Markdown/ }).click();
  const text = await download(page, "导出 MD");
  expect(text).toContain("# 南窗");
  expect(text).toContain("## 登楼\n\n登楼望远。");
  expect(text.indexOf("## 第二章")).toBeLessThan(text.indexOf("## 登楼"));
  await button(page, "返回书房").click();
  await button(page, "管理《南窗》").click();
  await menu(page, "移入回收站").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "移入回收站" })
    .click();
  await page.locator(".shelf-toggle").click();
  await expect(button(page, "打开《南窗》")).toHaveCount(0);
  await button(page, "回收站").click();
  await button(page, "恢复").click();
  await expect(page.getByText("回收站是空的")).toBeVisible();
  await button(page, "我的书房").click();
  await page.locator(".shelf-toggle").click();
  await button(page, "打开《南窗》").click();
  await expect(editor(page)).toHaveText("登楼望远。");
  expect(await data(page, "南窗")).toHaveLength(0);
});

test("数据库已提交但回执丢失，重试不会重复插入或增加训练记录", async ({
  page,
}) => {
  await create(page, "信号");
  await saved(page);
  let dropped = 0;
  await page.route("**/api/v1/manuscript.commit", async (route) => {
    const body = route
      .request()
      .postDataJSON() as Methods["manuscript.commit"][0];
    if (!dropped && body.steps.some((s) => s.op.type === "edit")) {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      dropped++;
      await route.abort("failed");
    } else await route.continue();
  });
  await editor(page).focus();
  await page.keyboard.insertText("唯一一句");
  await button(page, "保存失败").click();
  await button(page, "重试保存").click();
  // Closing the dialog records a new focus event after the retry is
  // acknowledged. Include that event when asserting the outbox is empty.
  await expect(editor(page)).toBeFocused();
  await saved(page);
  expect(dropped).toBe(1);
  await expect(editor(page)).toHaveText("唯一一句");
  const ev = await data(page, "信号");
  expect(
    ev.filter(
      (e) => e.payload.type === "action" && e.payload.step.op.type === "edit",
    ),
  ).toHaveLength(1);
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((k) => k.startsWith("yanzhou:outbox:")),
    ),
  ).toEqual([]);
});

test("突然关闭页面后可以从本地恢复未提交的操作", async ({ page, context }) => {
  await create(page, "隔夜信");
  await saved(page);
  await page.route("**/api/v1/manuscript.commit", (route) =>
    route.abort("failed"),
  );
  await editor(page).focus();
  await page.keyboard.insertText("明天见。");
  await expect(button(page, "保存失败")).toBeVisible();
  await page.close();
  const resumed = await context.newPage();
  await resumed.goto("/");
  await expect(
    resumed.getByRole("dialog", { name: "草稿与保存" }),
  ).toBeVisible();
  await button(resumed, "尝试恢复").click();
  await expect(editor(resumed)).toBeVisible();
  await expect(editor(resumed)).toHaveText("明天见。");
  await saved(resumed);
});

test("发生并行写入冲突时保留两个版本，作者可以导出并返回书房", async ({
  page,
}) => {
  await create(page, "双窗");
  await saved(page);
  const b = await getBook(page, "双窗");
  const p = await rpc(page, "book.open", { id: b.id });
  await rpc(page, "manuscript.commit", {
    id: b.id,
    session: "second-window",
    requestId: "second-1",
    revision: p.revision,
    steps: [
      {
        at: Date.now(),
        op: {
          type: "edit",
          via: "typing",
          chapter: p.doc.active,
          changes: [{ from: 0, removed: "", inserted: "先到的版本" }],
          before: { anchor: 0, head: 0 },
          after: { anchor: 5, head: 5 },
        },
      },
    ],
  });
  await editor(page).focus();
  await page.keyboard.insertText("我的版本");
  await button(page, "保存失败").click();
  await expect(page.getByRole("dialog")).toContainText("停止覆盖");
  expect(await download(page, "导出当前章草稿")).toBe("我的版本");
  await button(page, "放弃未保存的改动并返回书房").click();
  await button(page, "放弃改动并返回").click();
  await page.locator(".shelf-toggle").click();
  await button(page, "打开《双窗》").click();
  await expect(editor(page)).toHaveText("先到的版本");
});

test("素材页新建和删除，章节引用关联实际的内容版本", async ({ page }) => {
  await create(page, "枫桥");
  await editor(page).focus();
  await page.keyboard.insertText("今夜无月。");
  await page.keyboard.press("Control+a");
  await button(page, "作品素材").click();
  await button(page, "添加素材").click();
  await page.getByLabel("素材内容").fill("压低夜色的亮度");
  await button(page, "保存素材").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const events = await data(page, "枫桥");
  const cards = events.flatMap((e) =>
    e.payload.type === "action" && e.payload.step.op.type === "putCard"
      ? [e.payload.step.op.card]
      : [],
  );
  expect(cards[0].anchor?.quote).toBe("今夜无月。");
  const rev = events.find(
    (e) => e.payload.type === "action" && e.payload.step.op.type === "edit",
  )!.revision;
  expect(cards[0].anchor!.revision).toBeGreaterThanOrEqual(rev);
  await button(page, "返回书房").click();
  await button(page, "作品素材").click();
  await page.locator(".note-item").filter({ hasText: "压低夜色" }).click();
  await button(page, "删除素材").click();
  await button(page, "删除素材").click();
  await expect(
    page.locator(".note-item").filter({ hasText: "压低夜色" }),
  ).toHaveCount(0);
  await button(page, "添加素材").click();
  await page.getByLabel("素材内容").fill("背景是一座孤岛");
  await button(page, "保存素材").click();
  await expect(
    page.locator(".note-item").filter({ hasText: "背景是一座孤岛" }),
  ).toBeVisible();
});

test("书架还在刷新时就能直接写下新书的第一句", async ({ page }) => {
  let resume!: () => void;
  const wait = new Promise<void>((resolve) => (resume = resolve));
  await page.route(
    "**/api/v1/book.list",
    async (request) => {
      await wait;
      await request.continue();
    },
    { times: 1 },
  );
  try {
    await create(page, "潮声未歇");
    await expect(editor(page)).toBeFocused();
    await page.keyboard.insertText("潮声一夜未歇。");
    await expect(editor(page)).toContainText("潮声一夜未歇。");
  } finally {
    resume();
  }
  await saved(page);
  await page.reload();
  await expect(editor(page)).toContainText("潮声一夜未歇。");
});

test("即使关闭轨迹，单独的 JSON 作品备份也能连同卡片一起还原为新作品", async ({
  page,
}) => {
  await create(page, "纸帆", false);
  await editor(page).focus();
  await page.keyboard.insertText("水面有光。");
  await page.keyboard.press("Control+j");
  await page.keyboard.insertText("私下标记");
  await button(page, "作品素材").click();
  await button(page, "添加素材").click();
  await page.getByLabel("素材内容").fill("留下雨后的余味");
  await button(page, "保存素材").click();
  await button(page, "更多写作选项").click();
  await menu(page, "导出").click();
  await page.getByRole("button", { name: /JSON.*作品备份/ }).click();
  const backup = await download(page, "导出 JSON");
  const { doc, bodies } = JSON.parse(backup).snapshot;
  expect(doc.cards[0].content).toBe("留下雨后的余味");
  expect(bodies[doc.active]).toBe("水面有光。\n// 私下标记");
  await button(page, "返回书房").click();
  await page.locator("input[type=file]").setInputFiles({
    name: "作品包.json",
    mimeType: "application/json",
    buffer: Buffer.from(backup),
  });
  await expect(page.getByText(/备份包含 1 章和 1 份素材/)).toBeVisible();
  await page.getByLabel("作品名称").fill("纸帆副本");
  await button(page, "导入并打开").click();
  await expect(editor(page)).toContainText("水面有光。");
  await expect(page.locator(".cm-note-text")).toHaveText("私下标记");
  await button(page, "作品素材").click();
  await expect(page.locator(".note-item").first()).toContainText(
    "留下雨后的余味",
  );
  expect((await getBook(page, "纸帆副本")).origin).toBe("imported");
  expect((await getBook(page, "纸帆")).origin).toBe("original");
});

test("长章手动保存后继续输入，切章和重新打开都回到原来的光标位置", async ({
  page,
}) => {
  await create(page, "风过长桥", false);
  await editor(page).focus();
  const text = "渡船悄然离开。\n".repeat(250) + "夜🚣雨";
  await page.keyboard.insertText(text);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Control+s");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("深");
  await expect(editor(page)).toContainText("夜🚣深雨");
  await button(page, "切换目录").click();
  await button(page, "新建章节").click();
  await button(page, "创建章节").click();
  await expect(page.locator(".chapter-heading")).toHaveText("第2章");
  await page.getByRole("button", { name: "01 第一章" }).click();
  await expect(editor(page)).toContainText("夜🚣深雨");
  await editor(page).focus();
  await page.keyboard.insertText("听");
  await expect(editor(page)).toContainText("夜🚣深听雨");
  await button(page, "返回书房").click();
  await expect(button(page, "写正文")).toBeVisible();
  await page.reload();
  await expect(page.locator(".book-crumb")).toContainText("风过长桥");
  await expect(editor(page)).toBeFocused();
  await expect(
    page.locator(".cm-line").filter({ hasText: "夜🚣深听雨" }),
  ).toBeInViewport();
  await page.keyboard.insertText("春");
  await expect(editor(page)).toContainText("夜🚣深听春雨");
  await button(page, "更多写作选项").click();
  await menu(page, "文字排版").click();
  await page.getByRole("switch", { name: "记住光标位置" }).click();
  await page.keyboard.press("Escape");
  await button(page, "返回书房").click();
  await button(page, "写正文").click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("江上");
  await expect(editor(page)).toContainText("江上渡船");
  expect(await data(page, "风过长桥")).toHaveLength(0);
});

test("筛选并逐步查看改稿，回到原句写注释时不会篡改历史版本", async ({
  page,
}) => {
  await create(page, "船灯");
  await editor(page).focus();
  await page.keyboard.insertText("桥上的星星");
  await saved(page);
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText("水中的灯影");
  await saved(page);
  await button(page, "创作轨迹").click();
  await page.getByLabel("筛选轨迹").selectOption("edits");
  await expect(page.locator(".event-row")).toHaveCount(2);
  await page.locator(".event-edit").first().click();
  await expect(page.locator(".review-diff del")).toHaveText("桥上的星星");
  await expect(page.locator(".review-diff ins")).toHaveText("水中的灯影");
  await button(page, "上一条轨迹").click();
  await expect(page.locator(".replay-content mark")).toHaveText("桥上的星星");
  await expect(button(page, "上一条轨迹")).toBeDisabled();
  await button(page, "关闭预览").click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+j");
  await page.keyboard.insertText("最初想用星星，后来想把视线引回船上。");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".cm-note-text")).toContainText("引回船上");
  const rows = await data(page, "船灯");
  const edits = rows.filter(
    (e) => e.payload.type === "action" && e.payload.step.op.type === "edit",
  );
  expect(edits.length).toBe(4);
  const old = await rpc(page, "history.replay", {
    id: edits[0].project,
    seq: edits[0].seq,
  });
  expect(old.bodies[old.doc.active]).toBe("桥上的星星");
  expect(
    rows.some(
      (e) =>
        e.payload.type === "action" && e.payload.step.op.type === "putCard",
    ),
  ).toBe(false);
  const redacted = await data(page, "船灯", false);
  expect(JSON.stringify(redacted)).not.toContain("引回船上");
  expect(redacted.filter((e) => e.payload.type === "omitted")).toHaveLength(2);
});

test("千章作品直接定位末章，键盘和筛选可访问完整目录", async ({ page }) => {
  const count = 1000;
  const p = await rpc(page, "book.create", {
    details: {
      title: "长篇目录测试",
      genre: "长篇",
      cover: "ink",
      goal: 0,
      synopsis: "",
    },
    origin: "original",
    recording: false,
    chapters: Array.from({ length: count }, (_, i) => ({
      title: "第" + (i + 1) + "章 孤舟",
      body: "书稿" + (i + 1),
    })),
  });
  await rpc(page, "manuscript.commit", {
    id: p.doc.id,
    revision: p.revision,
    session: "qa",
    requestId: "select-last",
    steps: [
      {
        at: Date.now(),
        op: { type: "visit", chapter: p.doc.chapters[count - 1].id },
      },
    ],
  });
  await page.reload();
  await button(page, "返回书房").click();
  await page.locator(".shelf-toggle").click();
  await button(page, "打开《长篇目录测试》").click();
  await button(page, "切换目录").click();
  await expect(editor(page)).toHaveText("书稿1000");
  const active = page.locator(".chapter-row.current");
  await expect(active).toBeInViewport();
  await expect(active).toHaveAttribute("aria-posinset", "1000");
  expect(await page.locator(".chapter-row").count()).toBeLessThan(50);
  await active.locator("button:first-child").focus();
  await page.keyboard.press("Home");
  await expect(
    page.locator('.chapter-row[aria-posinset="1"]>button:first-child'),
  ).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(editor(page)).toHaveText("书稿2");
  await button(page, "筛选章节").click();
  await page.getByLabel("按章名筛选").fill("第732章");
  await expect(page.locator(".chapter-row")).toHaveCount(1);
  await page.locator(".chapter-row>button:first-child").click();
  await expect(editor(page)).toHaveText("书稿732");
  await button(page, "筛选章节").click();
  await expect(active).toBeInViewport();
  await expect(active).toHaveAttribute("aria-posinset", "732");
  await button(page, "切换界面").click();
  await button(page, "章节目录").click();
  await expect(active).toBeInViewport();
});

test("另一个窗口仍在编辑的草稿只有在原窗口退出后才允许恢复", async ({
  page,
  context,
}) => {
  await create(page, "仍在写作");
  await saved(page);
  await page.route("**/api/v1/manuscript.commit", (route) =>
    route.abort("failed"),
  );
  await editor(page).focus();
  await page.keyboard.insertText("风吹向远山");
  await expect(button(page, "保存失败")).toBeVisible();
  const other = await context.newPage();
  await other.goto("/");
  await button(other, "返回书房").click();
  await expect(button(other, "本地就绪")).toBeVisible();
  await expect(other.getByRole("dialog")).toHaveCount(0);
  await button(other, "设置").click();
  await button(other, "检查未保存草稿").click();
  await expect(other.getByText("没有待恢复的改动。")).toBeVisible();
  await other.keyboard.press("Escape");
  await page.close();
  await button(other, "设置").click();
  await button(other, "检查未保存草稿").click();
  await button(other, "尝试恢复").click();
  await expect(editor(other)).toBeVisible();
  await expect(editor(other)).toHaveText("风吹向远山");
  await saved(other);
});
test("新建章节时回执丢失，重试后界面与磁盘同步且只有一章新增", async ({
  page,
}) => {
  await create(page, "响应丢失");
  await editor(page).focus();
  await page.keyboard.insertText("第一章的内容");
  await saved(page);
  let dropped = 0;
  await page.route("**/api/v1/manuscript.commit", async (route) => {
    const { steps } = route
      .request()
      .postDataJSON() as Methods["manuscript.commit"][0];
    if (!dropped && steps.some((s) => s.op.type === "add")) {
      const response = await route.fetch();
      expect(response.ok()).toBeTruthy();
      dropped++;
      await route.abort("failed");
    } else await route.continue();
  });
  await button(page, "切换目录").click();
  await button(page, "新建章节").click();
  await page.getByLabel("章节名称").fill("第二章 河口");
  await button(page, "创建章节").click();
  await button(page, "重试保存").click();
  await expect(page.locator(".chapter-heading")).toHaveText("第二章 河口");
  await expect(page.locator(".chapter-row")).toHaveCount(2);
  await editor(page).focus();
  await page.keyboard.insertText("第二章的内容");
  await saved(page);
  const b = await getBook(page, "响应丢失");
  const snapshot = await rpc(page, "book.snapshot", {
    id: b.id,
    revision: b.revision,
  });
  expect(snapshot.doc.chapters.map((c) => snapshot.bodies[c.id])).toEqual([
    "第一章的内容",
    "第二章的内容",
  ]);
  expect(dropped).toBe(1);
});

test("训练候选先预览再单独导出，默认排除想法和示例，导入稿需确认", async ({
  page,
}) => {
  const open = async () => {
    await button(page, "更多写作选项").click();
    await menu(page, "导出").click();
    await page.getByRole("button", { name: /JSONL.*训练候选/ }).click();
  };
  await create(page, "远洋");
  await editor(page).focus();
  await page.keyboard.insertText("一叶🚣入海");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+j");
  await page.keyboard.insertText("先见一叶舟，");
  await page.keyboard.insertText("再听海声。");
  await open();
  await expect(page.locator(".preview-header")).toContainText("1 条候选");
  await expect(page.locator(".sample-excerpt ins")).toHaveText("一叶🚣入海");
  await expect(page.getByRole("dialog")).not.toContainText("再听海声");
  const first = await download(page, "导出候选样本");
  expect(first).not.toContain("再听海声");
  expect(JSON.parse(first)).toMatchObject({
    kind: "edit",
    origin: "original",
    changes: [{ from: 0, removed: "", inserted: "一叶🚣入海" }],
  });
  await open();
  await page.getByRole("checkbox", { name: /包含随文注释/ }).check();
  await expect(page.locator(".preview-header")).toContainText("2 条候选");
  await expect(page.locator(".sample-report")).toContainText("再听海声");
  const text = await download(page, "导出候选样本");
  const records = text
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s));
  expect(records[1]).toMatchObject({
    kind: "reflection",
    anchor: { quote: "一叶🚣入海" },
    content: "先见一叶舟，再听海声。",
  });
  await button(page, "返回书房").click();
  await page.locator(".shelf-toggle").click();
  await button(page, "打开《山河照夜》").click();
  await open();
  await expect(page.getByText(/示例作品仅供试写/)).toBeVisible();
  await expect(button(page, "导出候选样本")).toBeDisabled();
  await page.keyboard.press("Escape");
  await button(page, "返回书房").click();
  await page.locator("input[type=file]").setInputFiles({
    name: "海岸.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("风从岸边来"),
  });
  await page.getByRole("switch", { name: "保留创作轨迹" }).click();
  await button(page, "导入并打开").click();
  await editor(page).focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("。");
  await open();
  await expect(button(page, "导出候选样本")).toBeDisabled();
  await page.getByRole("checkbox", { name: /确认将这部导入稿/ }).check();
  await expect(page.locator(".preview-header")).toContainText("1 条候选");
  const imported = JSON.parse(await download(page, "导出候选样本"));
  expect(imported).toMatchObject({
    origin: "imported",
    changes: [{ from: 5, prefix: "风从岸边来", inserted: "。" }],
  });
});
test("切章回执丢失后按原请求重试，本地编辑与目录保持一致", async ({ page }) => {
  const title = "听潮重试";
  await create(page, title);
  await editor(page).focus();
  await page.keyboard.insertText("潮水。");
  await page.keyboard.press("Control+Enter");
  await page.keyboard.insertText("风声。");
  await saved(page);
  const requests: string[] = [];
  let opens = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/book.open")) opens++;
  });
  await page.route("**/api/v1/manuscript.commit", async (route) => {
    const batch = route
      .request()
      .postDataJSON() as Methods["manuscript.commit"][0];
    if (batch.steps.some((s) => s.op.type === "visit")) {
      requests.push(batch.requestId);
      if (requests.length === 1) {
        expect((await route.fetch()).ok()).toBeTruthy();
        return route.abort("failed");
      }
    }
    await route.continue();
  });
  await button(page, "切换目录").click();
  await editor(page).focus();
  await page.keyboard.insertText("归舟。");
  await page
    .locator('.chapter-row[aria-posinset="1"]>button:first-child')
    .click();
  await button(page, "重试保存").click();
  await expect(editor(page)).toHaveText("潮水。");
  await expect(page.locator(".chapter-row.current")).toHaveAttribute(
    "aria-posinset",
    "1",
  );
  expect(requests).toHaveLength(2);
  expect(requests[1]).toBe(requests[0]);
  const events = await data(page, title);
  expect(
    events.filter(
      (e) => e.payload.type === "action" && e.payload.step.op.type === "visit",
    ),
  ).toHaveLength(1);
  await page
    .locator('.chapter-row[aria-posinset="2"]>button:first-child')
    .click();
  await expect(editor(page)).toHaveText("风声。归舟。");
  expect(opens).toBe(0);
  await page.keyboard.press("Control+z");
  await expect(editor(page)).toHaveText("风声。");
});

test("另一窗口在切章提交与读正文之间改稿，停止切换并保留两边内容", async ({
  page,
}) => {
  const title = "并发读正文";
  await create(page, title);
  await editor(page).focus();
  await page.keyboard.insertText("烟雨。");
  await page.keyboard.press("Control+Enter");
  await page.keyboard.insertText("在船上。");
  await saved(page);
  await page.route(
    "**/api/v1/chapter.read",
    async (route) => {
      const { id, chapter, revision } = route
        .request()
        .postDataJSON() as Methods["chapter.read"][0];
      await rpc(page, "manuscript.commit", {
        id,
        revision,
        session: "other",
        requestId: "other-edit",
        steps: [
          {
            at: Date.now(),
            op: {
              type: "edit",
              chapter,
              via: "typing",
              before: { anchor: 0, head: 0 },
              after: { anchor: 2, head: 2 },
              changes: [{ from: 0, removed: "", inserted: "山中" }],
            },
          },
        ],
      });
      await route.continue();
    },
    { times: 1 },
  );
  await button(page, "切换目录").click();
  await page
    .locator('.chapter-row[aria-posinset="1"]>button:first-child')
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("其他窗口又更新了作品");
  await expect(page.locator(".cm-content")).toHaveText("在船上。");
  await dialog.getByRole("button", { name: "返回书房" }).click();
  await page.locator(".shelf-toggle").click();
  await button(page, "打开《" + title + "》").click();
  await expect(editor(page)).toHaveText("山中烟雨。");
  const book = await getBook(page, title);
  const snapshot = await rpc(page, "book.snapshot", {
    id: book.id,
    revision: book.revision,
  });
  expect(Object.values(snapshot.bodies)).toContain("在船上。");
});

test("重开同一作品，上一轮迟到的注释不能覆盖新的人物定义", async ({ page }) => {
  const title = "两度归舟";
  await create(page, title);
  await editor(page).focus();
  await page.keyboard.insertText("// @旧人：船夫");
  await page.keyboard.press("Control+Enter");
  await page.keyboard.insertText("旧人在等新人。");
  await saved(page);
  await button(page, "返回书房").click();
  const { id } = await getBook(page, title);
  const open = async () => {
    await page.locator(".shelf-toggle").click();
    await button(page, "打开《" + title + "》").click();
    await expect(editor(page)).toHaveText("旧人在等新人。");
  };
  const held: Array<() => Promise<void>> = [];
  await page.route("**/api/v1/manuscript.notes", async (route) => {
    const response = await route.fetch();
    held.push(() => route.fulfill({ response }));
  });
  await open();
  await expect.poll(() => held.length).toBe(1);
  await button(page, "返回书房").click();
  await expect(page.locator(".shelf-toggle")).toBeVisible();
  const p = await rpc(page, "book.open", { id });
  await rpc(page, "manuscript.commit", {
    id,
    revision: p.revision,
    session: "other",
    requestId: "person-change",
    steps: [
      {
        at: Date.now(),
        op: {
          type: "edit",
          chapter: p.doc.chapters[0].id,
          via: "replace",
          before: { anchor: 4, head: 6 },
          after: { anchor: 6, head: 6 },
          changes: [{ from: 4, removed: "旧人", inserted: "新人" }],
        },
      },
    ],
  });
  await open();
  await expect.poll(() => held.length).toBe(2);
  for (const release of held) {
    const received = page.waitForResponse("**/api/v1/manuscript.notes");
    await release();
    await (await received).finished();
  }
  await expect(page.locator(".cm-reference")).toHaveText(["新人"]);
  await expect(page.getByText(/跨章引用暂时不可用/)).toHaveCount(0);
});

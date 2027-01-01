import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { Methods } from "../web/src/host/protocol";

async function rpc<K extends keyof Methods>(
  page: Page,
  method: K,
  data: Methods[K][0],
): Promise<Methods[K][1]> {
  const r = await page.request.post("/api/v1/" + method, {
    headers: { "x-yanzhou": "1" },
    data,
  });
  if (!r.ok()) throw Error(await r.text());
  return (await r.json()).result;
}
const btn = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const editor = (p: Page) => p.getByRole("textbox", { name: "章节正文" });
const make = (p: Page, title: string, body: string) =>
  rpc(p, "book.create", {
    origin: "original",
    recording: true,
    details: {
      title,
      genre: "悬疑",
      goal: 0,
      cover: "ink",
      synopsis: "从渡口落笔。",
    },
    chapters: [
      { title: "第一章　归帆", body },
      { title: "第二章　渡口", body: "渡口没有人。" },
    ],
  });
const goto = async (p: Page) => {
  await p.goto("/");
  await expect(p.locator(".lake-write")).toBeVisible();
};
test("新书房仅展开当前作品，换近作、键盘续写、三套前端无损往返", async ({
  page,
}) => {
  const oldTitle = "旧卷" + test.info().repeatEachIndex;
  await make(page, oldTitle, "千帆。");
  await make(page, "汀洲", "入海。");
  await make(page, "南屏晚钟", "山🚣水");
  await goto(page);
  await expect(page.locator("h1")).toHaveText("南屏晚钟");
  await expect(page.getByText(oldTitle)).toHaveCount(0);
  await expect(page.getByText(/近七天|今日动笔|写作天数/)).toHaveCount(0);
  await btn(page, "汀洲").click();
  await expect(page.locator("h1")).toHaveText("汀洲");
  await btn(page, "南屏晚钟").click();
  await expect(page.locator("h1")).toHaveText("南屏晚钟");
  await btn(page, "切换界面").click();
  await expect(page.locator(".desk-shell")).toBeVisible();
  await btn(page, "切换界面").click();
  await expect(page.locator(".lake-compass")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.insertText("和");
  await btn(page, "切换界面").click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-interface",
    "studio",
  );
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("海");
  await expect(editor(page)).toHaveText("山🚣和海水");
  await btn(page, "切换界面").click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect(editor(page)).toHaveText("山🚣和水");
  await btn(page, "返回书房").click();
  await btn(page, "设置").click();
  await page.locator(".interface-option").filter({ hasText: "素笺" }).click();
  await expect(page.locator(".folio-home")).toBeVisible();
  await page.reload();
  await expect(page.locator(".folio-home")).toBeVisible();
  await btn(page, "切换界面").click();
  await expect(page.locator(".lake-write")).toBeVisible();
  await btn(page, "全部作品").click();
  await expect(btn(page, "打开《" + oldTitle + "》")).toBeVisible();
});

test("书房题图仅对当前作品生效，重开后可还原", async ({ page }) => {
  await make(page, "画轴乙", "老渡。");
  await make(page, "画轴甲", "落叶。");
  await goto(page);
  const image = page.locator(".lake-picture img");
  await page
    .getByLabel("选择本机题图")
    .setInputFiles("web/public/art/river.webp");
  await expect(image).toHaveAttribute("src", /^blob:/);
  await page.reload();
  await expect(image).toHaveAttribute("src", /^blob:/);
  await btn(page, "画轴乙").click();
  await expect(image).toHaveAttribute("src", "/art/moonlake.webp");
  await btn(page, "画轴甲").click();
  await btn(page, "恢复默认题图").click();
  await expect(image).toHaveAttribute("src", "/art/moonlake.webp");
});

test("创作轨迹与成长是同级页面，可重现原句、回到段落、联动曲线与日历", async ({
  page,
}) => {
  const book = await make(
    page,
    "烟水" + test.info().repeatEachIndex,
    "水上无人。",
  );
  await goto(page);
  await btn(page, "写正文").click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("#归舟：先写潮声");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.insertText("潮水从她脚边退去。");
  await btn(page, "返回书房").click();
  await page
    .locator(".lake-compass")
    .getByRole("button", { name: "创作轨迹" })
    .click();
  const nav = page.getByRole("navigation", { name: "书房导航" });
  await expect(nav.getByRole("button", { name: "创作轨迹" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.locator(".passage-text [aria-current]")).toHaveText(
    "潮水从她脚边退去。",
  );
  const earlier = page
    .locator(".event-row")
    .filter({ hasText: "归舟" })
    .first();
  await earlier.click();
  await expect(page.locator(".passage-text [aria-current]")).toContainText(
    "归舟",
  );
  await expect(page.locator(".passage-text")).not.toContainText("潮水从");
  await btn(page, "回到这段").click();
  await expect(editor(page)).toBeFocused();
  await expect(page.locator(".writing-kind")).toHaveText("思路");
  await btn(page, "返回书房").click();
  await btn(page, "成长记录").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(btn(page, "成长记录")).toHaveAttribute("aria-current", "page");
  await expect(
    page.locator(".daily-book").filter({ hasText: book.doc.details.title }),
  ).toContainText("9 字");
  await btn(page, "设置每日目标").click();
  await page.getByLabel("每日目标字数").fill("2500");
  await btn(page, "保存").click();
  await expect(page.getByLabel("每日目标进度")).toHaveAttribute("max", "2500");
  await btn(page, "30 天").click();
  const trend = page.locator(".chart-field button");
  await expect(trend).toHaveCount(30);
  const day = (await trend.first().getAttribute("aria-label"))!.split(" ")[1];
  await trend.first().click();
  await expect(
    page.locator(".growth-grid [aria-pressed=true]"),
  ).toHaveAttribute("aria-label", new RegExp(day));
  await btn(page, "回到今天").click();
  await btn(page, "切换界面").click();
  await expect(btn(page, "成长记录")).toHaveAttribute("aria-current", "page");
  await expect(page.getByLabel("每日目标进度")).toHaveAttribute("max", "2500");
});

test("从稿纸趁热发章，纯正文与 TXT 一致，平台记录独立，改思路不改变交稿版本", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const project = await make(
    page,
    "过江的人",
    "海上。 // 伏笔\n// @沈渡：怕水\n天明。",
  );
  await goto(page);
  await page.keyboard.press("Enter");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("起风了。");
  await page.keyboard.press("Control+Alt+p");
  const dialog = page.getByRole("dialog", { name: "准备发布" });
  await expect(dialog).toContainText("已略去 2 处思路");
  const proof = page.locator(".proof-paper p");
  await expect(proof).toHaveText("海上。\n天明。起风了。");
  await page.getByLabel("去掉章序").check();
  await page.getByLabel("发文排版").selectOption("indented");
  const clean = "　　海上。\n　　天明。起风了。";
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await btn(page, "复制章名").click();
  await expect.poll(clipboard).toBe("归帆");
  await btn(page, "复制正文").click();
  await expect.poll(clipboard).toBe(clean);
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    btn(page, "下载本章 TXT").click(),
  ]);
  expect(await readFile(await file.path(), "utf8")).toBe("归帆\n\n" + clean);
  await btn(page, "合并复制").click();
  await expect.poll(clipboard).toBe("归帆\n\n" + clean);
  const id = project.doc.id;
  expect((await rpc(page, "publication.list", { id })).items).toHaveLength(0);
  await page.getByLabel("发布进度").selectOption("published");
  await btn(page, "保存记录").click();
  const status = page.locator(".receipt-line span");
  await expect(status).toHaveText("已发布");
  await btn(page, "番茄小说").click();
  await expect(status).toHaveText("待发布");
  await page.getByLabel("发布进度").selectOption("planned");
  await page.getByLabel("计划发布时间").fill("2032-04-05T15:00");
  await btn(page, "保存记录").click();
  await expect(status).toHaveText("计划发布");
  await btn(page, "起点中文网").click();
  await expect(status).toHaveText("已发布");
  await expect(page.getByLabel("去掉章序")).toBeChecked();
  await expect(page.getByLabel("发文排版")).toHaveValue("indented");
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("这是私密思路。");
  await btn(page, "准备发布").click();
  await expect(dialog).toContainText("已略去 3 处思路");
  await expect(status).toHaveText("已发布");
  await expect(proof).not.toContainText("私密");
  await btn(page, "回到稿纸").click();
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.insertText("潮声。");
  await btn(page, "返回书房").click();
  await expect(page.locator(".lake-write")).toBeVisible();
  await page.reload();
  await btn(page, "章节发布").click();
  await expect(status).toHaveText("交稿内容有变动");
  await btn(page, "下一待发章").click();
  await expect(proof).toHaveText("渡口没有人。");
  await expect(status).toHaveText("待发布");
  const records = await rpc(page, "publication.list", { id });
  expect(records.items.map((r) => r.destination)).toEqual(["fanqie", "qidian"]);
  expect(JSON.stringify(records)).not.toMatch(/沈渡|天明|伏笔/);
});

test("目标网站只在点击时打开，不携带书稿。切换作品和非法地址都不会沿用旧链接", async ({
  page,
}) => {
  await make(page, "另一卷", "未发。");
  await make(page, "新稿", "秘密正文。");
  await page.addInitScript(() => {
    window.open = (url, _target, flags) => {
      document.body.dataset.link = String(url);
      document.body.dataset.options = flags;
      return null;
    };
  });
  await goto(page);
  await btn(page, "章节发布").click();
  await expect(page.locator(".proof-paper")).toContainText("秘密正文");
  await expect(page.locator("body")).not.toHaveAttribute("data-link", /.+/);
  await page.locator(".open-portal").click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-link",
    "https://write.qq.com/",
  );
  await btn(page, "番茄小说").click();
  await page.locator(".open-portal").click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-link",
    "https://fanqienovel.com/writer/zone",
  );
  await btn(page, "其他网站").click();
  const input = page.getByLabel("作家后台网址");
  for (const raw of [
    "file:///etc/hosts",
    "javascript:alert(1)",
    "https://user@host.com",
    "http://example.org",
  ]) {
    await input.fill(raw);
    await expect(page.locator(".open-portal")).toBeDisabled();
    await expect(btn(page, "保存记录")).toBeDisabled();
  }
  await input.fill("https://example.org/author?redacted=1#private");
  await btn(page, "在本机记住网址").click();
  await page.locator(".open-portal").click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-link",
    "https://example.org/author",
  );
  await expect(page.locator("body")).toHaveAttribute(
    "data-options",
    "noopener,noreferrer",
  );
  await page.reload();
  await btn(page, "章节发布").click();
  await expect(input).toHaveValue("https://example.org/author");
  await page.getByLabel("发布进度").selectOption("submitted");
  await btn(page, "保存记录").click();
  await expect(page.locator(".receipt-line span")).toHaveText("已提交");
  await btn(page, "忘记网址").click();
  await expect(page.locator(".open-portal")).toBeDisabled();
  await page.reload();
  await btn(page, "章节发布").click();
  await expect(input).toHaveValue("");
  await input.fill("https://example.org/chapters");
  await expect(page.locator(".receipt-line span")).toHaveText("已提交");
  await page.getByLabel("发布作品").selectOption({ label: "另一卷" });
  await expect(page.locator(".proof-paper")).toContainText("未发。");
  await expect(input).toHaveCount(0);
  await btn(page, "我的书房").click();
  await expect(page.locator("h1")).toHaveText("另一卷");
});

test("作者自选常用入口，重复选择会互换且保存，正文始终在中央", async ({
  page,
}) => {
  await make(page, "南屏夜航", "雾散了。");
  await goto(page);
  await btn(page, "设置").click();
  await page.getByLabel("左下入口").selectOption("page:publish");
  await page.getByLabel("右上入口").selectOption("outline");
  await expect(page.getByLabel("左上入口")).toHaveValue("person");
  await page.keyboard.press("Escape");
  await page.reload();
  const orbit = page.getByRole("navigation", { name: "继续创作" });
  await expect(orbit.locator(".at-sw")).toHaveAccessibleName("章节发布");
  await expect(orbit.locator(".at-ne")).toHaveAccessibleName("大纲");
  await expect(orbit.locator(".lake-write")).toHaveAccessibleName("写正文");
  await orbit.getByRole("button", { name: "章节发布" }).click();
  await expect(page.locator(".proof-paper p")).toHaveText("雾散了。");
  await btn(page, "设置").click();
  await btn(page, "恢复默认").click();
  await page.keyboard.press("Escape");
  await btn(page, "我的书房").click();
  await expect(orbit.locator(".at-sw")).toHaveAccessibleName("创作轨迹");
});

test("夜间启动在读到偏好前沿用暗色，进入另一个书房遵循它自己的设置", async ({
  page,
}) => {
  await goto(page);
  await btn(page, "设置").click();
  await page.getByRole("switch", { name: "夜间模式" }).click();
  const meta = page.locator('meta[name="theme-color"]');
  await expect(meta).toHaveAttribute("content", "#1b2221");
  let proceed!: () => void;
  const pause = new Promise<void>((resolve) => {
    proceed = resolve;
  });
  await page.route(
    "**/api/v1/system.boot",
    async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      json.result.workspace += "-new";
      await pause;
      await route.fulfill({ response, json });
    },
    { times: 1 },
  );
  await page.reload();
  try {
    await expect(page.locator("#boot-screen")).toHaveCSS(
      "background-color",
      "rgb(27, 34, 33)",
    );
    await expect(meta).toHaveAttribute("content", "#1b2221");
  } finally {
    proceed();
  }
  await expect(btn(page, "写正文")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "paper");
  await expect(meta).toHaveAttribute("content", "#fbfaf7");
  await page.reload();
  await expect(btn(page, "写正文")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "night");
  await expect(meta).toHaveAttribute("content", "#1b2221");
});

test("窄屏和横屏下仍可换到夜间，使用书房导航，写完后核对再回到稿纸", async ({
  page,
}) => {
  await make(
    page,
    "如果世界只剩下最后一封信我想乘船回家去看看那片海",
    "晚风。",
  );
  await goto(page);
  const nav = page.getByRole("navigation", { name: "书房导航" });
  const fits = async () =>
    expect
      .poll(() =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            [
              ...document.querySelectorAll(
                ".lake-head, .lake-page, .writer-top, .handoff",
              ),
            ].every((n) => n.scrollWidth <= n.clientWidth + 1),
        ),
      )
      .toBe(true);
  for (const [width, height] of [
    [800, 560],
    [840, 390],
    [375, 720],
    [320, 600],
  ]) {
    await page.setViewportSize({ width, height });
    await fits();
    for (const name of ["写正文", "大纲", "人物", "时间线", "创作轨迹"]) {
      await expect(
        btn(page, name).and(page.locator(".lake-compass button")),
      ).toBeInViewport({ ratio: 1 });
    }
  }
  await btn(page, "设置").click();
  await page.getByRole("switch", { name: "夜间模式" }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "night");
  for (const name of [
    "成长记录",
    "作品素材",
    "创作轨迹",
    "章节发布",
    "我的书房",
  ]) {
    const tab = nav.getByRole("button", { name });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-current", "page");
    if (name !== "我的书房")
      await expect(
        page.getByRole("heading", {
          name: new RegExp("^" + name + "(?:\\s+\\d+)?$"),
        }),
      ).toBeVisible();
    await fits();
  }
  await btn(page, "写正文").click();
  await expect(editor(page)).toBeFocused();
  await fits();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("渡口的灯灭了再开。");
  await btn(page, "准备发布").click();
  await expect(page.locator(".proof-paper p")).toHaveText("晚风。");
  await fits();
  await btn(page, "回到稿纸").click();
  await expect(editor(page)).toBeFocused();
  await expect(page.locator(".writing-kind")).toHaveText("思路");
});

test("切换独立稿纸时保留整段选区和撤销边界，键盘可切回作者的原始段落", async ({
  page,
}) => {
  await make(page, "青苔石阶", "风往西吹，雾从江上来。");
  await goto(page);
  await btn(page, "写正文").click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Shift+Home");
  const selection = () =>
    page.evaluate(() => window.getSelection()?.toString());
  await expect.poll(selection).toBe("风往西吹，雾从江上来。");
  await btn(page, "切换界面").click();
  await expect(editor(page)).toBeFocused();
  await expect.poll(selection).toBe("风往西吹，雾从江上来。");
  await page.keyboard.insertText("她醒了。");
  await expect(editor(page)).toHaveText("她醒了。");
  await btn(page, "切换界面").click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect(editor(page)).toHaveText("风往西吹，雾从江上来。");
  await expect.poll(selection).toBe("风往西吹，雾从江上来。");
});

test("草稿切换到另一章核对后能就地修改再返回上一处，纯思路章不能交稿", async ({
  page,
}) => {
  await make(page, "待渡", "// 开头暂时留白。");
  await goto(page);
  await btn(page, "写正文").click();
  await expect(editor(page)).toBeFocused();
  await btn(page, "准备发布").click();
  await expect(page.locator(".proof-paper")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(btn(page, "复制正文")).toBeDisabled();
  await expect(btn(page, "下载本章 TXT")).toBeDisabled();
  await page.getByLabel("发布进度").selectOption("published");
  await expect(btn(page, "保存记录")).toBeDisabled();
  await btn(page, "下一章").click();
  await expect(page.locator(".proof-paper p")).toHaveText("渡口没有人。");
  await expect(page.getByText(/1,000 字/)).toHaveCount(0);
  await btn(page, "回到本章修改").click();
  await expect(editor(page)).toBeFocused();
  await expect(editor(page)).toHaveText("渡口没有人。");
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("她收起了伞。");
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(editor(page)).toContainText("开头暂时留白。");
});

test("千章长篇的交稿目录按需显示，序号、章名和平台待发筛选都能直达", async ({
  page,
}) => {
  const book = await rpc(page, "book.create", {
    details: {
      title: "江海行",
      genre: "长篇",
      goal: 0,
      synopsis: "",
      cover: "ink",
    },
    origin: "original",
    recording: false,
    chapters: Array.from({ length: 1000 }, (_, i) => ({
      title: i === 445 ? "第八卷　再过渡口" : "海上长篇·" + (i + 1),
      body: "稿件" + (i + 1),
    })),
  });
  await rpc(page, "manuscript.commit", {
    id: book.doc.id,
    revision: book.revision,
    session: "long",
    requestId: "last",
    steps: [
      {
        at: Date.now(),
        op: { type: "visit", chapter: book.doc.chapters[999].id },
      },
    ],
  });
  await goto(page);
  await btn(page, "写正文").click();
  await expect(editor(page)).toHaveText("稿件1000");
  await btn(page, "准备发布").click();
  const proof = page.locator(".proof-paper p");
  await expect(proof).toHaveText("稿件1000");
  const trigger = btn(page, "发布章节");
  await trigger.click();
  const lookup = page.getByLabel("查找发布章节");
  await expect(lookup).toBeFocused();
  const menu = page.getByRole("list", { name: "发布章节列表" });
  await expect(menu.locator(".chapter-row.current")).toBeInViewport();
  expect(await menu.locator(".chapter-row").count()).toBeLessThan(40);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Home");
  await expect(menu.locator('[aria-posinset="1"] button')).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(proof).toHaveText("稿件1000");
  await trigger.click();
  await lookup.fill("446");
  await page.keyboard.press("Enter");
  await expect(proof).toHaveText("稿件446");
  await page.getByLabel("发布进度").selectOption("published");
  await btn(page, "保存记录").click();
  await expect(page.locator(".receipt-line span")).toHaveText("已发布");
  await trigger.click();
  await lookup.fill("再过渡口");
  await expect(menu.locator(".chapter-row")).toHaveCount(1);
  await page.getByLabel("只看待发").check();
  await expect(menu).toHaveCount(0);
  await lookup.fill("");
  await expect(menu.locator(".chapter-row").first()).toHaveAttribute(
    "aria-setsize",
    "999",
  );
  await btn(page, "番茄小说").click();
  await expect(lookup).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 720 });
  await trigger.click();
  await page.getByLabel("只看待发").check();
  await lookup.fill("再过渡口");
  await expect(menu.locator("button")).toBeInViewport();
  await menu.locator("button").click();
  await expect(page.locator(".receipt-line span")).toHaveText("待发布");
  await btn(page, "回到稿纸").click();
  await expect(editor(page)).toHaveText("稿件1000");
});
test("没有打开作品时也能在空书房设计搭档，重开和新稿继承个人选择", async ({
  page,
}) => {
  await page.route("**/api/v1/book.list", (route) =>
    route.fulfill({ json: { result: [] } }),
  );
  await goto(page);
  await btn(page, "小鹭写作助手").click();
  await page
    .locator(".ask textarea")
    .fill("变成一只小白兔，叫你月饼。我打字时你就翻书。");
  await page.locator(".ask textarea").press("Enter");
  await expect(page.locator(".try-on")).toContainText("月饼");
  await btn(page, "换上").click();
  await btn(page, "收起月饼").click();
  await page.reload();
  await expect(btn(page, "月饼写作助手")).toBeVisible();
  await btn(page, "写正文").click();
  await expect(editor(page)).toBeFocused();
  await expect(btn(page, "月饼写作助手")).toBeVisible();
});

test("发布工具慢加载时可继续写，重开后使用最新保存的正文", async ({ page }) => {
  await make(page, "渡口慢加载", "江南。");
  let loads = 0;
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/assets/Publication-*.js", async (route) => {
    loads++;
    await waiting;
    await route.continue();
  });
  await goto(page);
  await btn(page, "写正文").click();
  await expect(editor(page)).toBeFocused();
  expect(loads).toBe(0);
  await page.keyboard.press("Control+Alt+p");
  await expect(page.getByText("正在读取章节…")).toBeVisible();
  await expect.poll(() => loads).toBe(1);
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("潮声。 // 不交稿");
  await page.keyboard.press("Control+Alt+p");
  await expect(page.getByText("正在读取章节…")).toBeVisible();
  release();
  await expect(page.locator(".proof-paper p")).toHaveText("江南。潮声。");
  await page.keyboard.press("Escape");
  await btn(page, "返回书房").click();
  await btn(page, "章节发布").click();
  await expect(page.locator(".proof-paper p")).toHaveText("江南。潮声。");
  expect(loads).toBe(1);
});

test("助手和发布工具载入失败不会让稿纸消失，重试后可继续交稿", async ({
  page,
}) => {
  await make(page, "仍在写", "江水。");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/assets/Assistant-*.js", (route) => route.abort());
  await page.route("**/assets/Publication-*.js", (route) => route.abort());
  await goto(page);
  const warning = page
    .getByRole("alert")
    .filter({ hasText: "写作助手未能加载" });
  await expect(warning).toBeVisible();
  await page.unroute("**/assets/Assistant-*.js");
  await warning.getByRole("button", { name: "关闭" }).click();
  await btn(page, "写正文").click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("潮起。");
  await page.keyboard.press("Control+Alt+p");
  await expect(page.getByText(/发布工具暂时无法打开/)).toBeVisible();
  await page.unroute("**/assets/Publication-*.js");
  await page.keyboard.press("Escape");
  await expect(editor(page)).toHaveText("江水。潮起。");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+Alt+p");
  await btn(page, "重新加载发布工具").click();
  await expect(page.locator(".proof-paper p")).toHaveText("江水。潮起。");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Alt+a");
  await warning.getByRole("button", { name: "重试" }).click();
  await expect(btn(page, "收起小鹭")).toBeVisible();
  expect(errors).toEqual([]);
});

test("助手跟随实际接口装配，重命名供应模块不影响对话，缺少接口时正文照常保存", async ({
  page,
}) => {
  const project = await make(page, "互换供应模块", "木船。");
  let complete = true;
  await page.route("**/api/v1/system.boot", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    const assistant = data.result.plan.modules.find(
      (m: { id: string }) => m.id === "assistant",
    );
    assistant.id = "another.provider";
    if (!complete)
      assistant.methods = assistant.methods.filter(
        (method: string) => method !== "assistant.search",
      );
    await route.fulfill({ response, json: data });
  });
  await goto(page);
  await btn(page, "小鹭写作助手").click();
  await expect(page.locator(".ask textarea")).toBeVisible();
  await btn(page, "收起小鹭").click();
  complete = false;
  await page.reload();
  await expect(btn(page, "写正文")).toBeVisible();
  await btn(page, "写正文").click();
  await expect(editor(page)).toBeFocused();
  await expect(btn(page, "小鹭写作助手")).toHaveCount(0);
  await page.keyboard.press("Alt+a");
  const failure = page.getByRole("alert");
  await expect(failure).toContainText("未提供完整的写作助手接口");
  await failure.getByRole("button", { name: "关闭" }).click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("顺流而下。");
  await btn(page, "返回书房").click();
  const saved = await rpc(page, "book.open", { id: project.doc.id });
  const { body } = await rpc(page, "chapter.read", {
    id: saved.doc.id,
    revision: saved.revision,
    chapter: saved.doc.active,
  });
  expect(body).toBe("木船。顺流而下。");
});

import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { Methods } from "../web/src/host/protocol";

import { resumeWriting } from "./preferences";
test.beforeEach(resumeWriting);
const btn = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true }).first();
const editor = (p: Page) => p.getByRole("textbox", { name: "章节正文" });
const save = async (p: Page) => {
  await p.keyboard.press("Control+s");
  await expect(p.locator(".save-indicator")).toHaveText("已保存到本机");
};
const data = async <K extends keyof Methods>(
  p: Page,
  k: K,
  value: Methods[K][0],
) => {
  const r = await p.request.post("/api/v1/" + k, {
    headers: { "x-yanzhou": "1" },
    data: value,
  });
  expect(r.ok()).toBeTruthy();
  return (await r.json()).result as Methods[K][1];
};
const settings = async (p: Page) => {
  await btn(p, "更多写作选项").click();
  await p.getByRole("menuitem", { name: "设置", exact: true }).click();
};
const blank = async (page: Page) => {
  await page.goto("/");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+Shift+n");
  await expect(page.locator(".fresh")).toBeVisible();
  await expect(editor(page)).toBeFocused();
};
test("回车连写思路，空思路一键回正文，段中换行不会把后半句藏起来", async ({
  page,
}) => {
  await blank(page);
  const type = (s: string) => page.keyboard.insertText(s);
  const key = (k: string) => page.keyboard.press(k);
  await type("船到渡口。");
  await key("Enter");
  await type("这场雨要更大。");
  await key("Enter");
  await type("#起雾：看不清船。");
  await key("Enter");
  await expect(page.locator(".empty-thought")).toHaveCount(1);
  await key("Shift+Enter");
  await type("风声很大。");
  await expect(page.locator(".cm-note-line")).toHaveText([
    "这场雨要更大。",
    "#起雾：看不清船。",
  ]);
  await expect(editor(page)).not.toContainText("//");
  await key("ArrowLeft");
  await key("ArrowLeft");
  await key("Enter");
  await expect(page.locator(".cm-line").last()).toHaveText("大。");
  await expect(page.locator(".cm-note-line")).toHaveCount(2);
  await key("Control+Shift+p");
  await expect(page.locator(".clean-sheet .cm-line")).toHaveText([
    "船到渡口。",
    "风声很",
    "大。",
  ]);
  await key("Escape");
  await key("Control+End");
  await key("Enter");
  await type("准备收尾");
  await save(page);
  await page.reload();
  await expect(editor(page)).toBeFocused();
  await type("。");
  await expect(page.locator(".cm-note-line").last()).toHaveText("准备收尾。");
  await key("Home");
  await type("想");
  await expect(page.locator(".cm-note-line").last()).toHaveText("想准备收尾。");
  await key("Home");
  await key("Backspace");
  await expect(page.locator(".cm-note-line")).toHaveCount(2);
  await expect(page.locator(".cm-line").last()).toHaveText("想准备收尾。");
});
test("可切换连续写正文，改键冲突有提示，保存后可在稿纸上引用人物", async ({
  page,
}) => {
  await blank(page);
  await page.keyboard.insertText("推门。");
  await settings(page);
  await btn(page, "接着写").click();
  await page.locator(".settings-dialog .tabs").getByText("快捷键").click();
  await btn(page, "更改引用人物快捷键").click();
  await page.keyboard.press("Control+j");
  await expect(page.getByRole("alert")).toContainText("另起一段思路");
  await page.keyboard.press("Alt+9");
  await expect(btn(page, "更改引用人物快捷键")).toHaveText("Alt 9");
  await btn(page, "更改另起一段思路快捷键").click();
  await page.keyboard.press("Alt+q");
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("走进来的是谁？");
  await expect(page.locator(".cm-note-line")).toHaveCount(0);
  await page.keyboard.press("Alt+q");
  await page.keyboard.insertText("@苏白：住在小楼里。");
  await expect(page.locator(".cm-note-line")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("原来是");
  await save(page);
  await page.reload();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Alt+9");
  await expect(
    page.getByRole("option").filter({ hasText: "苏白" }),
  ).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.locator(".cm-line").last()).toHaveText("原来是苏白");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("她抬了抬手。");
  await expect(page.locator(".cm-note-line")).toHaveCount(1);
  await page.keyboard.press("Alt+m");
  await expect(page.getByLabel("筛选素材与注释")).toBeFocused();
  await page.keyboard.press("Alt+9");
  await expect(btn(page, "人物")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Alt+m");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Alt+h");
  await expect(page.locator(".event-cite")).toContainText("引用人物 · 苏白");
});
test("选词查素材，输入法和方向键不碰正文，回到落笔处保留选区", async ({
  page,
}) => {
  await blank(page);
  const key = (k: string) => page.keyboard.press(k);
  const type = (text: string) => page.keyboard.insertText(text);
  const filter = page.getByLabel("筛选素材与注释");
  await type("雨落满江。");
  await key("Enter");
  await type("#潮生：渡口初见沈砚");
  await key("Enter");
  await type("@沈砚：害怕涉水");
  await key("Shift+Enter");
  await type("她想起沈砚");
  await key("Shift+ArrowLeft");
  await key("Shift+ArrowLeft");
  await key("Alt+m");
  await expect(filter).toBeFocused();
  await expect(filter).toHaveValue("沈砚");
  await type("临时查询");
  await expect(filter).toHaveValue("临时查询");
  await expect(editor(page)).not.toContainText("临时查询");
  await key("Escape");
  await expect(editor(page)).toBeFocused();
  await key("Alt+m");
  await expect(filter).toHaveValue("沈砚");
  await filter.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(filter).toBeFocused();
  await key("Alt+2");
  await expect(btn(page, "大纲")).toHaveAttribute("aria-pressed", "true");
  await expect(filter).toBeFocused();
  await key("ArrowDown");
  await expect(page.locator("[data-picked]")).toContainText("潮生");
  await key("Enter");
  await expect(editor(page)).toBeFocused();
  await expect(page.locator(".writing-kind")).toHaveText("思路");
  await key("Alt+ArrowLeft");
  await expect(editor(page)).toBeFocused();
  await type("那个人");
  await expect(page.locator(".cm-line").last()).toHaveText("她想起那个人");
  await save(page);
  await key("Alt+h");
  await expect(page.locator(".event-read")).toContainText("查阅大纲 · 潮生");
  await expect(page.locator(".timeline")).not.toContainText("临时查询");
});
test("按段看跨批输入和大纲查阅，允许从回放定位，导出时私有资料单独选择", async ({
  page,
}) => {
  await blank(page);
  await page.keyboard.type("time");
  await save(page);
  await page.keyboard.type("line");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("#芦花渡：过了子夜才开船");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.insertText("站在岸边。");
  await save(page);
  await page.keyboard.press("Alt+m");
  await btn(page, "大纲").click();
  await page
    .locator(".inline-list button")
    .filter({ hasText: "芦花渡" })
    .click();
  await btn(page, "回到落笔处").click();
  await save(page);
  await page.keyboard.press("Alt+h");
  await expect(page.getByLabel("筛选轨迹")).toHaveValue("flow");
  await expect(page.locator(".event-edit")).toHaveCount(2);
  await expect(page.locator(".event-edit").last()).toContainText("timeline");
  await expect(page.locator(".event-read")).toContainText("查阅大纲 · 芦花渡");
  await expect(page.locator(".event-read")).toContainText("第 2 段");
  await expect(page.locator(".event-return")).toHaveCount(1);
  await page.locator(".event-read").click();
  await expect(page.locator(".replay-content mark")).toHaveText(
    "#芦花渡：过了子夜才开船",
  );
  await expect(page.locator(".replay-content")).not.toContainText("//");
  await btn(page, "回到这段").click();
  await expect(page.locator(".writing-kind")).toHaveText("思路");
  await page.keyboard.press("Alt+h");
  const dump = async (privateData: boolean) => {
    await btn(page, "导出创作轨迹").click();
    if (privateData)
      await page.getByRole("checkbox", { name: /包含随文注释/ }).check();
    const [d] = await Promise.all([
      page.waitForEvent("download"),
      btn(page, "导出 JSONL").click(),
    ]);
    return readFile(await d.path(), "utf8");
  };
  const clean = await dump(false);
  expect(clean).not.toContain("芦花渡");
  expect(clean).toContain("manuscript.write");
  const full = await dump(true);
  expect(full).toContain("芦花渡");
  expect(full).toContain("outline.read");
  expect(full).not.toContain("input.type");
});
test("成长统计只累计新增手写正文，独立暂停、清除和再次开启", async ({
  page,
}) => {
  await blank(page);
  const base = await data(page, "growth.summary", {});
  await page.keyboard.insertText("纸上四字");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("只给自己看的话");
  await page.keyboard.press("Shift+Enter");
  await editor(page).evaluate((el) => {
    const d = new DataTransfer();
    d.setData("text/plain", "粘贴段落");
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: d,
      }),
    );
  });
  await save(page);
  const a = await data(page, "growth.summary", {});
  expect(a.total - base.total).toBe(4);
  await page.locator(".today-written").click();
  await expect(
    page.locator(".growth-grid [aria-pressed=true]"),
  ).toHaveAttribute("aria-label", new RegExp(a.today));
  await page.getByRole("switch", { name: "记录每日字数" }).click();
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("半句");
  await save(page);
  expect((await data(page, "growth.summary", {})).total).toBe(a.total);
  await btn(page, "返回书房").click();
  await btn(page, "成长记录").click();
  await btn(page, "清除成长记录").click();
  await btn(page, "清除记录").click();
  await expect
    .poll(async () => (await data(page, "growth.summary", {})).total)
    .toBe(0);
  await btn(page, "成长记录").click();
  await page.getByRole("switch", { name: "记录每日字数" }).click();
  await expect
    .poll(async () => (await data(page, "growth.summary", {})).enabled)
    .toBe(true);
  await page.keyboard.press("Escape");
  await btn(page, "写正文").click();
  await expect(editor(page)).toContainText("粘贴段落半句");
});
test("书桌只展示两部近作，能在同一处打开人物和时间线，旧作按需展开", async ({
  page,
}) => {
  for (const title of ["旧日记", "去海边", "迟来的信"]) {
    await data(page, "book.create", {
      details: {
        title,
        genre: "乡土",
        cover: "ink",
        goal: 0,
        synopsis: "三十年后，信又回到手里。",
      },
      recording: true,
      origin: "original",
      chapters: [
        {
          title: "雪夜",
          body: "风停。\n// @苏白：信使。\n// ~立冬：收到回信。",
        },
      ],
    });
  }
  await page.goto("/");
  await expect(editor(page)).toBeFocused();
  await btn(page, "返回书房").click();
  await expect(page.locator(".desk-recent button")).toHaveText([
    "迟来的信",
    "去海边",
  ]);
  await expect(page.locator(".book-tile")).toHaveCount(0);
  await expect(page.locator(".leaf-synopsis")).toHaveText(
    "三十年后，信又回到手里。",
  );
  await expect(btn(page, "时间线")).toContainText("立冬");
  await btn(page, "去海边").click();
  await expect(page.locator(".book-leaf h1")).toHaveText("去海边");
  await btn(page, "人物").click();
  await expect(page.locator(".book-crumb")).toContainText("去海边");
  await expect(page.locator(".inline-list")).toContainText("苏白");
  await expect(page.locator(".inline-list")).not.toContainText("立冬");
  await btn(page, "返回书房").click();
  await btn(page, "时间线").click();
  await expect(page.locator(".inline-list")).toContainText("收到回信");
  await btn(page, "返回书房").click();
  await page.locator(".shelf-toggle").click();
  await expect(btn(page, "打开《旧日记》")).toBeVisible();
  await btn(page, "打开《旧日记》").click();
  await expect(page.locator(".book-crumb")).toHaveText("旧日记");
});
test("小鹭拖放后可唤回，专注、通读自动隐藏，窄屏和切换前端后可用", async ({
  page,
}) => {
  await blank(page);
  const pet = btn(page, "小鹭写作助手");
  const box = (await pet.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(130, 220, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator(".assistant-window")).toHaveCount(0);
  expect((await pet.boundingBox())!.x).toBeLessThan(150);
  await page.keyboard.press("Control+Shift+f");
  await expect(pet).not.toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pet).toBeVisible();
  await page.keyboard.press("Control+Shift+p");
  await expect(pet).not.toBeVisible();
  await page.keyboard.press("Escape");
  await btn(page, "切换界面").click();
  await page.setViewportSize({ width: 360, height: 760 });
  await pet.click();
  await expect(
    page.getByRole("complementary", { name: "小鹭对话" }),
  ).toBeInViewport();
  await btn(page, "连接写作模型").click();
  await page.getByRole("switch", { name: "显示小鹭" }).click();
  await page.keyboard.press("Escape");
  await btn(page, "收起小鹭").click();
  await expect(pet).not.toBeVisible();
  await page.keyboard.press("Alt+a");
  await expect(btn(page, "连接写作模型")).toBeVisible();
});
test("取消引用不会污染文稿，整片切换思路时已有的思路不重复标记", async ({
  page,
}) => {
  await blank(page);
  await page.keyboard.insertText("白鹭飞过。");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("@小青：撑船人。");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.insertText("岸边站着");
  await page.keyboard.press("Alt+1");
  await expect(
    page.getByRole("option").filter({ hasText: "小青" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".cm-line").last()).toHaveText("岸边站着");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+/");
  await expect(page.locator(".cm-note-line")).toHaveCount(3);
  await expect(editor(page)).not.toContainText("//");
  await page.keyboard.press("Control+/");
  await expect(page.locator(".cm-note-line")).toHaveCount(0);
  await expect(page.locator(".cm-line")).toHaveText([
    "白鹭飞过。",
    "@小青：撑船人。",
    "岸边站着",
  ]);
});
test("选中的人名就地变成下一行人物思路，空目录也不会在正文留下标记", async ({
  page,
}) => {
  await blank(page);
  await page.keyboard.insertText("来人是沈砚");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Alt+1");
  await expect(page.locator(".cm-line")).toHaveText(["来人是沈砚", "@沈砚："]);
  await page.keyboard.press("Control+z");
  await expect(page.locator(".cm-line")).toHaveText(["来人是沈砚"]);
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Alt+1");
  await expect(page.locator(".cm-note-line")).toHaveText("@");
  await page.keyboard.insertText("沈砚：怕水");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.insertText("无人知晓。");
  await page.keyboard.press("Control+Shift+p");
  await expect(page.locator(".clean-sheet .cm-line")).toHaveText([
    "来人是沈砚",
    "无人知晓。",
  ]);
});
test("成长日历可以按过去的日期查看两部作品的进度", async ({ page }) => {
  const growth = await data(page, "growth.summary", {});
  const prior = Date.parse(growth.today) - 4 * 86400000;
  const day = new Date(prior).toISOString().slice(0, 10);
  const at = new Date(day + "T12:30:00").valueOf();
  for (const [title, s] of [
    ["云间", "甲乙丙"],
    ["海面", "风起"],
  ]) {
    const p = await data(page, "book.create", {
      details: { title, genre: "奇幻", cover: "ink", goal: 0, synopsis: "" },
      origin: "original",
      recording: true,
      chapters: [{ title: "初见", body: "" }],
    });
    await data(page, "manuscript.commit", {
      id: p.doc.id,
      revision: p.revision,
      session: "daily",
      requestId: "initial",
      steps: [
        {
          at,
          op: {
            type: "edit",
            chapter: p.doc.active,
            via: "typing",
            changes: [{ from: 0, removed: "", inserted: s }],
            before: { head: 0, anchor: 0 },
            after: { head: s.length, anchor: s.length },
          },
        },
      ],
    });
  }
  await page.goto("/");
  await expect(editor(page)).toBeFocused();
  await btn(page, "返回书房").click();
  await btn(page, "成长记录").click();
  if (day.slice(0, 7) !== growth.today.slice(0, 7))
    await btn(page, "上个月").click();
  await btn(page, day + " · 5 字").click();
  await expect(page.locator(".daily-book")).toHaveText([
    "云间3 字",
    "海面2 字",
  ]);
  await btn(page, "回到今天").click();
  await expect(page.locator(".day-report")).toContainText("今天");
});
test("混合段落在稿纸中复制粘贴仍保留思路，外部文字不含内部标记", async ({
  page,
}) => {
  await blank(page);
  await page.keyboard.insertText("这是正文。");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("只留在草稿里。");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.insertText("第二句。");
  await page.keyboard.press("Control+a");
  const plain = await editor(page).evaluate((el) => {
    const clip = new DataTransfer();
    // A native menu may have focus while the editor still owns the copy.
    Object.defineProperty(document, "hasFocus", {
      value: () => false,
      configurable: true,
    });
    try {
      el.dispatchEvent(
        new ClipboardEvent("copy", {
          bubbles: true,
          cancelable: true,
          clipboardData: clip,
        }),
      );
    } finally {
      Reflect.deleteProperty(document, "hasFocus");
    }
    (el as HTMLElement & { passage?: DataTransfer }).passage = clip;
    return clip.getData("text/plain");
  });
  expect(plain).toBe("这是正文。\n只留在草稿里。\n第二句。");
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Shift+Enter");
  await editor(page).evaluate((el) => {
    const clip = (el as HTMLElement & { passage?: DataTransfer }).passage;
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: clip,
      }),
    );
  });
  await expect(page.locator(".cm-note-line")).toHaveCount(2);
  await page.keyboard.press("Control+Shift+p");
  await expect(page.locator(".clean-sheet .cm-line")).toHaveText([
    "这是正文。",
    "第二句。",
    "这是正文。",
    "第二句。",
  ]);
});
test("删掉思路前的句号仍保护私有文字，正文开头的退格不会把整段藏起来", async ({
  page,
}) => {
  await blank(page);
  await page.keyboard.insertText("岸边。// 暂时不告诉读者");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.insertText("江心。");
  await page.keyboard.press("Home");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Delete");
  await expect(editor(page)).not.toContainText("//");
  await page.keyboard.press("Control+Shift+p");
  await expect(page.locator(".clean-sheet .cm-line")).toHaveText([
    "岸边",
    "江心。",
  ]);
});
test("从书房直达排在首批以外的人物和时间线，保留上下文且不铺开全书", async ({
  page,
}) => {
  const lines = Array.from(
    { length: 170 },
    (_, i) => "// @渡客" + i + "：特征" + i + "\n// ~旧历" + i + "：事件" + i,
  );
  await data(page, "book.create", {
    details: {
      title: "百舟渡",
      genre: "悬疑",
      cover: "ink",
      goal: 0,
      synopsis: "",
    },
    recording: true,
    origin: "original",
    chapters: [{ title: "码头", body: lines.join("\n") }],
  });
  await page.goto("/");
  await expect(editor(page)).toBeFocused();
  await btn(page, "返回书房").click();
  await expect(btn(page, "人物")).toContainText("渡客169");
  await btn(page, "人物").click();
  const hit = page.locator("[data-recent]");
  await expect(hit).toContainText("特征169");
  await expect(hit).toBeInViewport();
  expect(await page.locator(".inline-list button").count()).toBeLessThan(65);
  await btn(page, "查看前面的条目").click();
  await expect(page.locator(".inline-list")).toContainText("渡客125");
  await btn(page, "返回书房").click();
  await expect(btn(page, "时间线")).toContainText("旧历169");
  await btn(page, "时间线").click();
  await expect(hit).toContainText("事件169");
  await expect(hit).toBeInViewport();
  await expect(page.locator(".time-entry")).toHaveCount(5);
  const filter = page.getByLabel("筛选素材与注释");
  await page.keyboard.press("Alt+m");
  await expect(filter).toBeFocused();
  await page.keyboard.press("Alt+4");
  await page.keyboard.press("ArrowUp");
  await expect(page.locator("[data-picked]")).toContainText("事件59");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("[data-picked]")).toContainText("事件60");
  await expect(page.locator("[data-picked]")).toBeInViewport();
  await expect(filter).toBeFocused();
  await expect(filter).toBeInViewport();
  await expect(page.locator(".time-entry")).toHaveCount(120);
  await page.keyboard.press("ArrowUp");
  await expect(page.locator("[data-picked]")).toContainText("事件59");
});
test("边参考早期版本边写时，自动保存保留已翻到的轨迹，筛选后只显示匹配数", async ({
  page,
}) => {
  const p = await data(page, "book.create", {
    details: {
      title: "旧港",
      genre: "悬疑",
      cover: "ink",
      goal: 0,
      synopsis: "",
    },
    origin: "original",
    recording: true,
    chapters: [{ title: "桥边", body: "落潮。" }],
  });
  await data(page, "manuscript.commit", {
    id: p.doc.id,
    revision: p.revision,
    session: "older",
    requestId: "marks",
    steps: Array.from({ length: 136 }, (_, i) => ({
      at: Date.now() - 200000 + i,
      op: {
        type: "checkpoint" as const,
        chapter: p.doc.active,
        label: "潮水第" + i + "次",
      },
    })),
  });
  await page.goto("/");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Alt+h");
  await btn(page, "查看更早的轨迹").click();
  const old = page.locator(".event-row").filter({ hasText: "潮水第3次" });
  await old.scrollIntoViewIfNeeded();
  await expect(old).toBeInViewport();
  await editor(page).focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("船来了。");
  await save(page);
  await expect(page.locator(".event-edit").first()).toContainText("船来了");
  await expect(old).toBeInViewport();
  await expect(page.locator(".event-checkpoint")).toHaveCount(136);
  const filter = page.getByLabel("筛选轨迹");
  await filter.selectOption("writing");
  await expect(page.locator(".timeline-tools")).toContainText("共 1 条");
  await expect(old).toHaveCount(0);
  await filter.selectOption("thinking");
  await expect(page.locator(".timeline-tools")).toContainText("共 0 条");
  await filter.selectOption("flow");
  await expect(page.locator(".event-row")).toHaveCount(120);
});
test("返回书房正在刷新时按新建，不会吞掉作者紧接着的快捷键", async ({
  page,
}) => {
  await blank(page);
  let release!: () => void;
  const barrier = new Promise<void>((yes) => (release = yes));
  await page.route("**/api/v1/book.list", async (route) => {
    await barrier;
    await route.continue();
  });
  await btn(page, "返回书房").click();
  await page.keyboard.press("Control+Alt+n");
  release();
  await expect(
    page.getByRole("switch", { name: "保留创作轨迹" }),
  ).toBeVisible();
});
test("训练预览按段保留改定的文字，查阅与思路逐项授权，逐次模式仍可用", async ({
  page,
}) => {
  await blank(page);
  await page.keyboard.type("bo");
  await save(page);
  await page.keyboard.type("at");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("#芦花渡：月落才开船");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.insertText("她在等。");
  await page.keyboard.press("Alt+m");
  await btn(page, "大纲").click();
  await page
    .locator(".inline-list button")
    .filter({ hasText: "芦花渡" })
    .click();
  await btn(page, "回到落笔处").click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("她");
  await page.keyboard.insertText("又等了三年。");
  await save(page);
  const open = async () => {
    await btn(page, "更多写作选项").click();
    await page.getByRole("menuitem", { name: "导出", exact: true }).click();
    await page.getByRole("button", { name: /JSONL.*训练候选/ }).click();
  };
  await open();
  const report = page.locator(".sample-report");
  await expect(btn(page, "按段合并")).toHaveAttribute("aria-pressed", "true");
  await expect(report).toContainText("3 条候选");
  await expect(report).toContainText("boat");
  await expect(report).not.toContainText("原稿第");
  await expect(report).not.toContainText("芦花渡");
  await btn(page, "逐次编辑").click();
  await expect(report).toContainText("7 条候选");
  await btn(page, "按段合并").click();
  await page.getByLabel("附上此前查阅、引用的资料名称和位置").check();
  await expect(report).toContainText("查阅「芦花渡」");
  await expect(report).not.toContainText("月落才开船");
  await page.getByRole("checkbox", { name: /包含随文注释/ }).check();
  await expect(report).toContainText("4 条候选");
  await expect(report).toContainText("原稿第 3 段 · 正文第 2 段");
  await expect(report).toContainText("月落才开船");
  await expect(report).toContainText("查阅「芦花渡」");
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    btn(page, "导出候选样本").click(),
  ]);
  const rows = (await readFile(await file.path(), "utf8"))
    .trim()
    .split("\n")
    .map((row) => JSON.parse(row));
  expect(rows).toHaveLength(4);
  expect(rows[0]).toMatchObject({
    kind: "edit",
    span: { steps: 4 },
    changes: [{ inserted: "boat" }],
  });
  expect(rows[1]).toMatchObject({
    kind: "reflection",
    content: "#芦花渡：月落才开船",
  });
  expect(rows[2].span.thoughts).toEqual([rows[1].seq]);
  expect(rows[3]).toMatchObject({
    kind: "edit",
    span: { steps: 2 },
    changes: [{ inserted: "她又等了三年。" }],
  });
  expect(rows[3].span.consultations).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        category: "outline",
        label: "芦花渡",
        line: 2,
      }),
    ]),
  );
});

import { expect, test, type Page } from "@playwright/test";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const paper = (page: Page) => page.getByRole("textbox", { name: "章节正文" });
const body = "渡船迟迟没有来。\n我沿着他指的方向望去。";
async function home(page: Page) {
  const result = await page.request.post("/api/v1/book.create", {
    headers: { "x-yanzhou": "1" },
    data: {
      details: {
        title: "渡月记",
        genre: "奇幻",
        cover: "ink",
        goal: 150000,
        synopsis: "只在大雾时开船。",
      },
      recording: true,
      origin: "original",
      chapters: [{ title: "第一章 白鹭洲", body }],
    },
  });
  expect(result.ok()).toBeTruthy();
  const id = (await result.json()).result.doc.id as string;
  await page.goto("/");
  await expect(page.locator(".lake-cover-copy h1")).toHaveText("渡月记");
  return id;
}

// Sample the actual moving DOM. A timeout, screenshot-only overlay, jump
// cut, or invalid radial mask will fail independently of transition speed.
function observe(page: Page) {
  return page.evaluate(async () => {
    const shell = document.querySelector<HTMLElement>(".on-lake")!;
    const cover = shell.querySelector<HTMLImageElement>(".lake-picture img")!;
    const compass = shell.querySelector<HTMLElement>(".lake-compass")!;
    const first = cover.getBoundingClientRect();
    const last = compass.getBoundingClientRect();
    const leaf = shell.querySelector<HTMLElement>(".lake-action-leaf")!;
    const prepared = getComputedStyle(leaf).maskImage;
    const source = cover.src;
    const frames: number[][] = [];
    let masked = true,
      fixed = true,
      focused = false;
    let editor: Element | null = null;
    const start = performance.now();
    while (shell.isConnected && performance.now() - start < 3500) {
      if (shell.dataset.entry === "parting") {
        const current = document.querySelector(".cm-content");
        editor ??= current;
        const a = cover.getBoundingClientRect();
        const b = compass.getBoundingClientRect();
        masked &&=
          prepared.includes("radial-gradient") &&
          getComputedStyle(leaf).maskImage === prepared &&
          !leaf.contains(compass);
        fixed &&=
          shell.inert &&
          shell.getAttribute("aria-hidden") === "true" &&
          current !== null &&
          current === editor &&
          cover.src === source &&
          cover.isConnected &&
          compass.isConnected &&
          a.width === first.width;
        if (!frames.length) focused = current === document.activeElement;
        frames.push([a.x - first.x, a.y - first.y, b.x - last.x, b.y - last.y]);
      }
      await new Promise(requestAnimationFrame);
    }
    return {
      frames,
      masked,
      fixed,
      focused,
      done: !shell.isConnected,
      sameEditor: !!editor && editor === document.querySelector(".cm-content"),
    };
  });
}

for (const [width, height, mode] of [
  [1366, 768, "鼠标"],
  [568, 320, "横屏"],
  [390, 844, "竖屏"],
  [820, 1180, "键盘"],
] as const) {
  test.describe(mode, () => {
    test.use({
      viewport: { width, height },
      hasTouch: mode === "横屏" || mode === "竖屏",
      reducedMotion: "no-preference",
    });
    test("书房与稿纸沿封面弧线分开，正文已可编辑", async ({ page }) => {
      await home(page);
      if (mode === "竖屏") {
        await page
          .getByLabel("选择本机题图")
          .setInputFiles("web/public/art/river.webp");
        await expect(page.locator(".lake-picture img")).toHaveAttribute(
          "src",
          /^blob:/,
        );
        await button(page, "设置").click();
        await page.getByRole("switch", { name: "夜间模式" }).click();
        await page.keyboard.press("Escape");
      }
      const write = button(page, "写正文");
      await expect(write).toBeInViewport({ ratio: 1 });
      await expect(button(page, "全部作品").first()).toBeInViewport({
        ratio: 1,
      });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          document
            .getAnimations()
            .filter(
              (a) =>
                a instanceof CSSAnimation &&
                ["lake-copy-in", "place-orbit"].includes(a.animationName),
            )
            .map((a) => a.finished),
        );
      });
      const [report] = await Promise.all([
        observe(page),
        mode === "键盘"
          ? page.keyboard.press("Enter")
          : mode === "鼠标"
            ? write.click()
            : write.tap(),
      ]);
      const { frames, ...checks } = report;
      expect(checks).toEqual({
        masked: true,
        fixed: true,
        focused: true,
        done: true,
        sameEditor: true,
      });
      expect(frames.length).toBeGreaterThan(2);
      const x = width > height ? 0 : 1;
      const span = x === 0 ? width : height;
      expect(
        frames.some(
          (frame) =>
            frame[x] < -span * 0.1 &&
            frame[x + 2] > span * 0.1 &&
            frame[x + 2] < span * 0.59,
        ),
      ).toBeTruthy();
      expect(
        frames.every(
          (frame) => Math.abs(frame[1 - x]) < 1 && Math.abs(frame[3 - x]) < 1,
        ),
      ).toBeTruthy();
      await expect(paper(page)).toBeFocused();
      await expect(paper(page)).toContainText("渡船迟迟没有来。");
      await expect(page.locator(".lake-shell")).toHaveCount(0);
    });
  });
}

for (const touch of [false, true]) {
  test.describe(touch ? "触屏空闲" : "指向写正文", () => {
    test.use({ hasTouch: touch, reducedMotion: "no-preference" });
    test("只预备一次编辑器代码，动笔前不读取正文或写入轨迹", async ({
      page,
    }) => {
      await home(page);
      const methods: string[] = [];
      page.on("request", (request) => {
        const method = new URL(request.url()).pathname.split("/api/v1/")[1];
        if (
          method &&
          [
            "book.open",
            "book.create",
            "chapter.read",
            "manuscript.commit",
          ].includes(method)
        )
          methods.push(method);
      });
      const loaded = () =>
        page.evaluate(
          () =>
            performance
              .getEntriesByType("resource")
              .filter((r) => /\/assets\/buffer-[^/]+\.js$/.test(r.name)).length,
        );
      const write = button(page, "写正文");
      if (!touch) {
        expect(await loaded()).toBe(0);
        await write.hover();
      }
      await expect.poll(loaded, { timeout: 3000 }).toBe(1);
      await expect(paper(page)).toHaveCount(0);
      expect(methods).toEqual([]);
      if (touch) await write.tap();
      else await write.click();
      await expect(paper(page)).toBeFocused();
      expect(await loaded()).toBe(1);
      expect(methods.slice(0, 2)).toEqual(["book.open", "chapter.read"]);
    });
  });
}

test("系统要求减少动效时直接进入，快捷键与正文不受阻", async ({ page }) => {
  await home(page);
  const [result] = await Promise.all([
    observe(page),
    button(page, "写正文").click(),
  ]);
  expect(result.frames).toHaveLength(0);
  await expect(paper(page)).toBeFocused();
  await expect(page.locator("[data-entry]")).toHaveCount(0);
});
test("首个输入结束转场，保存、撤销和快速返回不丢字也不多开一份", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await home(page);
  let opens = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/book.open")) opens++;
  });
  await button(page, "写正文").click();
  await expect(paper(page)).toBeFocused();
  await expect(page.locator('[data-entry="parting"]')).toHaveCount(1);
  await page.keyboard.insertText("风起。");
  await expect(page.locator("[data-entry]")).toHaveCount(0);
  await expect(paper(page)).toContainText("风起。");
  await page.keyboard.press("Control+s");
  await expect(page.locator(".save-indicator")).toHaveText("已保存到本机");
  await page.keyboard.press("Control+z");
  await expect(paper(page)).not.toContainText("风起。");
  await button(page, "返回书房").click();
  await button(page, "写正文").click();
  await expect(paper(page)).toBeFocused();
  await button(page, "返回书房").click();
  await expect(button(page, "写正文")).toBeVisible();
  await expect(page.locator("[data-entry],.cm-content")).toHaveCount(0);
  expect(opens).toBe(2);
});
test("慢读章保留原书房，失败后可重试，旋转屏幕清理过渡层", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await home(page);
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    "**/api/v1/chapter.read",
    async (route) => {
      await blocked;
      await route.fulfill({
        json: { error: { code: "test", message: "暂时无法读取正文" } },
      });
    },
    { times: 1 },
  );
  await button(page, "写正文").click();
  await expect(
    page.locator('[data-entry="waiting"] .lake-picture'),
  ).toBeVisible();
  await expect(page.locator(".cm-content")).toHaveCount(0);
  release();
  await expect(page.getByText("暂时无法读取正文")).toBeVisible();
  await expect(page.locator("[data-entry]")).toHaveCount(0);
  await button(page, "写正文").click();
  await expect(paper(page)).toBeFocused();
  await expect(page.locator('[data-entry="parting"]')).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("[data-entry]")).toHaveCount(0);
  await expect(paper(page)).toBeFocused();
});

test.describe("触屏键盘", () => {
  test.use({
    hasTouch: true,
    reducedMotion: "no-preference",
  });
  for (const [width, height, smaller] of [
    [390, 844, 458],
    [820, 1180, 704],
    [844, 390, 187],
  ] as const) {
    test(`键盘缩小 ${width}×${height} 的可用高度时，书页保持轨迹，稿纸独立适应`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await home(page);
      const shell = page.locator(".on-lake");
      const geometry = () =>
        shell.evaluate((e) => {
          const measure = (selector: string) => {
            const item = e.querySelector(selector)!;
            const style = getComputedStyle(item);
            return [style.width, style.height];
          };
          return {
            height: e.clientHeight,
            cover: measure(".lake-picture"),
            compass: measure(".lake-compass"),
            curve: getComputedStyle(e.querySelector(".lake-action-leaf")!)
              .maskImage,
            direction: getComputedStyle(
              e.querySelector(".lake-home")!,
            ).getPropertyValue("--cover-out"),
          };
        });
      const ready = await geometry();
      await button(page, "写正文").tap();
      await expect(paper(page)).toBeFocused();
      await page.setViewportSize({ width, height: smaller });
      await page.evaluate(() => new Promise(requestAnimationFrame));
      expect(await shell.count()).toBe(1);
      expect(await geometry()).toEqual(ready);
      const writer = await page.locator(".lake-writer").boundingBox();
      expect(writer?.height).toBeLessThanOrEqual(smaller + 1);
      await expect(shell).toHaveCount(0);
      await page.keyboard.insertText("风落。");
      await expect(paper(page)).toContainText("风落。");
      await expect(paper(page)).toBeFocused();
    });
  }
});

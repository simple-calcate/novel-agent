import { test, expect, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  copyFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

async function showModules(page: Page) {
  await button(page, "更多写作选项").click();
  await page.getByRole("menuitem", { name: "设置" }).click();
  await page.locator('[data-section="system"]').click();
}

// This fixture mutates an actual extension directory. It must never share a
// workspace with the author's app or even the other browser tests.
type Workspace = { home: string; base: string; file: string; profile: string };
async function withWorkspace(
  setup: (workspace: Omit<Workspace, "base">) => Promise<void>,
  run: (workspace: Workspace) => Promise<void>,
) {
  const home = await mkdtemp(join(tmpdir(), "keel-writer-"));
  const dir = join(home, "extensions");
  await mkdir(dir);
  const file = join(dir, "foreshadow.json");
  const profile = join(home, "modules.json");
  try {
    await setup({ home, file, profile });
    const host = spawn(resolve("target/debug/yanzhou-web"), [], {
      env: { ...process.env, YANZHOU_PORT: "0", YANZHOU_HOME: home },
      stdio: ["ignore", "pipe", "inherit"],
    });
    const exited = once(host, "exit");
    const lines = createInterface({ input: host.stdout });
    try {
      const [line] = await Promise.race([
        once(lines, "line"),
        exited.then(() => {
          throw Error("测试服务启动失败");
        }),
      ]);
      const base = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (!base) throw Error("测试服务没有提供地址");
      await run({ home, base, file, profile });
    } finally {
      lines.close();
      host.kill();
      await exited;
    }
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}

test("在稿纸中热装配伏笔扩展，坏清单保留旧模板，卸载后继续同一份稿件", async ({
  page,
}, testInfo) => {
  await withWorkspace(
    async () => {},
    async ({ base, file, profile }) => {
      const response = await page.request.post(base + "/api/v1/system.boot", {
        headers: { "x-yanzhou": "1" },
        data: {},
      });
      const original = (await response.json()).result;
      await page.context().addInitScript((workspace) => {
        localStorage.setItem(
          "yanzhou:preferences:" + workspace,
          JSON.stringify({
            view: "studio",
            continueWriting: true,
          }),
        );
      }, original.workspace);
      await page.goto(base);
      const editor = page.getByRole("textbox", { name: "章节正文" });
      await expect(editor).toBeFocused();
      const element = await editor.elementHandle();
      await page.keyboard.insertText("一声铜铃。");
      await page.keyboard.press("ArrowLeft");
      await showModules(page);
      const reload = button(page, "重新加载扩展");
      const extension = page
        .locator(".module-list summary")
        .filter({ hasText: "伏笔与回收" });
      await expect(extension).toHaveCount(0);
      const observer = await page.context().newPage();
      await observer.goto(base);
      await showModules(observer);
      await page.bringToFront();
      await copyFile("examples/extensions/foreshadow.json", file);
      await reload.click();
      await expect(page.getByText("已应用最新扩展")).toBeVisible();
      await expect(extension).toBeVisible();
      await expect(observer.getByText("伏笔与回收")).toBeVisible();
      await page.getByText("全文检索", { exact: true }).click();
      const adaptive = button(page, "自适应");
      const scan = button(page, "逐章扫描");
      await expect(adaptive).toHaveAttribute("aria-pressed", "true");
      await scan.click();
      await expect(scan).toHaveAttribute("aria-pressed", "true");
      expect(JSON.parse(await readFile(profile, "utf8"))).toEqual({
        search: "scan",
      });
      await expect(page.getByText("全文检索 · 逐章扫描")).toBeVisible();
      await expect(observer.getByText("全文检索 · 逐章扫描")).toBeVisible();
      await observer.close();
      await reload.click();
      await expect(page.getByText("扩展已是最新")).toBeVisible();
      await writeFile(file, "{}");
      await adaptive.click();
      await expect(page.locator(".module-choice [role=alert]")).toContainText(
        "无法读取扩展",
      );
      await expect(scan).toHaveAttribute("aria-pressed", "true");
      expect(JSON.parse(await readFile(profile, "utf8"))).toEqual({
        search: "scan",
      });
      await reload.click();
      await expect(page.getByRole("alert")).toContainText("无法读取扩展");
      await expect(extension).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(editor).toBeFocused();
      await page.keyboard.insertText("响起");
      await expect(editor).toHaveText("一声铜铃响起。");
      await page.keyboard.press("Control+End");
      await page.keyboard.press("Enter");
      await page.keyboard.insertText("+伏笔提纲");
      await page.getByRole("option", { name: /伏笔提纲/ }).click();
      await expect(editor).toContainText("真相揭晓");
      await rm(file);
      await rm(profile);
      await showModules(page);
      await page.setViewportSize({ width: 375, height: 720 });
      await reload.click();
      await expect(extension).toHaveCount(0);
      await expect(page.getByText("全文检索 · 逐章扫描")).toHaveCount(0);
      await expect(page.getByText("已应用最新扩展")).toBeVisible();
      await expect(
        page.locator("[title='" + original.plan.fingerprint + "']"),
      ).toHaveCount(1);
      expect(
        await page
          .locator("dialog")
          .evaluate((d) => d.scrollWidth <= d.clientWidth),
      ).toBe(true);
      await expect(page.getByRole("alert")).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath("module-panel.png") });
      await page.keyboard.press("Escape");
      await expect(editor).toBeFocused();
      expect(
        await editor.evaluate((el, previous) => el === previous, element),
      ).toBe(true);
      await expect(editor).toContainText("真相揭晓");
      await page.keyboard.press("Control+z");
      await expect(editor).not.toContainText("真相揭晓");
      await page.keyboard.press("Control+s");
      await expect(page.locator(".save-indicator")).toHaveText("已保存到本机");
      await page.reload();
      await expect(editor).toContainText("一声铜铃响起。");
      await page.keyboard.press("Control+End");
      await page.keyboard.press("Enter");
      await page.keyboard.insertText("+伏笔提纲");
      await expect(page.getByRole("option", { name: /伏笔提纲/ })).toHaveCount(
        0,
      );
    },
  );
});

test("配置损坏时经作者确认使用内置模块，写作中修复并恢复", async ({ page }) => {
  await withWorkspace(
    async ({ profile, file }) => {
      await writeFile(profile, '{"search":"invalid"}');
      await copyFile("examples/extensions/foreshadow.json", file);
    },
    async ({ base, profile }) => {
      await page.goto(base);
      await expect(page.getByText("书房暂时无法打开")).toBeVisible();
      await button(page, "仅本次使用内置模块").click();
      await page.locator(".lake-write").click();
      const editor = page.getByRole("textbox", { name: "章节正文" });
      await expect(editor).toBeFocused();
      await page.keyboard.insertText("船已经过了桥。");
      await showModules(page);
      await expect(page.getByText("仅使用内置模块")).toBeVisible();
      await expect(page.getByText("伏笔与回收")).toHaveCount(0);
      expect(await readFile(profile, "utf8")).toBe('{"search":"invalid"}');
      await rm(profile);
      await button(page, "重新加载扩展").click();
      await expect(page.getByText("启动检查通过")).toBeVisible();
      await expect(page.getByText("伏笔与回收")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(editor).toBeFocused();
      await expect(editor).toHaveText("船已经过了桥。");
    },
  );
});

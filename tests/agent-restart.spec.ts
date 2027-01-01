import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { chromium, expect, test, type Page } from "@playwright/test";
import type { Message } from "../web/src/plugins/assistant/connection";

// Restart both processes. Only the browser profile and the book's on-disk
// storage survive. Reusing the origin is necessary for browser preferences.
async function session(
  dir: string,
  port: string,
  check: (page: Page) => Promise<void>,
) {
  const host = spawn(resolve("target/debug/yanzhou-web"), [], {
    cwd: dir,
    stdio: ["ignore", "pipe", "inherit"],
    env: {
      ...process.env,
      YANZHOU_PORT: port,
      YANZHOU_HOME: join(dir, "books"),
    },
  });
  const closed = once(host, "exit");
  try {
    const lines = createInterface({ input: host.stdout });
    const [line] = await Promise.race([
      once(lines, "line", { signal: AbortSignal.timeout(10000) }),
      closed.then(() => {
        throw Error("临时书房提前退出。");
      }),
    ]);
    const url = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (!url) throw Error("未取得临时书房地址。");
    const browser = await chromium.launchPersistentContext(
      join(dir, "profile"),
      {
        locale: "zh-CN",
        reducedMotion: "reduce",
      },
    );
    try {
      const page = browser.pages()[0];
      page.setDefaultTimeout(6000);
      await page.goto(url);
      await page.locator(".lake-write").click();
      await expect(page.locator(".cm-content").first()).toBeFocused();
      await check(page);
      return new URL(url).port;
    } finally {
      await browser.close();
    }
  } finally {
    host.kill("SIGINT");
    await closed;
  }
}

test("冷启动三次，先接回旧线，再立即和隔轮追问超长回复中的线索", async () => {
  test.setTimeout(45000);
  const dir = await mkdtemp(join(tmpdir(), "yz-cold-"));
  const calls: Message[][] = [];
  const wave = "隔岸渔火若隐若现，江水推着那一叶小舟。".repeat(120);
  const clue = "铜铃是两截拼在一起的。";
  const answers = [
    "守桥人把红伞留在茶棚。",
    "知县把账本锁进县衙的暗柜。",
    "交给在码头等她的林舟。",
    "她听出铜铃里塞了纸条。",
    "她想起那一夜的潮声。" + wave + clue + wave,
    "她不识字，需要找一个信得过的人。",
    "前面提过，铃身是两截拼起来的。",
  ];
  const model = createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
      res.writeHead(404).end();
      return;
    }
    let body = "";
    for await (const part of req.setEncoding("utf8")) body += part;
    const content = answers[calls.length];
    calls.push(JSON.parse(body).messages);
    res.writeHead(200, { "content-type": "application/json" }).end(
      JSON.stringify({
        choices: [{ message: { role: "assistant", content } }],
      }),
    );
  });
  const send = async (page: Page, index: number, text: string) => {
    expect(calls).toHaveLength(index);
    const input = page.locator(".ask textarea");
    await input.fill("只聊聊，" + text);
    await input.press("Enter");
    await expect(page.locator(".ai-answer p").last()).toHaveText(
      answers[index],
    );
    expect(calls).toHaveLength(index + 1);
    return JSON.stringify(calls[index]);
  };
  try {
    await cp("dist", join(dir, "dist"), { recursive: true });
    model.listen(0, "127.0.0.1");
    await once(model, "listening");
    const address = model.address();
    if (!address || typeof address === "string")
      throw Error("模拟服务未启动。");
    const port = await session(dir, "0", async (page) => {
      await page.keyboard.insertText("未公开的线索");
      await page.keyboard.press("Alt+a");
      await page.getByRole("button", { name: "连接写作模型" }).click();
      await page
        .getByLabel("接口地址")
        .fill("http://127.0.0.1:" + address.port + "/v1");
      await page.getByLabel("模型名称").fill("gpt-4o-mini");
      await page.locator(".budget-settings summary").click();
      await page.getByLabel("主模型上下文窗口").fill("4096");
      await page.getByRole("button", { name: "保存并打开对话" }).click();
      await send(page, 0, "沈霜从未识字。她在青桐渡发现一只铜铃。");
      const next = await send(page, 1, "换个话题，北城税案的账本在哪里？");
      expect(next).not.toMatch(/沈霜|青桐渡|铜铃|红伞/);
    });
    await session(dir, port, async (page) => {
      await page.keyboard.press("Alt+a");
      await expect(page.locator(".ai-answer p")).toHaveText([answers[1]]);
      const back = await send(page, 2, "说回青桐渡，铜铃交给谁？");
      expect(back).toContain(answers[0]);
      expect(await send(page, 3, "她后来怎么发现的？")).toContain(answers[2]);
      await send(page, 4, "接着分析沈霜到青桐渡后的心理，展开一些。");
    });
    await session(dir, port, async (page) => {
      await page.keyboard.press("Alt+a");
      await expect(page.locator(".ai-answer p")).toHaveText([
        answers[0],
        ...answers.slice(2, 5),
      ]);
      const packed = await send(page, 5, "回到铜铃，沈霜能读懂纸条吗？");
      expect(packed).toContain("第4轮原文节选");
      expect(packed).toContain(clue);
      expect(packed).toContain("沈霜从未识字");
      expect(packed).not.toContain(wave);
    });
    await session(dir, port, async (page) => {
      await page.keyboard.press("Alt+a");
      await expect(page.locator(".ai-answer p").last()).toHaveText(answers[5]);
      const again = await send(page, 6, "铜铃是怎么拼在一起的？");
      expect(again).toContain(answers[5]);
      expect(again).toContain(clue);
      expect(again).toContain("第4轮相关原文 · 助手答复（未确认）");
      expect(again).not.toContain(wave);
      await page.locator(".work-name").last().click();
      await expect(page.locator(".work-context").last()).toContainText(
        "带入 1 轮问答 · 补入第 4 轮相关原文",
      );
    });
    expect(JSON.stringify(calls.slice(2))).not.toMatch(/北城税案|账本|暗柜/);
    expect(JSON.stringify(calls)).not.toContain("未公开的线索");
  } finally {
    model.close();
    model.closeAllConnections();
    await rm(dir, { recursive: true, force: true });
  }
});

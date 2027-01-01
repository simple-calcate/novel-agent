// Uses a private, disposable book in a release web host. The timers cover
// navigation through view readiness, not a user's operating system startup.
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

// Measure inside the page. Locator polling and the Playwright transport can
// otherwise dwarf a fast transition, especially with large manuscripts.
async function observe(page, event, selector, code) {
  await page.evaluate(
    ({ event, selector, code }) => {
      performance.clearResourceTimings();
      window.transition = new Promise((resolve) => {
        const events = new AbortController();
        let observer;
        const timeout = setTimeout(() => {
          events.abort();
          observer?.disconnect();
          resolve(null);
        }, 15000);
        window.addEventListener(
          event,
          (e) => {
            if (code && e.code !== code) return;
            events.abort();
            const start = e.timeStamp;
            observer = new MutationObserver(() => {
              const node = document.querySelector(selector);
              if (!node?.getBoundingClientRect().height) return;
              observer.disconnect();
              clearTimeout(timeout);
              const ms = performance.now() - start;
              const api = performance
                .getEntriesByType("resource")
                .filter(
                  (entry) =>
                    entry.startTime >= start && entry.name.includes("/api/v1/"),
                )
                .map((entry) => ({
                  method: entry.name.split("/").at(-1),
                  ms: +entry.duration.toFixed(1),
                  bytes: entry.decodedBodySize,
                }));
              resolve({ ms: +ms.toFixed(1), api });
            });
            observer.observe(document.body, {
              subtree: true,
              attributes: true,
              childList: true,
            });
          },
          { capture: true, signal: events.signal },
        );
      });
    },
    { event, selector, code },
  );
}
async function timing(page) {
  const result = await page.evaluate(() => window.transition);
  assert.ok(result, "Timed out waiting for a measured transition");
  return result;
}

// Optional local fixture. Exercise the real chat UI, keeping model latency
// and any external account out of the input and restore measurements.
async function connectChat(page) {
  let requests = 0;
  await page.route("**/api/v1/assistant/chat", (route) => {
    requests++;
    assert.ok(!route.request().postData().includes("远山在雾里"));
    return route.fulfill({
      json: {
        result: {
          role: "assistant",
          content: "只有她会注意到灯芯的颜色。".repeat(8),
        },
      },
    });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.keyboard.press("Alt+a");
  await button("连接写作模型").click();
  await page.getByLabel("接口地址").fill(new URL("/v1", page.url()).href);
  await page.getByLabel("模型名称").fill("local-test");
  await button("保存并打开对话").click();
  const input = page.getByLabel("问小鹭", { exact: true });
  const log = page.locator(".conversation");
  return { button, input, log, requests: () => requests };
}

async function measureChat(page) {
  const { button, input, log, requests } = await connectChat(page);
  const questions = [];
  const samples = [];
  for (let i = 1; i <= 155; ++i) {
    const question = "你觉得这里的第" + i + "处细节有用吗？";
    questions.push(question);
    await input.fill(question);
    await input.press("Enter");
    await log.locator(".conversation-turn:last-child .ai-answer").waitFor();
    if (![5, 50, 155].includes(i)) continue;
    const sample = await input.evaluate(async (el) => {
      const times = [];
      const set = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      ).set;
      for (let j = 0; j < 40; j++) {
        await new Promise(requestAnimationFrame);
        const start = performance.now();
        set.call(el, "我觉得天色应该再暗一些。".repeat(1 + (j % 5)));
        el.dispatchEvent(
          new InputEvent("input", { bubbles: true, inputType: "insertText" }),
        );
        await Promise.resolve();
        el.getBoundingClientRect(); // Include style and layout, excluding paint.
        times.push(performance.now() - start);
      }
      times.sort((a, b) => a - b);
      return { medianMs: +times[19].toFixed(2), p95Ms: +times[37].toFixed(2) };
    });
    samples.push({ turns: i, ...sample });
  }
  const draft = await input.inputValue();
  assert.ok(draft);
  await button("收起小鹭").click();
  await log.waitFor({ state: "hidden" });
  const start = performance.now();
  await button("小鹭写作助手").click();
  await log.waitFor();
  const reopenMs = Math.round(performance.now() - start);
  assert.equal(await input.inputValue(), draft);
  assert.equal(requests(), questions.length);
  assert.deepEqual(
    await log.locator(".author-question").allTextContents(),
    questions,
  );
  assert.equal(await log.locator(".ai-answer").count(), questions.length);
  await button("收起小鹭").click();
  return { samples, reopenMs, verifiedReplies: questions.length };
}

// Opening a different chapter for each question exposes retained document
// trees that a long conversation at a single cursor would not catch.
async function measureChapters(page, url, call) {
  const chapters = Array.from({ length: 32 }, (_, i) => ({
    title: "卷" + (i + 1) + "雾船",
    body: Array.from(
      { length: 1650 },
      (_, j) =>
        "远山在雾里消失" +
        i +
        "章" +
        j +
        "处。" +
        "那天的江面没有风。".repeat(6),
    ).join("\n"),
  }));
  await call("book.create", {
    details: {
      title: "顾盼",
      genre: "奇幻",
      cover: "ink",
      synopsis: "水上",
      goal: 0,
    },
    recording: false,
    origin: "original",
    chapters,
  });
  const debug = await page.context().newCDPSession(page);
  const samples = [];
  async function sample(turns) {
    await page.waitForTimeout(110);
    for (let n = 0; n < 2; n++) await debug.send("HeapProfiler.collectGarbage");
    const { usedSize } = await debug.send("Runtime.getHeapUsage");
    samples.push({ turns, usedSize });
    return usedSize;
  }
  await page.goto(url);
  await page.getByRole("button", { name: "写正文", exact: true }).click();
  await page.getByRole("textbox", { name: "章节正文" }).waitFor();
  await page.getByRole("button", { name: "切换目录" }).click();
  await page.locator(".chapter-row.current").waitFor();
  const { button, input, log, requests } = await connectChat(page);
  for (let i = 1; i <= chapters.length; i++) {
    if (i > 1) {
      const row = '.chapter-row[aria-posinset="' + i + '"]';
      await page.locator(row + ">button:first-child").click();
      await page.locator(row + ".current").waitFor();
      await page.keyboard.press("Alt+a");
    }
    await input.fill("只聊聊，第" + i + "次怎么开头？");
    await input.press("Enter");
    await log.locator(".conversation-turn:last-child .ai-answer").waitFor();
    await button("收起小鹭").click();
    if ([2, 10, 20, chapters.length].includes(i)) await sample(i);
  }
  assert.equal(requests(), chapters.length);
  await page.keyboard.press("Alt+a");
  await log.waitFor();
  assert.equal(await log.locator(".ai-answer").count(), chapters.length);
  await button("新对话").click();
  await log
    .locator(".conversation-turn")
    .first()
    .waitFor({ state: "detached" });
  const finalSize = samples.at(-1).usedSize;
  const reset = await sample(0);
  console.log(
    JSON.stringify({
      chapters: chapters.length,
      characters: chapters.reduce((sum, c) => sum + c.body.length, 0),
      samples,
      growthMiB: +((finalSize - samples[0].usedSize) / 1048576).toFixed(2),
      releasedMiB: +((finalSize - reset) / 1048576).toFixed(2),
    }),
  );
}

const memory = process.argv[2] === "--history-memory";
const count = memory ? 5000 : Number(process.argv[2] ?? 5000);
assert.ok(
  Number.isInteger(count) && count >= 100 && count <= 10000,
  "请输入 100 至 10000 之间的章节数。",
);
const base = await mkdtemp(join(tmpdir(), "yz-bench-"));
const host = spawn(resolve("target/release/yanzhou-web"), [], {
  stdio: ["ignore", "pipe", "inherit"],
  env: { ...process.env, YANZHOU_PORT: "0", YANZHOU_HOME: base },
});
let browser;
try {
  const ready = createInterface({ input: host.stdout });
  const signal = AbortSignal.timeout(15000);
  const [line] = await Promise.race([
    once(ready, "line", { signal }),
    once(host, "exit", { signal }).then(() => {
      throw Error("本地服务提前退出。");
    }),
  ]);
  const url = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(url);
  browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: memory
      ? { width: 1490, height: 870 }
      : { width: 1366, height: 830 },
    locale: "zh-CN",
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const call = async (method, data) => {
    const resp = await page.request.post(url + "/api/v1/" + method, {
      headers: { "x-yanzhou": "1" },
      data,
    });
    const json = await resp.json();
    assert.ok(resp.ok() && "result" in json, json.error?.message);
    return json.result;
  };
  if (memory) await measureChapters(page, url, call);
  else await measureWriting(page, url, call);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  if (host.exitCode === null && host.pid) {
    const closed = once(host, "exit");
    host.kill("SIGINT");
    await closed;
  }
  await rm(base, { recursive: true, force: true });
}

async function measureWriting(page, url, call) {
  const baseText = "天边落下一轮明月。风".repeat(Math.floor(100000 / count));
  const chapters = Array.from({ length: count }, (_, i) => ({
    title: "第" + (i + 1) + "章　水上孤舟",
    body: baseText + "\n// @人物" + i + "：怕水。\n旧的落笔处。",
  }));
  const p = await call("book.create", {
    details: {
      title: "长篇性能试验",
      genre: "奇幻",
      cover: "ink",
      goal: 1200000,
      synopsis: "",
    },
    recording: true,
    origin: "original",
    chapters,
  });
  const { id } = p.doc;
  const chapter = p.doc.chapters.at(-1).id;
  await call("manuscript.commit", {
    id,
    session: "perf",
    requestId: "visit",
    revision: p.revision,
    steps: [{ at: Date.now(), op: { type: "visit", chapter } }],
  });
  const editor = page.getByRole("textbox", { name: "章节正文" });
  const start = performance.now();
  await page.goto(url);
  await page.getByRole("button", { name: "写正文", exact: true }).click();
  await editor.waitFor();
  const coldMs = performance.now() - start;
  await page.getByRole("button", { name: "切换目录" }).click();
  await page.getByRole("button", { name: "返回书房" }).click();
  await page.locator(".lake-write").waitFor();
  const hot = performance.now();
  await page.locator(".lake-write").evaluate((e) => e.click());
  await editor.waitFor();
  const reopenMs = performance.now() - hot;
  const active = page.locator(".chapter-row.current");
  await active.waitFor();
  assert.equal(await active.getAttribute("aria-posinset"), String(count));
  const rows = await page.locator(".chapter-row").count();
  assert.ok(rows < 60);
  const visible = await active.evaluate((e) => {
    const r = e.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight;
  });
  assert.ok(visible);
  const switches = [];
  for (let i = 0; i < 6; i++) {
    const position = count - ((i + 1) % 2);
    const row = '.chapter-row[aria-posinset="' + position + '"]';
    await observe(page, "click", row + ".current");
    await page.locator(row + ">button:first-child").evaluate((e) => e.click());
    await page.locator(row + ".current").waitFor();
    switches.push(await timing(page));
  }
  switches.sort((a, b) => a.ms - b.ms);
  const mid = switches[Math.floor(switches.length / 2)];
  await editor.focus();
  await page.keyboard.press("Control+End");
  const durations = [];
  for (let i = 0; i < 30; i++) {
    const now = performance.now();
    await page.keyboard.insertText("星");
    durations.push(performance.now() - now);
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(resolve)),
    );
  }
  durations.sort((a, b) => a - b);
  await observe(page, "keydown", ".proof-paper[aria-busy=false] p", "KeyP");
  await page.keyboard.press("Control+Alt+p");
  const proof = page.locator(".proof-paper[aria-busy=false] p");
  await proof.waitFor();
  const preview = await timing(page);
  assert.equal(
    await proof.textContent(),
    baseText + "\n旧的落笔处。" + "星".repeat(30),
  );
  const picker = page.getByRole("button", { name: "发布章节", exact: true });
  await picker.click();
  const menu = page.getByRole("list", { name: "发布章节列表" });
  await menu.locator(".chapter-row.current").waitFor();
  const proofRows = await menu.locator(".chapter-row").count();
  assert.ok(proofRows < 60);
  assert.equal(
    await menu.locator(".chapter-row.current").getAttribute("aria-posinset"),
    String(count),
  );
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() =>
    document.activeElement.matches(".cm-content"),
  );
  const chat = process.argv.includes("--history")
    ? await measureChat(page)
    : undefined;
  await page.getByRole("button", { name: "返回书房" }).click();
  await page.locator(".lake-compass").waitFor();
  const v = await call("book.open", { id });
  const result = await call("chapter.read", {
    id,
    revision: v.revision,
    chapter,
  });
  assert.equal(result.body, chapters.at(-1).body + "星".repeat(30));
  console.log(
    JSON.stringify({
      chapters: count,
      baseCharacters: count * baseText.length,
      coldMs: Math.round(coldMs),
      reopenMs: Math.round(reopenMs),
      renderedRows: rows,
      proofMs: preview.ms,
      proofApi: preview.api,
      switchMedianMs: +(
        (switches[switches.length / 2 - 1].ms + mid.ms) /
        2
      ).toFixed(2),
      switchP95Ms: switches.at(-1).ms,
      switchResponseBytes: mid.api.reduce((total, x) => total + x.bytes, 0),
      switchApi: mid.api,
      proofRows,
      insertCommandMedianMs: +durations[14].toFixed(2),
      insertCommandP95Ms: +durations[28].toFixed(2),
      verifiedSavedCharacters: 30,
      chat,
    }),
  );
}

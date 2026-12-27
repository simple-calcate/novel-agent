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

const count = Number(process.argv[2] ?? 5000);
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
    viewport: { width: 1366, height: 830 },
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
  const publishing = performance.now();
  await page.keyboard.press("Control+Alt+p");
  const proof = page.locator(".proof-paper[aria-busy=false] p");
  await proof.waitFor();
  const proofMs = performance.now() - publishing;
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
  await page.getByRole("button", { name: "返回书房" }).click();
  await page.locator(".lake-compass").waitFor();
  const v = await call("book.open", { id });
  const result = await call("chapter.read", {
    id,
    revision: v.revision,
    chapter,
  });
  assert.equal(result.body, chapters.at(-1).body + "星".repeat(30));
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      chapters: count,
      baseCharacters: count * baseText.length,
      coldMs: Math.round(coldMs),
      reopenMs: Math.round(reopenMs),
      renderedRows: rows,
      proofMs: Math.round(proofMs),
      proofRows,
      insertCommandMedianMs: +durations[14].toFixed(2),
      insertCommandP95Ms: +durations[28].toFixed(2),
      verifiedSavedCharacters: 30,
    }),
  );
} finally {
  await browser?.close();
  if (host.exitCode === null && host.pid) {
    const closed = once(host, "exit");
    host.kill("SIGINT");
    await closed;
  }
  await rm(base, { recursive: true, force: true });
}

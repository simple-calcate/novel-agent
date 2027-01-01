// Release-only loopback measurements. No real workspace or model connection.
// An optional first argument is the path of a previously built web host.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { createInterface } from "node:readline";

const samples = Number(process.env.YZ_SAMPLES ?? "200");
assert.ok(
  Number.isSafeInteger(samples) && samples >= 20 && samples <= 100000,
  "YZ_SAMPLES 必须是 20 到 100000 之间的整数",
);
const warmup = 20;
const bins = [
  ...(process.argv[2] ? [resolve(process.argv[2])] : []),
  resolve(
    "target/release/yanzhou-web" + (process.platform === "win32" ? ".exe" : ""),
  ),
];
const data = bins.map(() => ({ assembly: [], open: [], read: [] }));
const alternating = (n) =>
  n % 2 ? bins.map((_, i) => i).reverse() : bins.map((_, i) => i);
const summarize = (values) => {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return {
    n: sorted.length,
    median: Math.round((sorted[mid] + sorted[sorted.length - 1 - mid]) / 2),
    p95: Math.round(sorted[Math.ceil(sorted.length * 0.95) - 1]),
  };
};
let fingerprint;
for (let i = 0; i < 60; i++) {
  for (const j of alternating(i)) {
    const plan = JSON.parse(
      execFileSync(bins[j], ["check"], { encoding: "utf8" }),
    );
    fingerprint ??= plan.fingerprint;
    assert.equal(plan.fingerprint, fingerprint, "Assembly contracts differ");
    data[j].assembly.push(plan.micros);
  }
}

const chapterCount = 1000;
const chapters = Array.from({ length: chapterCount }, (_, i) => ({
  title: "第" + (i + 1) + "章",
  body: "水上月明，夜风微凉。".repeat(100),
}));
const library = JSON.stringify({
  origin: "original",
  recording: false,
  chapters,
  details: {
    title: "潮汐",
    genre: "奇幻",
    goal: 0,
    cover: "ink",
    synopsis: "",
  },
});
const clients = [];
const cleanup = [];
try {
  for (const bin of bins) {
    const dir = await mkdtemp(join(tmpdir(), "keel-bench-"));
    const server = spawn(bin, [], {
      env: { ...process.env, YANZHOU_PORT: "0", YANZHOU_HOME: dir },
      stdio: ["ignore", "pipe", "inherit"],
    });
    const closed = once(server, "exit");
    const lines = createInterface({ input: server.stdout });
    cleanup.push(async () => {
      lines.close();
      server.kill();
      await closed;
      await rm(dir, { recursive: true, force: true });
    });
    const [first] = await Promise.race([
      once(lines, "line"),
      closed.then(() => {
        throw Error("Unable to start host");
      }),
    ]);
    const base = first.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    assert.ok(base);
    const call = async (method, body) => {
      const start = performance.now();
      const reply = await fetch(base + "/api/v1/" + method, {
        method: "POST",
        headers: { "x-yanzhou": "1", "content-type": "application/json" },
        body,
      });
      const raw = await reply.arrayBuffer();
      const us = (performance.now() - start) * 1000;
      assert.ok(reply.ok);
      const { result } = JSON.parse(Buffer.from(raw).toString());
      return { result, us };
    };
    const {
      result: { doc, revision },
    } = await call("book.create", library);
    const open = JSON.stringify({ id: doc.id });
    const page = JSON.stringify({
      id: doc.id,
      chapter: doc.chapters.at(-1).id,
      revision,
    });
    clients.push(async (measuring, timings) => {
      const a = await call("book.open", open);
      assert.equal(a.result.doc.chapters.length, chapterCount);
      const b = await call("chapter.read", page);
      assert.equal(b.result.body, chapters.at(-1).body);
      if (measuring) {
        timings.open.push(a.us);
        timings.read.push(b.us);
      }
    });
  }
  for (let i = 0; i < warmup + samples; i++) {
    for (const j of alternating(i)) await clients[j](i >= warmup, data[j]);
  }
  console.log(
    JSON.stringify(
      {
        fingerprint,
        unit: "microseconds",
        chapterCount,
        runs: bins.map((bin, j) => ({
          bin,
          ...Object.fromEntries(
            Object.entries(data[j]).map(([name, values]) => [
              name,
              summarize(values),
            ]),
          ),
        })),
      },
      null,
      2,
    ),
  );
} finally {
  await Promise.all(cleanup.map((f) => f()));
}

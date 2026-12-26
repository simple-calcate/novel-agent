// Keep one Rust process per Vite session and forward shutdown to both.
import { spawn } from "node:child_process";
import { createServer } from "vite";
import { createServer as socket } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
const args = process.argv.slice(2);
const flag = (name) =>
  args.indexOf(name) >= 0 ? args[args.indexOf(name) + 1] : undefined;
const port = await new Promise((resolve, reject) => {
  const probe = socket();
  probe.once("error", reject);
  probe.listen(0, "127.0.0.1", () => {
    const p = probe.address().port;
    probe.close(() => resolve(p));
  });
});
process.env.YANZHOU_PORT = String(port);
const child = spawn("cargo", ["run", "--locked", "-p", "yanzhou-web"], {
  stdio: "inherit",
});
let server,
  stopping = false;
async function stop(code) {
  if (stopping) return;
  stopping = true;
  child.kill("SIGTERM");
  await server?.close();
  process.exit(code);
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
child.on("exit", (code) => stop(code ?? 1));
child.on("error", (error) => {
  console.error(error);
  stop(1);
});
try {
  for (;;) {
    try {
      const resp = await fetch("http://127.0.0.1:" + port + "/ready");
      if ((await resp.text()) === "yanzhou-web") break;
    } catch {}
    await delay(150);
  }
  server = await createServer({
    server: {
      port: Number(flag("--port") || 5173),
      strictPort: args.includes("--strictPort"),
    },
  });
  await server.listen();
  server.printUrls();
} catch (err) {
  console.error(err);
  await stop(1);
}

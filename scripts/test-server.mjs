import { spawn, execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
execFileSync("cargo", ["build", "--locked", "-p", "yanzhou-web"], {
  stdio: "inherit",
});
const dir = mkdtempSync(join(tmpdir(), "yanzhou-browser-test-"));
// Freeze the UI under test. Tauri builds can replace dist while a browser reloads.
cpSync("dist", join(dir, "dist"), { recursive: true });
const server = spawn(resolve("target", "debug", "yanzhou-web"), [], {
  cwd: dir,
  stdio: "inherit",
  env: {
    ...process.env,
    YANZHOU_HOME: join(dir, "home"),
    YANZHOU_PORT: "45817",
  },
});
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => server.kill(signal));
server.on("exit", (code) => {
  rmSync(dir, { recursive: true });
  process.exit(code ?? 0);
});

// Package the working tree, then build and consume the archives outside the
// writing application's workspace. No application keys or release feed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = join(root, "target/release");
const archiver = ["win32", "darwin"].includes(process.platform)
  ? "tar"
  : "bsdtar";
const work = mkdtempSync(join(tmpdir(), "keel-"));
const env = { ...process.env, CARGO_TARGET_DIR: join(work, "build") };
const run = (cwd, bin, ...args) =>
  execFileSync(bin, args, { cwd, env, stdio: "inherit" });
const read = (cwd, bin, ...args) =>
  execFileSync(bin, args, { cwd, env, encoding: "utf8" });

try {
  const { packages } = JSON.parse(
    read(
      root,
      "cargo",
      "metadata",
      "--locked",
      "--no-deps",
      "--format-version=1",
    ),
  );
  const lib = packages.find((pkg) => pkg.name === "keel-runtime");
  assert.ok(lib);
  const name = lib.name + "-" + lib.version;
  const crate = name + ".crate";
  const zip = name + ".zip";
  // Cargo chooses the dependencies from the workspace lockfile and verifies
  // the packaged crate. Local testing also covers uncommitted sources.
  run(root, "cargo", "package", "--locked", "--allow-dirty", "-p", lib.name);
  copyFileSync(join(env.CARGO_TARGET_DIR, "package", crate), join(work, crate));
  run(work, archiver, "-xf", crate);
  const src = join(work, name);
  // The editable distribution keeps the author's original Cargo.toml.
  renameSync(join(src, "Cargo.toml.orig"), join(src, "Cargo.toml"));
  const files = read(work, archiver, "-tf", crate)
    .trim()
    .split(/\r?\n/)
    .filter(
      (path) => !/\/(?:\.cargo_vcs_info\.json|Cargo\.toml\.orig)$/.test(path),
    )
    .sort();
  run(work, archiver, "--format=zip", "-cf", zip, ...files);
  rmSync(src, { recursive: true });
  run(work, archiver, "-xf", zip);
  for (const feature of ["--no-default-features", "--all-features"])
    run(src, "cargo", "test", "--locked", feature, "--all-targets");
  run(src, "cargo", "test", "--locked", "--all-features", "--doc");

  // Exercise the onboarding examples as independent consumers with no
  // workspace feature unification, dev dependencies or implicit imports.
  const examples = [
    ...readFileSync(join(src, "README.md"), "utf8").matchAll(
      /^```rust\r?\n([\s\S]*?)^```/gm,
    ),
  ];
  assert.equal(examples.length, 3, "请为每个 Rust 接入示例指定测试功能。");
  for (const [index, purpose] of ["game", "rpc", "plugins"].entries()) {
    const consumer = join(work, purpose);
    mkdirSync(join(consumer, "src"), { recursive: true });
    const features = purpose === "game" ? "" : `, features = ["${purpose}"]`;
    writeFileSync(
      join(consumer, "Cargo.toml"),
      `[package]
name = "keel-test-${purpose}"
version = "0.0.0"
edition = "2024"
[dependencies]
keel-runtime = { path = "../${name}"${features} }
`,
    );
    writeFileSync(join(consumer, "src/main.rs"), examples[index][1]);
    copyFileSync(join(src, "Cargo.lock"), join(consumer, "Cargo.lock"));
    run(consumer, "cargo", "run", "--offline");
  }
  mkdirSync(out, { recursive: true });
  const pending = mkdtempSync(join(out, ".keel-"));
  try {
    for (const file of [crate, zip]) {
      const data = readFileSync(join(work, file));
      const digest = createHash("sha256").update(data).digest("hex");
      writeFileSync(join(pending, file), data);
      writeFileSync(
        join(pending, file + ".sha256"),
        digest + "  " + file + "\n",
      );
    }
    for (const file of [crate, zip]) {
      for (const suffix of ["", ".sha256"])
        renameSync(join(pending, file + suffix), join(out, file + suffix));
      console.log("已验证独立框架包 " + join(out, file));
    }
  } finally {
    rmSync(pending, { recursive: true, force: true });
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

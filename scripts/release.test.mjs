import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

test("隔离签名与验签，拦截工具账号、过期构建、错误证书、篡改和多余文件", async (t) => {
  // Use disposable keys and entirely synthetic file contents. Never load or
  // even resolve the path of a developer's local release signing key.
  const dir = mkdtempSync(join(tmpdir(), "yanzhou-release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const from = fileURLToPath(new URL("..", import.meta.url));
  const file = (path) => join(dir, path);
  for (const path of [
    "scripts/release.mjs",
    "scripts/android-target.mjs",
    "scripts/people.mjs",
    "Cargo.toml",
    "package.json",
    "package-lock.json",
    "crates/desktop/tauri.conf.json",
    "web/src/host/release.json",
    "web/src/shared/contributors.json",
    "web/public/contributors",
  ]) {
    mkdirSync(dirname(file(path)), { recursive: true });
    cpSync(join(from, path), file(path), { recursive: true });
  }
  const secret = file("test-only.pem");
  const run = (operation, expected) => {
    const { status, stderr } = spawnSync(
      process.execPath,
      ["scripts/release.mjs", operation],
      {
        cwd: dir,
        env: { ...process.env, YANZHOU_SIGNING_KEY_FILE: secret },
        encoding: "utf8",
      },
    );
    if (expected) {
      assert.notEqual(status, 0);
      assert.match(stderr, expected);
    } else assert.equal(status, 0, stderr);
  };
  run("init");
  run("init", /不会覆盖/);
  const roster = file("web/src/shared/contributors.json");
  const people = JSON.parse(readFileSync(roster));
  writeFileSync(
    roster,
    JSON.stringify([{ ...people[0], name: "cursoragent" }]),
  );
  run("check", /自动化账号/);
  writeFileSync(roster, JSON.stringify(people));
  const stale = file("web/public/contributors/199161495.jpg");
  writeFileSync(stale, "bot");
  run("check", /头像与贡献者名单不一致/);
  rmSync(stale);
  run("prepare", /缺少/);
  const { version } = JSON.parse(
    readFileSync(file("web/src/host/release.json")),
  );
  const publicKey = readFileSync(
    file("crates/desktop/update-key.hex"),
    "utf8",
  ).trim();
  const release = file("target/release");
  mkdirSync(release, { recursive: true });
  const out = file("target/publish/v" + version);
  const apk = "yanzhou-android.apk";
  for (const [name, magic] of Object.entries({
    "yanzhou-windows-x64-setup.exe": 0x4d5a,
    "yanzhou-windows-x64.zip": 0x504b,
    "yanzhou-linux-x86_64.tar.gz": 0x1f8b,
    [apk]: 0x504b,
  })) {
    const bytes = Buffer.alloc(1000001);
    bytes.writeUInt16BE(magic);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const dest = join(release, name);
    writeFileSync(dest, bytes);
    writeFileSync(dest + ".sha256", sha256 + "  " + name + "\n");
    const receipt = {
      version,
      publicKey,
      file: name,
      bytes: bytes.length,
      sha256,
    };
    writeFileSync(dest + ".build.json", JSON.stringify(receipt));
  }
  run("prepare", /签名身份不符/);
  const receipt = join(release, apk + ".build.json");
  const current = {
    ...JSON.parse(readFileSync(receipt)),
    certificate:
      "b489cc11b3418ecd47740c893f9c21caa4e4c3b163561569d0bceb783a715727",
  };
  writeFileSync(receipt, JSON.stringify(current));
  run("prepare", /架构/);
  current.abi = "arm64-v8a";
  writeFileSync(receipt, JSON.stringify({ ...current, version: "0.0.0" }));
  run("prepare", /构建版本/);
  writeFileSync(receipt, JSON.stringify(current));
  run("prepare");
  const extra = join(out, "unexpected.txt");
  writeFileSync(extra, "do not distribute");
  run("verify", /发布目录应只包含/);
  run("prepare", /发布目录应只包含/);
  assert.equal(readFileSync(extra, "utf8"), "do not distribute");
  rmSync(extra);
  run("prepare");
  rmSync(secret);
  run("verify");
  run("prepare", /未找到更新私钥/);
  for (const name of [apk, "yanzhou-update.json", "yanzhou-update.json.sig"]) {
    const path = join(out, name);
    const valid = readFileSync(path);
    const changed = Buffer.from(valid);
    changed[changed.length - 1] ^= 1;
    writeFileSync(path, changed);
    run("verify", name === apk ? /sha256/ : /签名不匹配/);
    writeFileSync(path, valid);
  }
  run("verify");
});

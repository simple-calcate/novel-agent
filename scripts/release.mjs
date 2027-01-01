// Local release preparation only. No GitHub credentials or publishing side effects.
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
} from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { strict as assert } from "node:assert";
import { androidAbi } from "./android-target.mjs";
import { credits } from "./people.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path) => readFileSync(resolve(root, path), "utf8").trim();
const json = (path) => JSON.parse(read(path));
const encode = (data) => JSON.stringify(data, null, 2) + "\n";
const digest = (data) => createHash("sha256").update(data).digest("hex");
const secret = resolve(
  process.env.YANZHOU_SIGNING_KEY_FILE ||
    join(root, ".local/update-signing/ed25519.pem"),
);
const keyPath = join(root, "crates/desktop/update-key.hex");
const release = join(root, "target/release");
const { version, notes } = json("web/src/host/release.json");
const current = version.split("-")[0];
const desktop = json("crates/desktop/tauri.conf.json");
const files = {
  "windows-x64": "yanzhou-windows-x64-setup.exe",
  "windows-portable-x64": "yanzhou-windows-x64.zip",
  "linux-x86_64": "yanzhou-linux-x86_64.tar.gz",
  android: "yanzhou-android.apk",
};
const manifest = "yanzhou-update.json";
const androidSigner =
  "b489cc11b3418ecd47740c893f9c21caa4e4c3b163561569d0bceb783a715727";
const output = join(root, "target/publish", "v" + version);
function rawKey(privateKey) {
  const { x, crv } = createPublicKey(privateKey).export({ format: "jwk" });
  assert.equal(crv, "Ed25519");
  return Buffer.from(x, "base64url").toString("hex");
}
function init() {
  if (existsSync(keyPath) || existsSync(secret))
    throw Error(
      "签名材料已经存在，请从安全备份恢复缺少的文件。不会覆盖或更换密钥。",
    );
  const { privateKey } = generateKeyPairSync("ed25519");
  mkdirSync(dirname(secret), { recursive: true, mode: 0o700 });
  writeFileSync(secret, privateKey.export({ type: "pkcs8", format: "pem" }), {
    flag: "wx",
    mode: 0o600,
  });
  chmodSync(secret, 0o600);
  writeFileSync(keyPath, rawKey(privateKey) + "\n", { flag: "wx" });
  console.log("已初始化更新签名。请离线备份私钥，只提交 update-key.hex 公钥。");
}
function validate() {
  assert.match(
    version,
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-beta\.[1-9]\d*)?$/,
  );
  assert.equal(desktop.identifier, "studio.yanzhou.writer");
  assert.equal(desktop.version, current);
  assert.equal(desktop.bundle.android.minSdkVersion, 34);
  assert.equal(json("package.json").version, current);
  assert.equal(json("package-lock.json").packages[""].version, current);
  assert.equal(read("Cargo.toml").match(/^version = "(.*?)"$/m)?.[1], current);
  assert.match(read(keyPath), /^[0-9a-f]{64}$/);
  const people = json("web/src/shared/contributors.json");
  const records = people.map(({ name, id, count }) => ({
    login: name,
    type: "User",
    id,
    contributions: count,
  }));
  const roster = credits(records);
  assert.ok(
    roster.length > 0 &&
      new Set(roster.map((p) => p.id)).size === people.length,
    "贡献者中有自动化账号或重复记录，请先运行 npm run contributors。",
  );
  const avatars = people.map(({ avatar, ...person }, index) => {
    assert.deepEqual(person, roster[index]);
    assert.equal(avatar.split(".")[0], String(person.id));
    assert.match(avatar, /^\d+\.(jpg|png|webp)$/);
    return avatar;
  });
  assert.deepEqual(
    readdirSync(join(root, "web/public/contributors")).sort(),
    avatars.sort(),
    "本地头像与贡献者名单不一致，请先运行 npm run contributors。",
  );
  assert.ok(
    notes.length <= 12 &&
      notes.every(
        (s) => typeof s === "string" && s.length <= 500 && !/\p{Cc}/u.test(s),
      ),
  );
}
function asset(file, dir) {
  assert.ok(Object.values(files).includes(file), "未知安装包");
  const path = join(dir, file);
  const stat = lstatSync(path);
  assert.ok(
    stat.isFile() && stat.size > 1000000 && stat.size <= 256 * 1024 * 1024,
    file + " 文件大小异常",
  );
  const bytes = readFileSync(path);
  assert.equal(
    bytes.readUInt16BE(),
    file.endsWith(".exe") ? 0x4d5a : file.endsWith(".gz") ? 0x1f8b : 0x504b,
    file + " 文件格式无效",
  );
  return { file, bytes: bytes.length, sha256: digest(bytes) };
}
function record(file, certificate) {
  const a = asset(file, release);
  assert.equal(
    read(join(release, file + ".sha256")),
    a.sha256 + "  " + file,
    "构建校验和不符",
  );
  return {
    version,
    publicKey: read(keyPath),
    ...a,
    ...(file === files.android ? { certificate, abi: androidAbi } : {}),
  };
}
// Called by the packagers after their platform checks. Stale products from a
// previous release must never get signed just because the filename is constant.
export function recordPackage(file, certificate) {
  validate();
  writeFileSync(
    join(release, file + ".build.json"),
    encode(record(file, certificate)),
  );
}
function sums(assets) {
  return Object.values(assets)
    .map((a) => a.sha256 + "  " + a.file + "\n")
    .join("");
}
const releaseFiles = [
  ...Object.values(files),
  "SHA256SUMS.txt",
  manifest,
  manifest + ".sig",
].sort();
function checkDirectory(dir, complete) {
  assert.ok(lstatSync(dir).isDirectory(), "发布目录不能是符号链接。");
  const names = readdirSync(dir).sort();
  const message = "发布目录应只包含四个安装包、校验表、清单及其签名。";
  if (complete) assert.deepEqual(names, releaseFiles, message);
  for (const name of names) {
    assert.ok(releaseFiles.includes(name), message);
    assert.ok(
      lstatSync(join(dir, name)).isFile(),
      "发布目录中只允许普通文件。",
    );
  }
}
function inspect(dir) {
  checkDirectory(dir, true);
  const payload = readFileSync(join(dir, manifest));
  const signature = readFileSync(join(dir, manifest + ".sig"));
  assert.ok(
    payload.length <= 32768 && signature.length === 64,
    "更新清单或签名大小不正确。",
  );
  const publicKey = createPublicKey({
    key: {
      kty: "OKP",
      crv: "Ed25519",
      x: Buffer.from(read(keyPath), "hex").toString("base64url"),
    },
    format: "jwk",
  });
  assert.ok(verify(null, payload, publicKey, signature), "更新清单签名不匹配");
  const assets = Object.fromEntries(
    Object.entries(files).map(([key, file]) => [key, asset(file, dir)]),
  );
  assert.deepEqual(JSON.parse(payload), {
    schema: 1,
    product: desktop.identifier,
    version,
    notes,
    assets,
  });
  assert.equal(read(join(dir, "SHA256SUMS.txt")), sums(assets).trim());
  console.log("v" + version + " 验签通过，已核对四个安装包。");
}
function prepare() {
  validate();
  if (!existsSync(secret))
    throw Error("未找到更新私钥，请配置 YANZHOU_SIGNING_KEY_FILE。");
  const stat = lstatSync(secret);
  if (!stat.isFile() || (process.platform !== "win32" && stat.mode & 0o077))
    throw Error("私钥必须是仅所有者可读的普通文件。");
  const key = createPrivateKey(readFileSync(secret));
  if (rawKey(key) !== read(keyPath))
    throw Error("更新私钥与客户端公钥不匹配。");
  const assets = {};
  for (const [target, file] of Object.entries(files)) {
    if (
      ![file, file + ".sha256", file + ".build.json"].every((name) =>
        existsSync(join(release, name)),
      )
    )
      throw Error("缺少 " + file + " 的构建结果，请先重新打包对应平台。");
    const expected = record(file, androidSigner);
    assert.deepEqual(
      json(join(release, file + ".build.json")),
      expected,
      file + " 构建版本、架构、摘要或签名身份不符，请重新打包。",
    );
    assets[target] = { file, bytes: expected.bytes, sha256: expected.sha256 };
  }
  const payload = encode({
    schema: 1,
    product: desktop.identifier,
    version,
    notes,
    assets,
  });
  const signed = sign(null, Buffer.from(payload), key);
  // Verify a complete new set before swapping the release directory. Keep
  // the previous version intact on IO errors or unexpected extra files.
  mkdirSync(dirname(output), { recursive: true });
  const pending = mkdtempSync(join(dirname(output), ".prepare-"));
  let preserved = false;
  try {
    const next = join(pending, "next");
    const previous = join(pending, "previous");
    mkdirSync(next);
    for (const file of Object.values(files))
      copyFileSync(join(release, file), join(next, file));
    writeFileSync(join(next, "SHA256SUMS.txt"), sums(assets));
    writeFileSync(join(next, manifest), payload);
    writeFileSync(join(next, manifest + ".sig"), signed);
    inspect(next);
    if (existsSync(output)) {
      checkDirectory(output, false);
      renameSync(output, previous);
      preserved = true;
    }
    try {
      renameSync(next, output);
    } catch (error) {
      if (preserved) {
        renameSync(previous, output);
        preserved = false;
      }
      throw error;
    }
    preserved = false;
  } finally {
    if (!preserved) rmSync(pending, { recursive: true, force: true });
    else console.error("上一份发布文件仍在 " + join(pending, "previous"));
  }
  console.log("已在本地准备好 " + output);
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [action, arg] = process.argv.slice(2);
  if (action === "init") init();
  else if (action === "prepare") prepare();
  else if (action === "verify") {
    validate();
    inspect(arg ? resolve(arg) : output);
  } else if (action === "linux") recordPackage(files["linux-x86_64"]);
  else if (action === "check") validate();
  else throw Error("使用 init、check、prepare 或 verify。");
}

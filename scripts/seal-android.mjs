// Preview signing is intentionally separate from any store credentials.
import { execFileSync } from "node:child_process";
import { recordPackage } from "./release.mjs";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join, basename } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const release = join(root, "target", "release");
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
if (!sdk) throw Error("请设置 ANDROID_HOME。");
const versions = join(sdk, "build-tools");
const latest = readdirSync(versions)
  .filter((v) => /^\d+\.\d+\.\d+$/.test(v))
  .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
  .at(-1);
if (!latest) throw Error("缺少 Android SDK Build Tools。");
const tools = join(versions, latest);
const out = join(
  root,
  "crates/desktop/gen/android/app/build/outputs/apk/universal/release",
);
const input = join(out, "app-universal-release-unsigned.apk");
if (!existsSync(input)) throw Error("请先构建未签名的通用 Release APK。");
const keys = join(root, ".local", "android-preview");
const store = join(keys, "yanzhou-preview.p12");
const secret = join(keys, "password");
const alias = "yanzhou-preview";
const target = join(release, "yanzhou-android.apk");
const exe = (name) => name + (process.platform === "win32" ? ".exe" : "");
const java = (name) =>
  process.env.JAVA_HOME
    ? join(process.env.JAVA_HOME, "bin", exe(name))
    : exe(name);
// zipalign verifies the offsets of files in the archive. The loader also
// needs every ELF LOAD segment inside those files aligned to 16 KiB.
function verifyLibraries(apk) {
  const ndk = process.env.NDK_HOME || process.env.ANDROID_NDK_HOME;
  if (!ndk) throw Error("请设置 NDK_HOME 以核对原生库内存页对齐。");
  const prebuilt = join(ndk, "toolchains", "llvm", "prebuilt");
  const readelf = readdirSync(prebuilt)
    .map((host) => join(prebuilt, host, "bin", exe("llvm-readelf")))
    .find(existsSync);
  if (!readelf) throw Error("找不到 NDK 中的 llvm-readelf。");
  const list = execFileSync(java("jar"), ["tf", apk], { encoding: "utf8" })
    .split(/\r?\n/u)
    .filter((path) => path.startsWith("lib/") && path.endsWith(".so"));
  if (
    !list.length ||
    list.some(
      (path) => !/^lib\/(arm64-v8a|x86_64)\/[a-zA-Z0-9_.+-]+\.so$/u.test(path),
    )
  )
    throw Error("APK 的原生库列表不符合预期。");
  const dir = mkdtempSync(join(tmpdir(), "yanzhou-elf-"));
  try {
    execFileSync(java("jar"), ["xf", apk, ...list], { cwd: dir });
    for (const lib of list) {
      const headers = execFileSync(readelf, ["-lW", join(dir, lib)], {
        encoding: "utf8",
      });
      const loads = headers
        .split("\n")
        .filter((line) => /^\s*LOAD\s/u.test(line));
      if (
        !loads.length ||
        !loads.every(
          (line) => Number(line.trim().split(/\s+/u).at(-1)) >= 16384,
        )
      )
        throw Error(lib + " 的 LOAD 段未按 16 KiB 对齐。请重新链接原生库。");
      console.log(
        lib + " 的 " + loads.length + " 个 LOAD 段已通过 16 KiB 对齐检查。",
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
verifyLibraries(input);
// The release shrinker may drop JNI-only methods even though Gradle succeeds.
// Check the actual APK before touching any signing credentials.
const dex = execFileSync(join(tools, exe("dexdump")), [input], {
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
}).replace(/\s+/g, " ");
for (const [owner, method, signature] of [
  ["TauriActivity", "getPluginManager", "()Lapp/tauri/plugin/PluginManager;"],
  ["InstallUpdatePlugin", "install", "(Lapp/tauri/plugin/Invoke;)V"],
  ["PaperPlugin", "appearance", "(Lapp/tauri/plugin/Invoke;)V"],
]) {
  if (
    !dex.includes(
      `(in Lstudio/yanzhou/writer/${owner};) name : '${method}' type : '${signature}'`,
    )
  )
    throw Error(`APK 缺少 ${owner}.${method}，请检查 R8 保留规则。`);
}
mkdirSync(release, { recursive: true });
const run = (binary, args, passphrase) =>
  execFileSync(binary, args, {
    env: passphrase
      ? { ...process.env, YANZHOU_PREVIEW_PASS: passphrase }
      : process.env,
    stdio: "inherit",
  });
// Publish the key and password together. A half-restored key directory must
// never silently sign an update with an incompatible identity.
if (!existsSync(keys)) {
  mkdirSync(join(root, ".local"), { recursive: true, mode: 0o700 });
  const pending = mkdtempSync(keys + "-");
  try {
    const passphrase = randomBytes(32).toString("hex");
    writeFileSync(join(pending, basename(secret)), passphrase, {
      mode: 0o600,
      flag: "wx",
    });
    const file = join(pending, basename(store));
    run(
      java("keytool"),
      [
        "-genkeypair",
        "-keystore",
        file,
        "-storetype",
        "PKCS12",
        "-alias",
        alias,
        "-storepass:env",
        "YANZHOU_PREVIEW_PASS",
        "-keyalg",
        "RSA",
        "-keysize",
        "3072",
        "-validity",
        "10000",
        "-dname",
        "CN=Yanzhou Local Preview",
      ],
      passphrase,
    );
    chmodSync(file, 0o600);
    renameSync(pending, keys);
  } finally {
    rmSync(pending, { recursive: true, force: true });
  }
}
if (!existsSync(secret) || !existsSync(store))
  throw Error("本地预览签名不完整，请恢复 .local/android-preview 的备份。");
const sign = (...args) =>
  run(
    java("java"),
    ["-jar", join(tools, "lib", "apksigner.jar"), ...args],
    args[0] === "sign" ? readFileSync(secret, "utf8").trim() : undefined,
  );
const temp = join(release, ".android-" + process.pid + ".apk");
sign(
  "sign",
  "--ks",
  store,
  "--ks-key-alias",
  alias,
  "--ks-pass",
  "env:YANZHOU_PREVIEW_PASS",
  "--v4-signing-enabled",
  "false",
  "--out",
  temp,
  input,
);
const verification = execFileSync(
  java("java"),
  [
    "-jar",
    join(tools, "lib", "apksigner.jar"),
    "verify",
    "--verbose",
    "--print-certs",
    temp,
  ],
  { encoding: "utf8" },
);
const certificate = verification
  .match(/certificate SHA-256 digest: ([0-9a-f]{64})/i)?.[1]
  ?.toLowerCase();
if (!certificate) throw Error("未能核对安卓签名证书。");
run(join(tools, exe("zipalign")), ["-c", "-P", "16", "4", temp]);
const data = execFileSync(join(tools, exe("aapt")), ["dump", "badging", temp], {
  encoding: "utf8",
});
const abis = data.split("\n").find((line) => line.startsWith("native-code:"));
const config = JSON.parse(
  readFileSync(join(root, "crates/desktop/tauri.conf.json"), "utf8"),
);
const [major, minor, patch] = config.version.split(".").map(Number);
const code = major * 1_000_000 + minor * 1_000 + patch;
if (
  !/^sdkVersion:'34'$/m.test(data) ||
  Number(data.match(/^targetSdkVersion:'(\d+)'/m)?.[1] ?? 0) < 36 ||
  !data.includes("versionCode='" + code + "'") ||
  !data.includes("versionName='" + config.version + "'")
)
  throw Error(
    "APK 版本不符，最低版本必须是 Android 14，目标至少为 Android 16。",
  );
if (
  !data.includes("package: name='studio.yanzhou.writer'") ||
  !data.includes("android.permission.REQUEST_INSTALL_PACKAGES") ||
  !abis?.includes("'arm64-v8a'") ||
  !abis.includes("'x86_64'")
)
  throw Error("APK 的应用标识、更新权限或 CPU 架构不匹配。");
if (
  data.includes("application-debuggable") ||
  /android\.permission\.(?:MANAGE_EXTERNAL_STORAGE|WRITE_EXTERNAL_STORAGE|SYSTEM_ALERT_WINDOW)/.test(
    data,
  )
)
  throw Error("检测到意外的调试标记或设备权限。");
renameSync(temp, target);
writeFileSync(
  target + ".sha256",
  createHash("sha256").update(readFileSync(target)).digest("hex") +
    "  " +
    basename(target) +
    "\n",
);
recordPackage(basename(target), certificate);
console.log(abis + "\n已生成本机预览签名安装包 " + target);

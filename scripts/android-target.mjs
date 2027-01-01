// Keep the Tauri target, the generated Rust Gradle plugin and the native
// libraries inside the finished APK in agreement, including incremental builds.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const androidAbi = "arm64-v8a";
export const androidTarget = "aarch64";

export function androidProperties(properties) {
  const eol = properties.includes("\r\n") ? "\r\n" : "\n";
  const source = properties
    .split(/\r?\n/)
    .filter(
      (line) => !/^\s*(abiList|archList|targetList)(?:\s|:|=|$)/u.test(line),
    );
  while (source.at(-1) === "") source.pop();
  return [
    ...source,
    "abiList=" + androidAbi,
    "archList=arm64",
    "targetList=" + androidTarget,
    "",
  ].join(eol);
}

export function androidBuildArgs(args) {
  if (args.some((arg) => /^(?:--target(?:=|$)|-t|--split-per-abi)/u.test(arg)))
    throw Error("砚舟 Android 只构建 ARM64，请移除额外的架构参数。");
  return [
    "android",
    "build",
    "--ci",
    "--apk",
    "--target",
    androidTarget,
    ...args,
  ];
}

export function apkLibraries(entries) {
  const libraries = entries
    .split(/\r?\n/u)
    .filter((path) => path.startsWith("lib/") && !path.endsWith("/"));
  if (
    !libraries.includes("lib/" + androidAbi + "/libyanzhou_lib.so") ||
    new Set(libraries).size !== libraries.length ||
    libraries.some(
      (path) => !/^lib\/arm64-v8a\/[a-zA-Z0-9_.+-]+\.so$/u.test(path),
    )
  )
    throw Error("APK 必须只包含 ARM64 原生库和砚舟主库。");
  return libraries;
}

export function verifyArm64Elf(headers, file) {
  if (
    !/^\s*Class:\s+ELF64\s*$/mu.test(headers) ||
    !/^\s*Machine:\s+AArch64\s*$/mu.test(headers)
  )
    throw Error(file + " 不是 ARM64 的 ELF64 原生库。");
  const loads = headers.split("\n").filter((line) => /^\s*LOAD\s/u.test(line));
  if (
    !loads.length ||
    !loads.every((line) => Number(line.trim().split(/\s+/u).at(-1)) >= 16384)
  )
    throw Error(file + " 的 LOAD 段未按 16 KiB 对齐。请重新链接原生库。");
  return loads.length;
}

export function apkAbi(badging) {
  const abis = badging
    .split(/\r?\n/)
    .filter((line) => line.startsWith("native-code:"));
  if (
    abis.length !== 1 ||
    abis[0].trim() !== "native-code: '" + androidAbi + "'"
  )
    throw Error("APK 声明的 CPU 架构必须仅为 " + androidAbi + "。");
  return abis[0];
}

export const exe = (name) =>
  name + (process.platform === "win32" ? ".exe" : "");
export const java = (name) =>
  process.env.JAVA_HOME
    ? join(process.env.JAVA_HOME, "bin", exe(name))
    : exe(name);
// zipalign verifies the offsets of files in the archive. The loader also
// needs every ELF LOAD segment inside those files aligned to 16 KiB.
export function verifyLibraries(apk) {
  apk = resolve(apk);
  const ndk = process.env.NDK_HOME || process.env.ANDROID_NDK_HOME;
  if (!ndk) throw Error("请设置 NDK_HOME 以核对原生库内存页对齐。");
  const prebuilt = join(ndk, "toolchains", "llvm", "prebuilt");
  const readelf = readdirSync(prebuilt)
    .map((host) => join(prebuilt, host, "bin", exe("llvm-readelf")))
    .find(existsSync);
  if (!readelf) throw Error("找不到 NDK 中的 llvm-readelf。");
  const list = apkLibraries(
    execFileSync(java("jar"), ["tf", apk], { encoding: "utf8" }),
  );
  const dir = mkdtempSync(join(tmpdir(), "yanzhou-elf-"));
  try {
    execFileSync(java("jar"), ["xf", apk, ...list], { cwd: dir });
    for (const lib of list) {
      const headers = execFileSync(readelf, ["-h", "-lW", join(dir, lib)], {
        encoding: "utf8",
      });
      const loads = verifyArm64Elf(headers, lib);
      console.log(lib + " 的 " + loads + " 个 LOAD 段已通过 16 KiB 对齐检查。");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

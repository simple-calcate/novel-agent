import test from "node:test";
import assert from "node:assert/strict";
import {
  androidBuildArgs,
  androidProperties,
  apkAbi,
  apkLibraries,
  verifyArm64Elf,
} from "./android-target.mjs";

test("调试和发行都只构建 ARM64，保留其余 Gradle 设置", () => {
  for (const options of [[], ["--debug"], ["--verbose"]]) {
    assert.deepEqual(androidBuildArgs(options), [
      "android",
      "build",
      "--ci",
      "--apk",
      "--target",
      "aarch64",
      ...options,
    ]);
  }
  for (const option of ["--target", "-t", "--target=x86_64", "--split-per-abi"])
    assert.throws(() => androidBuildArgs([option]), /ARM64/);
  const header = "# abiList for an old release\r\norg.gradle.workers.max=3\r\n";
  const result = androidProperties(
    header +
      "abiList=arm64-v8a,x86_64\r\n archList: x86_64\r\ntargetList     i686\r\n",
  );
  assert.equal(
    result,
    header + "abiList=arm64-v8a\r\narchList=arm64\r\ntargetList=aarch64\r\n",
  );
  assert.equal(androidProperties(result), result);
  assert.equal(
    androidProperties(""),
    "abiList=arm64-v8a\narchList=arm64\ntargetList=aarch64\n",
  );
});

test("APK 不接受旧双架构、错误主库、重复条目或额外 ABI", () => {
  const lib = "lib/arm64-v8a/libyanzhou_lib.so";
  const dependency = "lib/arm64-v8a/libc++_shared.so";
  assert.deepEqual(
    apkLibraries(
      "classes.dex\r\nlib/\r\n" + lib + "\r\n" + dependency + "\r\n",
    ),
    [lib, dependency],
  );
  for (const invalid of [
    "",
    dependency,
    lib + "\n" + lib,
    lib + "\nlib/x86_64/libyanzhou_lib.so",
    lib + "\nlib/armeabi-v7a/third.so",
    lib + "\nlib/arm64-v8a/../../other.so",
  ])
    assert.throws(() => apkLibraries(invalid), /ARM64/);
  const abi = "native-code: 'arm64-v8a'";
  assert.equal(apkAbi("package: name='example'\r\n" + abi + "\r\n"), abi);
  for (const invalid of [
    "",
    abi + " 'x86_64'",
    abi + "\n" + abi,
    "native-code: 'x86'",
  ])
    assert.throws(() => apkAbi(invalid), /arm64-v8a/);
});

test("校验 ELF 机器类型、位数和每个加载段的对齐", () => {
  const aarch64 =
    " Class: ELF64\n Machine: AArch64\n LOAD 0x000000 R E 0x4000\n LOAD 0x110000 RW 0x10000";
  assert.equal(verifyArm64Elf(aarch64, "app.so"), 2);
  for (const invalid of [
    aarch64.replace("ELF64", "ELF32"),
    aarch64.replace("AArch64", "Advanced Micro Devices X86-64"),
    aarch64.replace("0x4000", "0x1000"),
    aarch64.replaceAll("LOAD", "DYNAMIC"),
  ])
    assert.throws(() => verifyArm64Elf(invalid, "app.so"), /app\.so/);
});

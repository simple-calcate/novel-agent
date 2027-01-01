// Pack a named set of binaries and instructions. Nothing in the user's
// profile, extension directory or test library belongs in the zip.
import { recordPackage } from "./release.mjs";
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
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const windows = process.platform === "win32";
const triple = windows ? "x86_64-pc-windows-msvc" : "x86_64-pc-windows-gnu";
const name = "yanzhou-windows-x64";
const out = join(root, "target", "release");
const source = join(root, "target", triple, "release");
const run = (bin, args, cwd = root) =>
  execFileSync(bin, args, {
    cwd,
    stdio: "inherit",
    env: { ...process.env, CARGO_TARGET_DIR: join(root, "target") },
  });
if (!process.env.npm_execpath)
  throw Error("请从项目根目录执行 npm run package:windows。");
run(process.execPath, [process.env.npm_execpath, "run", "build"]);
const build = ["build", "--locked", "--release", "--target", triple];
run("cargo", [
  ...build,
  "-p",
  "yanzhou",
  "--bin",
  "yanzhou",
  "--features",
  "custom-protocol",
]);
run("cargo", [...build, "-p", "yanzhou-engine", "--bin", "yz-data"]);

mkdirSync(out, { recursive: true });
const checksum = (dest, file) =>
  writeFileSync(
    dest + ".sha256",
    createHash("sha256").update(readFileSync(dest)).digest("hex") +
      "  " +
      file +
      "\n",
  );
const temp = mkdtempSync(join(out, ".pack-windows-"));
const folder = join(temp, name);
try {
  mkdirSync(join(folder, "examples"), { recursive: true });
  // webview2-com links the loader statically on MSVC and as a DLL on GNU.
  const files = ["yanzhou.exe", "yz-data.exe"];
  if (!windows) files.push("WebView2Loader.dll");
  for (const file of files) {
    const path = join(source, file);
    const bytes = readFileSync(path);
    const pe = bytes.readUInt32LE(0x3c);
    if (
      bytes.toString("ascii", 0, 2) !== "MZ" ||
      bytes.readUInt32LE(pe) !== 0x4550 ||
      bytes.readUInt16LE(pe + 4) !== 0x8664
    )
      throw Error(file + " 不是 Windows x64 程序。");
    copyFileSync(path, join(folder, file));
  }
  copyFileSync(join(root, "docs/windows.md"), join(folder, "README.md"));
  copyFileSync(
    join(root, "web/public/fonts/MaShanZheng-OFL.txt"),
    join(folder, "MaShanZheng-OFL.txt"),
  );
  copyFileSync(
    join(root, "examples/extensions/foreshadow.json"),
    join(folder, "examples/foreshadow.json"),
  );
  writeFileSync(
    join(folder, "Microsoft WebView2.url"),
    "[InternetShortcut]\r\nURL=https://developer.microsoft.com/microsoft-edge/webview2/#download-section\r\n",
  );
  const zip = name + ".zip";
  if (windows) {
    run(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$ErrorActionPreference='Stop'; Compress-Archive -LiteralPath '" +
          name +
          "' -DestinationPath '" +
          zip +
          "' -CompressionLevel Optimal",
      ],
      temp,
    );
  } else {
    run("7z", ["a", "-tzip", "-mx=9", zip, name], temp);
    run("7z", ["t", zip], temp);
  }
  const dest = join(out, zip);
  renameSync(join(temp, zip), dest);
  checksum(dest, zip);
  recordPackage(zip);
  console.log("已生成 Windows x64 压缩包 " + dest);
} finally {
  rmSync(temp, { recursive: true, force: true });
}

if (!process.argv.includes("--zip-only")) {
  const desktop = join(root, "crates", "desktop");
  const cli = join(root, "node_modules", "@tauri-apps", "cli", "tauri.js");
  const config = JSON.parse(
    readFileSync(join(desktop, "tauri.conf.json"), "utf8"),
  );
  const resources = {
    ["../../target/" + triple + "/release/yz-data.exe"]: "yz-data.exe",
    "../../docs/windows.md": "README.md",
    "../../web/public/fonts/MaShanZheng-OFL.txt": "MaShanZheng-OFL.txt",
    "../../examples/extensions/foreshadow.json": "examples/foreshadow.json",
  };
  run(
    process.execPath,
    [
      cli,
      "bundle",
      "--ci",
      "--target",
      triple,
      "--bundles",
      "nsis",
      "--config",
      JSON.stringify({ bundle: { resources } }),
    ],
    desktop,
  );
  const file = config.productName + "_" + config.version + "_x64-setup.exe";
  const setup = name + "-setup.exe";
  const dest = join(out, setup);
  const pending = join(out, "." + process.pid + "-" + setup);
  copyFileSync(join(source, "bundle", "nsis", file), pending);
  renameSync(pending, dest);
  checksum(dest, setup);
  recordPackage(setup);
  console.log("已生成简体中文安装程序 " + dest);
}

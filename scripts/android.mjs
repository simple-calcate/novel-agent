// Keep the generated Gradle project out of source control. Apply the app's
// manifest, insets and icons each time using the locked local Tauri CLI.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
const root = fileURLToPath(new URL("..", import.meta.url));
const cwd = join(root, "crates", "desktop");
const cli = join(root, "node_modules", "@tauri-apps", "cli", "tauri.js");
const main = join(cwd, "gen", "android", "app", "src", "main");
const source = join(cwd, "android");
const icons = join(root, "target", "icon-bundle");
// Keep Gradle's generated callback tied to this CLI file. An inherited npm
// lifecycle would make it call a package script from the repository root.
const env = { ...process.env };
for (const key of Object.keys(env))
  if (key.toLowerCase().startsWith("npm_")) delete env[key];
const tauri = (...args) =>
  execFileSync(process.execPath, [cli, ...args], {
    cwd,
    env,
    stdio: "inherit",
  });
if (
  !existsSync(join(main, "AndroidManifest.xml")) ||
  process.argv.includes("--init")
)
  tauri("android", "init", "--ci", "--skip-targets-install");
// Tauri writes minSdk as a literal at init time. Upgrade existing generated
// projects too, without dropping their signing or Gradle customisations.
const minSdk = JSON.parse(readFileSync(join(cwd, "tauri.conf.json"), "utf8"))
  .bundle.android.minSdkVersion;
if (minSdk !== 34) throw Error("最低支持版本应为 Android 14（API 34）。");
const gradleFile = join(main, "../../build.gradle.kts");
const gradle = readFileSync(gradleFile, "utf8");
const field = /^(\s*minSdk\s*=\s*)\d+\s*$/gm;
if (gradle.match(field)?.length !== 1)
  throw Error("未找到唯一的 minSdk 声明，请重新初始化安卓工程。");
const upgraded = gradle.replace(field, (_, prefix) => prefix + minSdk);
if (gradle !== upgraded) writeFileSync(gradleFile, upgraded);
tauri("icon", join(root, "web", "public", "mark.svg"), "-o", icons);
cpSync(join(icons, "android"), join(main, "res"), { recursive: true });
cpSync(join(source, "res"), join(main, "res"), { recursive: true });
const copy = (name, ...dirs) => {
  const folder = join(main, ...dirs);
  mkdirSync(folder, { recursive: true });
  copyFileSync(join(source, name), join(folder, name));
};
copy("AndroidManifest.xml");
copy("MainActivity.kt", "java", "studio", "yanzhou", "writer");
copy("InstallUpdatePlugin.kt", "java", "studio", "yanzhou", "writer");
copy("update-bridge.pro");
copy("file_paths.xml", "res", "xml");
copy("local_only.xml", "res", "xml");

if (!process.argv.includes("--init")) {
  const args = process.argv.slice(2);
  tauri(
    "android",
    "build",
    "--ci",
    "--apk",
    "--target",
    "aarch64",
    "x86_64",
    ...args,
  );
  if (!args.includes("--debug") && !args.includes("-d"))
    await import("./seal-android.mjs");
}

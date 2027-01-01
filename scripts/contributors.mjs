// Refresh once per release. Reading the credits never contacts GitHub.
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  unlinkSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { credits } from "./people.mjs";
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const repo = "simple-calcate/novel-agent";
const records = JSON.parse(
  execFileSync(
    "gh",
    [
      "api",
      "--paginate",
      "--slurp",
      "repos/" + repo + "/contributors?per_page=100",
    ],
    { encoding: "utf8" },
  ),
).flat();
const people = credits(records);
if (!people.length) throw Error("没有找到可显示的个人账号，请检查数据源。");
const files = new Map();
for (const a of people) {
  const img = await fetch(
    "https://avatars.githubusercontent.com/u/" + a.id + "?v=4&s=256",
    { redirect: "error", signal: AbortSignal.timeout(15000) },
  );
  const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[
    img.headers.get("content-type")
  ];
  if (!img.ok || !ext) throw Error("无法读取头像。");
  const data = Buffer.from(await img.arrayBuffer());
  if (!data.length || data.length > 512 * 1024) throw Error("头像大小异常。");
  a.avatar = a.id + "." + ext;
  files.set(a.avatar, data);
}
const readme = readFileSync("README.md", "utf8");
const section = /<!-- contributors:start -->[\s\S]*?<!-- contributors:end -->/;
if (!section.test(readme)) throw Error("README 中找不到贡献者区。");
const gallery = people.map(({ name, count, size, avatar }) => {
  const label = name + " · " + count + " 次提交";
  return (
    '<a href="https://github.com/' +
    name +
    '"><img src="web/public/contributors/' +
    avatar +
    '" width="' +
    size +
    '" alt="' +
    label +
    '" title="' +
    label +
    '"></a>'
  );
});
const summary = [
  "<!-- contributors:start -->",
  gallery.join("\n"),
  "",
  "感谢每一位参与砚舟开发的人。头像按 [GitHub 个人账号的提交次数](https://github.com/" +
    repo +
    "/graphs/contributors) 缩放，已排除常见自动化账号。应用内可在「设置 → 关于」离线查看。",
  "<!-- contributors:end -->",
].join("\n");
const dir = "web/public/contributors/";
mkdirSync(dir, { recursive: true });
for (const [name, data] of files) writeFileSync(dir + name, data);
writeFileSync(
  "web/src/shared/contributors.json",
  JSON.stringify(people, null, 2) + "\n",
);
writeFileSync("README.md", readme.replace(section, summary));
for (const name of readdirSync(dir))
  if (/^\d+\.(png|jpg|webp)$/.test(name) && !files.has(name))
    unlinkSync(dir + name);
console.log("项目贡献者共 " + people.length + " 人。");

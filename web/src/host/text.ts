import type { InitialChapter } from "./protocol";
export function count(text: string) {
  let n = 0;
  for (const char of text) if (!/\p{White_Space}/u.test(char)) n++;
  return n;
}
export const number = (n: number) => new Intl.NumberFormat("zh-CN").format(n);
export function humanDate(ms: number) {
  if (!ms) return "内置示例";
  const then = new Date(ms),
    now = new Date();
  if (then.toDateString() === now.toDateString())
    return (
      "今天 " +
      then.toLocaleTimeString("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    );
  return then.toLocaleDateString("zh-CN", {
    year: now.getFullYear() === then.getFullYear() ? undefined : "numeric",
    month: "short",
    day: "numeric",
  });
}
export function splitChapters(
  raw: string,
  markdown: boolean,
): InitialChapter[] {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!text.trim()) throw Error("文件中没有正文。");
  if (text.includes("\u0000")) throw Error("请先将文稿另存为 UTF-8 文本。");
  const lines = text.split("\n");
  const parts: InitialChapter[] = [];
  const chinese =
    /^第[0-9０-９一二三四五六七八九十百千万零〇两]+[章回节卷部](?:\s|[、：:·.．—-]|$).{0,130}$/u;
  let title = "",
    body: string[] = [];
  function push(anotherHeading = false) {
    // Strip only the Markdown separators added by the Rust exporter. Retain the
    // author's own blank lines and sub-headings inside each chapter.
    const start = markdown && title && body[0] === "" ? 1 : 0;
    const end =
      markdown && anotherHeading && body.at(-1) === ""
        ? body.length - 1
        : body.length;
    const value = body.slice(start, end).join("\n");
    if (title || value.trim())
      parts.push({ title: title || "序章", body: value });
  }
  const usesH2 = markdown && lines.some((s) => /^##\s+/.test(s));
  for (const line of lines) {
    const heading = markdown
      ? line.match(usesH2 ? /^##\s+(.+)$/u : /^#{1,3}\s+(.+)$/u)
      : null;
    if (usesH2 && !title && !body.length && /^#\s+/.test(line)) continue;
    if (heading || (!markdown && chinese.test(line.trim()))) {
      push(true);
      title = Array.from((heading?.[1] ?? line).trim())
        .slice(0, 160)
        .join("");
      body = [];
    } else body.push(line);
  }
  push();
  if (!parts.length) throw Error("没有找到可导入的正文。");
  if (parts.length === 1 && !title) parts[0].title = "第一章";
  return parts;
}
/** UI shape check only. The engine verifies cross-references, lengths and word counts
 * inside the restore boundary. yz-data replay also emits a standalone Snapshot. */
export function parseBackup(text: string): import("./protocol").Backup {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw Error("不是有效的 JSON 作品包。");
  }
  const backup =
    parsed?.doc && parsed?.bodies && parsed.schema === undefined
      ? { schema: 1, snapshot: parsed }
      : parsed;
  const doc = backup?.snapshot?.doc,
    d = doc?.details;
  if (
    backup?.schema !== 1 ||
    !doc ||
    !Array.isArray(doc.chapters) ||
    !Array.isArray(doc.cards) ||
    !d ||
    !["title", "cover", "genre", "synopsis"].every(
      (k) => typeof d[k] === "string",
    ) ||
    !Number.isSafeInteger(d.goal) ||
    !backup.snapshot.bodies
  )
    throw Error("无法识别作品包。请选择砚舟导出的 JSON 备份。");
  return backup;
}

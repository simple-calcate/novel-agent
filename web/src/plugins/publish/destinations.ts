import { invoke } from "@tauri-apps/api/core";
import { native } from "../../host/bridge";
import type { PublicationStage, Typesetting } from "../../host/protocol";

export const sites = {
  qidian: {
    name: "起点中文网",
    portal: "https://write.qq.com/",
    help: "https://help.yuewen.com/help?siteId=2",
    guide: "作家专区 → 作品管理 → 写新章节",
    hint: "核对分卷、章名和正文，可先存为草稿。",
  },
  fanqie: {
    name: "番茄小说",
    portal: "https://fanqienovel.com/writer/zone",
    help: "https://fanqienovel.com/writer/zone/article/7455639656860762137",
    guide: "作家专区 → 工作台 → 去写章节",
    hint: "粘贴后核对章名、作品信息和发布时间，再确认提交审核。",
  },
  custom: {
    name: "其他网站",
    portal: "",
    help: "",
    guide: "打开常用的作家后台",
    hint: "可直接复制，或下载 TXT 后在目标网站导入。",
  },
} as const;
export type Site = keyof typeof sites;
export const stages: Record<PublicationStage, string> = {
  planned: "计划发布",
  submitted: "已提交",
  published: "已发布",
};
export const formats: Record<Typesetting, string> = {
  original: "保留原排版",
  indented: "段首空两格",
  compact: "每段一行",
  spaced: "段间空一行",
};

export function address(raw: string) {
  if (
    raw.length > 2048 ||
    /[\u0000-\u001f\u007f]/.test(raw) ||
    !/^https:\/\//i.test(raw)
  )
    return;
  try {
    const url = new URL(raw);
    if (
      url.protocol === "https:" &&
      url.hostname &&
      !url.username &&
      !url.password &&
      url.href.length <= 2048
    )
      return url;
  } catch {
    /* Show inline validation until the address is complete. */
  }
}

export async function openWebsite(raw: string) {
  const url = address(raw);
  if (!url) throw Error("请输入不含账号或密码的 HTTPS 网址。");
  if (native) return invoke<void>("open_portal", { address: url.href });
  window.open(url.href, "_blank", "noopener,noreferrer");
}

export function checks(
  title: string,
  body: string,
  words: number,
  site: Site,
  first: boolean,
) {
  const result: string[] = [];
  if (!title.trim()) result.push("请补充章名。");
  if (!words) result.push("本章还没有可发布的正文。");
  if (
    /(?:\bTODO\b|\bFIXME\b|【(?:待补|待写|待改|占位)[^】]*】|\[待(?:补|写|改)\])/iu.test(
      body,
    )
  )
    result.push("正文里有待补标记，请核对。");
  if (words > 0 && words < 1000 && site === "qidian" && first)
    result.push(
      "起点标准小说的新书审核要求正文分卷首章满 1,000 字，字数以平台为准。",
    );
  if (words > 20_000 && site === "qidian")
    result.push("起点单章上限为 20,000 字，建议分章后再交稿。字数以平台为准。");
  if (words > 0 && words < 1000 && site === "fanqie")
    result.push("正文不足 1,000 字，可先保存为草稿。");
  return result;
}

export const localTime = (date: number) => {
  const value = new Date(date);
  return new Date(date - value.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
};

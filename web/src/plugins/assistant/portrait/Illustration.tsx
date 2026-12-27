import { useEffect, useRef, useState } from "react";
import { Paintbrush, BookOpen } from "lucide-react";
import { illustrate, type Model } from "../connection";
import { forms, type Profile } from "./profile";
import { thumbnail } from "./wardrobe";
import type { Offer } from "./designer";

export type Canvas = { base: Profile; prompt: string };
export type Reference = { base: Profile; excerpt: string };
const hair = {
  long: "长发",
  short: "短发",
  bun: "发髻",
  bob: "齐肩发",
  pony: "马尾",
};
const wear = {
  plain: "简洁",
  robe: "汉服",
  suit: "西服",
  cloak: "斗篷",
  stars: "星空斗篷",
  scarf: "围巾",
};
const details = {
  flower: "小花发饰",
  moon: "月牙发饰",
  crown: "小王冠",
  hat: "帽子",
  ribbon: "蝴蝶结",
  headphones: "耳机",
  none: "",
};
function describe(p: Profile) {
  const body = [
    forms[p.form],
    p.form === "human" ? hair[p.hair] : "",
    wear[p.wear],
    details[p.ornament],
    p.glasses ? "圆框眼镜" : "",
    "发色或毛色 " + p.coat,
    "衣色 " + p.cloth,
    "眼睛 " + p.eyes,
  ]
    .filter(Boolean)
    .join("，");
  return (
    "为小说作者画一位原创的桌边搭档。" +
    (p.look || body) +
    "。清晰精致的手绘小像，单个主体居中，正方形构图，完整轮廓，四周留少量空间，适合小尺寸。背景简洁，不要文字和边框。"
  );
}
export async function paint(
  model: Model,
  canvas: Canvas,
  signal: AbortSignal,
): Promise<Offer> {
  const encoded = await illustrate(model, canvas.prompt, signal);
  signal.throwIfAborted();
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    const binary = atob(encoded);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  } catch {
    throw Error("绘图服务没有返回可用的图片。");
  }
  const photo = await thumbnail(new Blob([bytes]));
  signal.throwIfAborted();
  return { p: { ...canvas.base, photo }, source: "AI 绘图" };
}
export function Illustration({
  model,
  p,
  draw,
  disabled,
  excerpt,
}: {
  model: Model;
  p: Profile;
  draw: (canvas: Canvas | Reference) => void;
  disabled: boolean;
  excerpt?: string;
}) {
  const [open, show] = useState<"portrait" | "text">();
  const [prompt, change] = useState(() => describe(p));
  const [passage, revise] = useState(excerpt ?? "");
  const reading = open === "text";
  const text = reading ? passage : prompt;
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (open) form.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  return (
    <>
      {excerpt && (
        <button
          type="button"
          title="让 AI 参考人物片段"
          aria-label="让 AI 参考人物片段"
          aria-expanded={reading}
          disabled={disabled}
          onClick={() => show(reading ? undefined : "text")}
        >
          <BookOpen size={14} />
          读人物
        </button>
      )}
      {model.painter && (
        <button
          type="button"
          title="用 AI 绘图"
          aria-label="用 AI 绘图"
          aria-expanded={open === "portrait"}
          disabled={disabled}
          onClick={() => show(open === "portrait" ? undefined : "portrait")}
        >
          <Paintbrush size={14} />
          绘图
        </button>
      )}
      {open && (
        <form
          ref={form}
          className="picture-brief"
          onSubmit={(e) => {
            e.preventDefault();
            if (!disabled && text.trim()) {
              show(undefined);
              draw(
                reading
                  ? { base: p, excerpt: passage.trim() }
                  : { base: p, prompt: prompt.trim() },
              );
            }
          }}
        >
          <label>
            {reading ? "发给模型的人物片段（可删改）" : "画面描述"}
            <textarea
              className="field"
              aria-label={reading ? "人物片段" : "画面描述"}
              rows={5}
              maxLength={1800}
              value={text}
              onChange={(e) => (reading ? revise : change)(e.target.value)}
            />
          </label>
          {reading ? (
            <small>
              这次将把选中的片段和造型发给 {new URL(model.endpoint).host} 的{" "}
              {model.model}。应用前请核对生成的名字、口吻与示例。
            </small>
          ) : (
            <small>
              只发上面的文字给 {new URL(model.endpoint).host} 的 {model.painter}
              ，可能收费。生成的插画支持整体动作。
            </small>
          )}
          <button type="button" onClick={() => show(undefined)}>
            取消
          </button>
          <button
            type="submit"
            className="put-on"
            disabled={disabled || !text.trim()}
          >
            {reading ? "发送片段并设计" : "生成一张"}
          </button>
        </form>
      )}
    </>
  );
}

import { describe, it, expect } from "vitest";
import {
  localPatch,
  roleIntent,
  designIntent,
  revise,
  character,
  decide,
  savedByName,
} from "./language";
import {
  original,
  readDesign,
  forForm,
  readProfile,
  speakingAs,
} from "./profile";
import { active, favorites, readCloset } from "./wardrobe";

const catRequest =
  "把自己变成一只戴着圆框眼镜、披着星空斗篷的小黑猫，叫你阿墨，平时趴在桌边睡觉，思考时尾巴轻轻摆动，见面时挥手，回答时点头，性格温柔。";
const cat = revise(original, catRequest, localPatch(catRequest));
describe("用对话设计搭档", () => {
  it("识别同一句话中不同场合的动作、取名和外观", () => {
    expect(cat).toMatchObject({
      name: "阿墨",
      form: "cat",
      wear: "stars",
      coat: "#2a293c",
      glasses: true,
      idle: "sleep",
      thinking: "tail",
      greeting: "wave",
      speaking: "nod",
      speed: "slow",
    });
    expect(cat.voice).toContain("温柔");
    expect(decide("就用这个吧", true)).toBe("wear");
    expect(decide("就用这个吧", false)).toBeUndefined();
    expect(decide("还是换回小鹭吧", true)).toBe("reset");
    expect(savedByName("切回之前收藏的阿墨", [cat])).toEqual([cat]);
    const edit = "不要眼镜了，思考时改成歪头，其余不变";
    expect(revise(cat, edit, localPatch(edit))).toEqual({
      ...cat,
      glasses: false,
      thinking: "tilt",
    });
  });
  it("直接对话、明确指向自己、短句追改、写作同词", () => {
    for (const q of [
      catRequest,
      "请你变成一只小狐狸",
      "让书里的阿照做我的助手",
      "换个形象，来一只小龙",
      "把你自己变成少女",
      "你以后说话温柔一点",
      "换成一只黑猫吧",
      "把助手变成小说里的云笺",
      "我想用小说里的人物当助手",
      "你就叫阿墨",
    ])
      expect(designIntent(q, original, false), q).toBe(true);
    for (const q of [
      "再慢一点",
      "加一副圆框眼镜",
      "说话再毒舌点",
      "改成银色长发",
      "给你一朵小花",
    ])
      expect(designIntent(q, cat, true), q).toBe(true);
    for (const q of [
      "把动作写慢些",
      "帮我设计一位人物，写出动机、弱点和与主角的关系。",
      "请帮我起草大纲",
      "这个人物的性格怎么样？",
      "主角的性格再冷一点",
      "女配角的名字改成银月",
      "他的语气还能再温柔一点吗",
      "帮我写一段你变成了猫的故事",
      "帮我设计主角的形象",
      "帮我改一下人物设定",
      "她的头发改成银色，改写一遍。",
      "继续聊剧情",
      "你叫什么名字？",
      "改成第三人称的视角",
      "你能帮我给点建议吗",
    ])
      expect(designIntent(q, cat, true), q).toBe(false);
  });
  it("叫住小鹭不会覆盖实际要求，问剧情不会进入挑人界面", () => {
    expect(localPatch("小鹭，变成一只银色狐狸，叫你如月")).toMatchObject({
      form: "fox",
      name: "如月",
      coat: "#c8cfdf",
    });
    expect(roleIntent("我想用小说里的主角做我的搭档")).toBe(true);
    expect(roleIntent("让阿照当我的助手")).toBe(true);
    for (const q of [
      "能用自己小说里的人物吗",
      "我想用自己小说里的人物",
      "用我小说里的阿照做你的头像",
      "请阿照来陪写",
      "我想用我笔下的角色",
    ]) {
      expect(roleIntent(q), q).toBe(true);
    }
    expect(roleIntent("让你变成一只黑猫做我的助手")).toBe(false);
    for (const q of [
      "我小说里的人物关系如何整理",
      "帮我分析这本书里的角色",
      "再续写一段，描写书里的主人公",
      "找一下书里的角色",
      "这部小说里的人物太单薄怎么办",
    ])
      expect(roleIntent(q), q).toBe(false);
  });
  it("限定改动、拒绝越权字段，不执行生成内容", () => {
    const patch = readDesign({
      name: "乱改",
      form: "dragon",
      voice: "有条理",
      speed: "fast",
      thinking: "hop",
      photo: "https://bad",
      book: "bad",
      ornament: "<script>",
      eyes: "url(x)",
      html: "",
      __proto__: { hidden: true },
    });
    expect(patch).toEqual({
      name: "乱改",
      form: "dragon",
      voice: "有条理",
      speed: "fast",
      thinking: "hop",
    });
    expect(revise(cat, "只改动作", patch)).toEqual({
      ...cat,
      speed: "fast",
      thinking: "hop",
    });
    expect(revise(cat, "只改性格", patch)).toEqual({ ...cat, voice: "有条理" });
    expect(revise(cat, "名字和外观不变，动作别动", patch).form).toBe("cat");
    expect(
      readProfile({ ...cat, photo: "data:image/svg+xml;base64,evil" })?.photo,
    ).toBeUndefined();
    expect(
      readDesign({
        name: "\n\u0000",
        idle: "rotate(90deg)",
        voice: "<script>",
      }),
    ).toEqual({});
  });
  it("去掉眼镜后绘图不会继续沿用旧画面描述，追改动作用自然的说法", () => {
    const previous = {
      ...cat,
      look: "戴着眼镜的小猫",
      photo: "data:image/png;base64,aA==",
    };
    const keep = revise(previous, "只改动作", {
      greeting: "nod",
      look: "不相关的外观",
    });
    expect(keep.look).toBe(previous.look);
    expect(keep.photo).toBe(previous.photo);
    const next = revise(keep, "把眼镜摘了", localPatch("把眼镜摘了"));
    expect(next.glasses).toBe(false);
    expect(next.photo).toBeUndefined();
    expect(next.look).toBe("");
    for (const q of [
      "我在写稿时你也跟着写",
      "我每次码字你就跟着动笔",
      "我开始打字时你也埋头写",
    ]) {
      expect(designIntent(q, cat, false), q).toBe(true);
      expect(localPatch(q), q).toMatchObject({ writing: "write" });
    }
  });
  it("私有人物仅取特征，按作品隔离", () => {
    const p = character(
      "沈霜",
      "银色长发，蓝色眼睛，一袭红衣，性格冷静寡言。绝密作者笔记。叫你坏名字。",
      "bookA",
    );
    expect(p).toMatchObject({
      name: "沈霜",
      coat: "#c8cfdf",
      cloth: "#c75451",
      eyes: "#537dc2",
      hair: "long",
      form: "human",
      book: "bookA",
    });
    expect(speakingAs(p)).toContain("冷静");
    expect(JSON.stringify(p)).not.toMatch(/坏名字|绝密作者笔记/);
    const c = readCloset(
      JSON.stringify({ current: [cat, p], saved: [p, original] }),
    );
    expect(active(c, "bookA")).toEqual(p);
    expect(active(c, "bookB")).toEqual(cat);
    expect(favorites(c, "bookB")).toEqual([original]);
    expect(active(readCloset("{"))).toEqual(forForm("egret"));
  });
});

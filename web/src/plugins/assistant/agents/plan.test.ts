import { describe, it, expect } from "vitest";
import { clarification, decodePlan, planFor, primary } from "./plan";
import { destination, teamTarget, type Activity } from "./routing";

describe("按作者的交付目标分工", () => {
  it("只写一份东西时不因为出现多个名词或附带约束而额外分工", () => {
    for (const text of [
      "请帮我起草一份下一章的大纲，围绕人物目标、阻力和结尾转折展开。",
      "请帮我设计一位人物，写出动机、弱点和与主角的关系。",
      "根据人物小传写大纲",
      "帮我写大纲，记得安排雾桥的伏笔",
      "只写正文，同时提到人物和时间线",
    ])
      expect(planFor(text, "auto")).toMatchObject({ tasks: [{ goal: text }] });
    expect(primary("根据人物小传写大纲")).toBe("outline");
    expect(planFor("先梳理时间线，再写大纲", "single")).toMatchObject({
      tasks: [{ role: "time" }],
    });
    expect(planFor("只聊聊，人物如何出场", "auto")).toBe("talk");
  });
  it("明确的并发、依赖和委托规划", () => {
    expect(planFor("先梳理时间线，再写大纲", "auto")).toMatchObject({
      series: true,
      tasks: [{ role: "time" }, { role: "outline" }],
    });
    expect(planFor("分别整理人物、大纲和时间线", "auto")).toMatchObject({
      series: false,
      tasks: [{ role: "person" }, { role: "outline" }, { role: "time" }],
    });
    expect(planFor("请写大纲和人物", "auto")).toMatchObject({
      tasks: [{ role: "outline" }, { role: "person" }],
    });
    expect(planFor("请分工，写出两种结局", "auto")).toBe("plan");
    expect(planFor("全面审稿", "auto")).toBe("plan");
  });
  it("外部回复只能安排白名单角色和三个以内的子任务，不能扩大权限", () => {
    const one = { role: "person", goal: "核对年龄" };
    const read = (...tasks: unknown[]) =>
      decodePlan(JSON.stringify({ series: false, tasks }));
    expect(read({ ...one, tools: ["x"] })).toEqual({
      series: false,
      tasks: [one],
    });
    for (const role of ["constructor", "__proto__", "shell", "lead"])
      expect(read({ ...one, role })).toBeUndefined();
    expect(read(one, one)).toBeUndefined();
    expect(
      read(...[1, 2, 3, 4].map((n) => ({ ...one, goal: "年龄" + n }))),
    ).toBeUndefined();
    expect(read({ ...one, goal: "" })).toBeUndefined();
    expect(read({ ...one, goal: "字".repeat(421) })).toBeUndefined();
    expect(decodePlan("已经安排好了")).toBeUndefined();
    expect(
      clarification(
        '{"askAuthor":"她知道吗？","choices":["是","否","否","<img>"]}',
      ),
    ).toEqual({ text: "她知道吗？", choices: ["是", "否"] });
    expect(
      clarification('{"askAuthor":"发给我","tools":true}'),
    ).toBeUndefined();
  });
});
const person: Activity = {
  id: "a",
  job: "p",
  label: "人物",
  role: "person",
  phase: "running",
  title: "动机",
};
const time: Activity = {
  id: "a",
  job: "t",
  label: "时间线",
  role: "time",
  phase: "running",
  title: "前文",
};
const talk: Activity = {
  id: "b",
  job: "m",
  label: "主对话",
  phase: "running",
  title: "主对话",
};
describe("进行中的即时引导", () => {
  it("随时接话、打断、明确另开工作，模糊的停止或更正先选对象", () => {
    expect(destination("补充，换成第三人称", [person, talk])).toMatchObject({
      type: "guide",
      job: "p",
    });
    expect(destination("你觉得这个节奏好吗？", [time])).toEqual({
      type: "new",
      mode: "talk",
    });
    expect(destination("另开一项写人物小传", [person])).toEqual({
      type: "new",
      mode: "auto",
    });
    expect(destination("正在写什么", [person], "talk")).toEqual({
      type: "new",
      mode: "talk",
    });
    expect(destination("现在做到哪了？", [time, talk])).toEqual({
      type: "status",
    });
    expect(destination("先停", [person, time])).toEqual({
      type: "choose",
      action: "stop",
    });
    expect(destination("别暴露真相", [person, time])).toEqual({
      type: "choose",
      action: "guide",
    });
    expect(destination("先把人物停下", [person, time])).toMatchObject({
      type: "stop",
      job: "p",
    });
    expect(destination("全部停止", [person, time])).toMatchObject({
      type: "stop",
      job: "*",
    });
    expect(destination("请停下脚步，听我说", [person])).not.toMatchObject({
      type: "stop",
    });
    expect(teamTarget([time, person, talk])).toMatchObject({ job: "a" });
    expect(teamTarget([time, { ...person, id: "c" }])).toBeUndefined();
  });
});

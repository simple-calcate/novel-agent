import { once } from "node:events";
import { createServer, type Server, type ServerResponse } from "node:http";
import { test, expect, type Page } from "@playwright/test";
import type {
  Message,
  ToolCall,
} from "../web/src/plugins/assistant/connection";
import type { FollowList } from "../web/src/host/protocol";
import { resumeWriting } from "./preferences";

type Request = {
  messages: Message[];
  model: string;
  stream: boolean;
  tools?: unknown[];
};
type Exchange = { call: Request; res: ServerResponse };
let server: Server;
let endpoint: string;
let bookId: string;
let requests: Exchange[];
test.beforeEach(resumeWriting);
test.beforeEach(async ({ page }) => {
  requests = [];
  server = createServer(async (req, res) => {
    if (req.url !== "/v1/chat/completions") {
      res.writeHead(404).end();
      return;
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push({ call: JSON.parse(body), res });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const info = server.address();
  if (!info || typeof info === "string") throw Error();
  endpoint = "http://127.0.0.1:" + info.port + "/v1";
  const result = await page.request.post("/api/v1/book.create", {
    headers: { "x-yanzhou": "1" },
    data: {
      details: {
        title: "照江" + info.port,
        genre: "悬疑",
        cover: "ink",
        goal: 0,
        synopsis: "",
      },
      origin: "original",
      recording: true,
      chapters: [
        {
          title: "落潮",
          body: "石阶上有一枚银扣。\n// 未公开的线索\n沈霜回来了。",
        },
      ],
    },
  });
  expect(result.ok()).toBeTruthy();
  const p = (await result.json()).result;
  bookId = p.doc.id;
  const seeded = await page.request.post("/api/v1/manuscript.commit", {
    headers: { "x-yanzhou": "1" },
    data: {
      id: bookId,
      revision: p.revision,
      session: "agent-seed",
      requestId: "seed",
      steps: [
        {
          at: Date.now(),
          op: {
            type: "putCard",
            card: {
              id: "shen",
              category: "person",
              title: "沈霜",
              chapter: p.doc.active,
              content: "沈霜天生不识字。",
              updatedAt: Date.now(),
            },
          },
        },
      ],
    },
  });
  expect(seeded.ok()).toBeTruthy();
  await page.clock.install({ time: new Date() });
  await page.goto("/");
  await expect(page.getByRole("textbox", { name: "章节正文" })).toBeFocused();
  await page.keyboard.press("Alt+a");
  await button(page, "连接写作模型").click();
  await page.getByLabel("接口地址").fill(endpoint);
  await page.getByLabel("模型名称").fill("lead");
  await page.locator(".worker-settings summary").click();
  await page.getByLabel("子对话模型").fill("worker");
});
test.afterEach(() => {
  server.closeAllConnections();
  server.close();
});
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).first();
const input = (page: Page) => page.locator(".ask textarea");
async function ready(
  page: Page,
  options: { series?: boolean; stream?: boolean; read?: boolean } = {},
) {
  if (options.series)
    await page.getByRole("switch", { name: "子任务逐项处理" }).click();
  if (options.stream)
    await page.getByRole("switch", { name: "边生成边显示" }).click();
  await button(page, "保存并打开对话").click();
  await expect(input(page)).toBeFocused();
  if (options.read) {
    await page.locator(".ai-access summary").click();
    await page.getByLabel("允许查目录").check();
    await page.locator(".ai-access summary").click();
  }
  expect(requests).toHaveLength(0);
}
async function ask(page: Page, text: string) {
  await input(page).fill(text);
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("");
}
async function sent(n: number) {
  await expect.poll(() => requests.length).toBe(n);
  return requests[n - 1].call;
}
function reply(n: number, content: string | null, tool_calls?: ToolCall[]) {
  const message: Message = { role: "assistant", content, tool_calls };
  requests[n - 1].res
    .writeHead(200, { "content-type": "application/json" })
    .end(JSON.stringify({ choices: [{ message }] }));
}
function tool(
  name: ToolCall["function"]["name"],
  args: unknown = {},
): ToolCall {
  return {
    id: "t" + requests.length,
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  };
}
async function mode(page: Page, name: string) {
  await button(page, "选择发送方式").click();
  await button(page, name).click();
}
const system = (r: Request) => r.messages[0].content;
const job = (page: Page, name: string) =>
  page
    .locator(".work-step")
    .filter({ has: page.locator(".work-name b", { hasText: name }) })
    .last();

test("主对话随时可用，作者即时补充保留已查阅资料，旧方向的迟到回复失效", async ({
  page,
}) => {
  await ready(page, { read: true });
  await ask(page, "帮我写下章大纲");
  const a = await sent(1);
  expect(a.model).toBe("worker");
  expect(system(a)).toContain("独立的写作子对话中负责「大纲」");
  await expect(job(page, "大纲")).toHaveAttribute("data-phase", "running");
  reply(1, null, [tool("read_chapter")]);
  const read = await sent(2);
  expect(JSON.stringify(read)).toContain("银扣");
  expect(JSON.stringify(read)).not.toContain("未公开的线索");
  await ask(page, "你觉得结尾要怎么留白？");
  const main = await sent(3);
  expect(main.model).toBe("lead");
  expect(main.tools).toBeUndefined();
  expect(system(main)).toContain("主对话协调者");
  expect(JSON.stringify(main)).not.toContain("银扣");
  await ask(page, "现在做到哪了？");
  await expect(page.locator(".tailor-note").last()).toContainText(
    "大纲 · 进行中",
  );
  expect(requests).toHaveLength(3);
  await input(page).fill("补充，别让她知道真相");
  await expect(button(page, "选择发送方式")).toContainText("补充给大纲");
  await input(page).press("Enter");
  const revised = await sent(4);
  expect(revised.model).toBe("worker");
  expect(revised.messages.at(-1)?.content).toContain("别让她知道真相");
  expect(revised.messages.filter((m) => m.role === "tool")).toEqual(
    read.messages.filter((m) => m.role === "tool"),
  );
  expect(JSON.stringify(revised)).not.toContain("留白");
  await expect.poll(() => requests[1].res.destroyed).toBe(true);
  reply(2, "作废的答复");
  reply(3, "结尾留一道脚步声。");
  await expect(page.locator(".ai-answer")).toContainText("脚步声");
  reply(4, null, [
    tool("propose_card", {
      title: "踏雪",
      category: "outline",
      content: "她把银扣放回原处。",
    }),
  ]);
  await sent(5);
  await expect(page.getByLabel("建议内容")).toHaveCount(0);
  reply(5, "大纲只提示读者。");
  await expect(page.getByLabel("建议内容")).toHaveValue("她把银扣放回原处。");
  await expect(page.locator(".conversation")).not.toContainText("作废的答复");
  await expect(job(page, "大纲")).toContainText("别让她知道真相");
  await button(page, "追问大纲").click();
  await ask(page, "还有更克制的写法吗？");
  const follow = await sent(6);
  expect(system(follow)).toContain("负责「大纲」");
  expect(JSON.stringify(follow)).toContain("银扣放回原处");
  expect(JSON.stringify(follow)).not.toContain("脚步声");
  expect(follow.messages.filter((m) => m.role === "tool")).toHaveLength(0);
  reply(6, "用雪痕代替对白。");
  await expect(page.locator(".ai-answer").last()).toContainText("雪痕");
});

test("三个子对话隔离并发，排队、单独重试和主对话汇总", async ({ page }) => {
  await ready(page);
  await ask(page, "分别整理人物、大纲和时间线");
  const a = await sent(2);
  expect(a.model).toBe("worker");
  expect(requests.map((x) => system(x.call)).join("")).toMatch(/大纲/u);
  const person = requests.findIndex((x) =>
    system(x.call)?.includes("负责「人物」"),
  );
  expect(person).toBeGreaterThan(-1);
  const outline = 1 - person;
  await expect(job(page, "时间线")).toHaveAttribute("data-phase", "queued");
  await button(page, "正在处理的任务").click();
  await expect(page.locator(".work-list b")).toHaveCount(3);
  await button(page, "定位大纲").click();
  reply(person + 1, "沈霜不识字。");
  const third = await sent(3);
  expect(system(third)).toContain("负责「时间线」");
  expect(JSON.stringify(third)).not.toContain("不识字");
  requests[outline].res.writeHead(503).end();
  await expect(job(page, "大纲")).toHaveAttribute("data-phase", "failed");
  reply(3, "卯时返城。");
  await expect(job(page, "时间线")).toHaveAttribute("data-phase", "done");
  expect(requests).toHaveLength(3);
  await button(page, "重试大纲").click();
  const retry = await sent(4);
  expect(system(retry)).toContain("负责「大纲」");
  expect(JSON.stringify(retry)).not.toContain("卯时");
  reply(4, "揭开信封。");
  const lead = await sent(5);
  expect(lead.model).toBe("lead");
  expect(lead.tools).toBeUndefined();
  for (const fragment of ["卯时", "不识字", "揭开信封"])
    expect(lead.messages.at(-1)?.content).toContain(fragment);
  reply(5, "让她先认出信封上的印记。");
  await expect(page.locator(".conversation-turn > .ai-answer")).toContainText(
    "印记",
  );
  await button(page, "查看人物过程").click();
  await expect(job(page, "人物").locator(".ai-answer")).toBeVisible();
  await expect(button(page, "正在处理的任务")).toHaveCount(0);
});

test("按顺序处理，等作者决定时可另聊，后一步只接收前一步公开结果", async ({
  page,
}) => {
  await ready(page);
  await ask(page, "先梳理时间线，再写大纲");
  const first = await sent(1);
  expect(system(first)).toContain("负责「时间线」");
  reply(
    1,
    JSON.stringify({
      askAuthor: "她是何时回城的？",
      choices: ["天亮时", "深夜"],
    }),
  );
  await expect(job(page, "时间线")).toHaveAttribute("data-phase", "asking");
  await expect(job(page, "大纲")).toHaveAttribute("data-phase", "planned");
  await mode(page, "只聊聊");
  await ask(page, "关于城门帮我想个细节");
  const talk = await sent(2);
  expect(talk.model).toBe("lead");
  expect(talk.tools).toBeUndefined();
  reply(2, "门上有浅痕。");
  await expect(page.locator(".ai-answer")).toContainText("浅痕");
  await input(page).fill("还没写完的问题");
  await button(page, "天亮时").click();
  await expect(input(page)).toHaveValue("还没写完的问题");
  const guided = await sent(3);
  expect(guided.messages.at(-2)?.content).toBe("她是何时回城的？");
  expect(guided.messages.at(-1)?.content).toContain("天亮时");
  expect(JSON.stringify(guided)).not.toContain("浅痕");
  reply(3, "辰时到城门口。");
  const second = await sent(4);
  expect(system(second)).toContain("负责「大纲」");
  expect(system(second)).not.toContain("辰时");
  expect(second.messages.at(-1)?.content).toContain("辰时");
  expect(JSON.stringify(second)).not.toContain("浅痕");
  reply(4, "入城后立刻起雾。");
  await sent(5);
  reply(5, "晨雾中守城人先看见了她。");
  await expect(
    page.locator(".conversation-turn > .ai-answer").first(),
  ).toContainText("晨雾");
});

function openStream(n: number) {
  const res = requests[n - 1].res;
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
  return (delta: unknown, finish_reason: string | null = null) => {
    const payload = JSON.stringify({
      choices: [{ index: 0, delta, finish_reason }],
    });
    res.write("data: " + payload + "\r\n\r\n");
    if (finish_reason) res.end("data: [DONE]\r\n\r\n");
  };
}
test("边生成边引导，工具片段不外显、不提前落稿，普通回复不重复请求", async ({
  page,
}) => {
  await ready(page, { stream: true });
  await ask(page, "帮我写下一章大纲");
  expect((await sent(1)).stream).toBe(true);
  const stream = openStream(1);
  stream({
    role: "assistant",
    content: "她以为风停了，",
    reasoning_content: "不该展示",
  });
  await expect(job(page, "大纲").locator(".work-preview")).toHaveText(
    "她以为风停了，",
  );
  await expect(page.locator(".conversation")).not.toContainText("不该展示");
  await ask(page, "等等，改成雨夜");
  await expect.poll(() => requests[0].res.destroyed).toBe(true);
  const revised = await sent(2);
  expect(revised.messages.at(-1)?.content).toContain("改成雨夜");
  expect(JSON.stringify(revised)).not.toContain("以为风停了");
  const propose = openStream(2);
  propose({
    role: "assistant",
    tool_calls: [
      {
        index: 0,
        id: "idea",
        type: "function",
        function: {
          name: "propose_card",
          arguments: '{"title":"夜雨","category":"outline",',
        },
      },
    ],
  });
  await expect(page.getByLabel("建议内容")).toHaveCount(0);
  await expect(page.locator(".conversation")).not.toContainText("propose_card");
  propose(
    {
      tool_calls: [
        { index: 0, function: { arguments: '"content":"雨落在檐角。"}' } },
      ],
    },
    "tool_calls",
  );
  const submitted = await sent(3);
  expect(submitted.messages.at(-1)?.role).toBe("tool");
  expect(
    submitted.messages.at(-2)?.tool_calls?.[0].function.arguments,
  ).toContain("雨落在檐角");
  await expect(page.getByLabel("建议内容")).toHaveCount(0);
  const answer = openStream(3);
  answer({ role: "assistant", content: "我把伏笔留在" });
  await expect(page.locator(".work-preview")).toHaveText("我把伏笔留在");
  answer({ content: "屋檐。" }, "stop");
  await expect(page.getByLabel("建议内容")).toHaveValue("雨落在檐角。");
  await expect(page.locator(".ai-answer")).toHaveText("我把伏笔留在屋檐。");
  await expect(page.locator(".work-preview")).toHaveCount(0);
  await ask(page, "检查情节");
  await sent(4);
  const cut = openStream(4);
  cut({ role: "assistant", content: "未完成的半句话" });
  await expect(page.locator(".work-preview")).toHaveText("未完成的半句话");
  requests[3].res.end();
  await expect(job(page, "校读")).toHaveAttribute("data-phase", "failed");
  await expect(page.locator(".conversation")).not.toContainText(
    "未完成的半句话",
  );
  await button(page, "重试校读").click();
  await sent(5);
  reply(5, "服务返回普通回复。");
  await expect(page.locator(".ai-answer").last()).toContainText(
    "服务返回普通回复。",
  );
  expect(requests).toHaveLength(5);
});

test("按需让主对话安排分工，按设置逐项工作，撤回授权会同时终止当前和待办", async ({
  page,
}) => {
  await ready(page, { series: true, read: true, stream: true });
  await mode(page, "一起规划");
  await ask(page, "构思两种完全不同的结局");
  const later = await sent(1);
  expect(later.model).toBe("lead");
  expect(later.tools).toBeUndefined();
  expect(later.stream).toBe(false);
  reply(
    1,
    JSON.stringify({
      series: false,
      tasks: [
        { role: "ideas", goal: "开放式结尾" },
        { role: "ideas", goal: "有明确终点的结尾" },
      ],
    }),
  );
  const fork = await sent(2);
  expect(fork.model).toBe("worker");
  expect(JSON.stringify(fork)).toContain("开放式结尾");
  await expect(page.locator('.work-step[data-phase="queued"]')).toHaveCount(1);
  reply(2, null, [tool("read_chapter")]);
  const material = await sent(3);
  expect(JSON.stringify(material)).toContain("银扣");
  await page.locator(".ai-access summary").click();
  await page.getByLabel("允许查目录").uncheck();
  await page.locator(".ai-access summary").click();
  await expect.poll(() => requests[2].res.destroyed).toBe(true);
  await expect(page.locator('.work-step[data-phase="stopped"]')).toHaveCount(3);
  await expect(button(page, "继续构思")).toHaveCount(0);
  await ask(page, "我还想问一件事");
  const next = await sent(4);
  expect(JSON.stringify(next)).not.toMatch(
    /银扣|开放式结尾|不同的结局|read_chapter/u,
  );
  reply(4, "现在可以讨论。");
  await expect(page.locator(".ai-answer")).toContainText("现在可以讨论。");
  await button(page, "新对话").click();
  await expect(page.locator(".work-step")).toHaveCount(0);
  await ask(page, "还记得上次吗");
  const reset = await sent(5);
  expect(reset.messages).toHaveLength(2);
  reply(5, "请告诉我细节。");
});

test("即时补充遇到多个对象先在本地选，指定单项或同组，停止时保留已完成结果", async ({
  page,
}) => {
  await ready(page);
  await input(page).fill("请写大纲和人物");
  await expect(button(page, "选择发送方式")).toContainText("分头处理 · 2 项");
  await input(page).press("Enter");
  await sent(2);
  await input(page).fill("改成雾天");
  await expect(button(page, "选择发送方式")).toContainText("补充给谁");
  await input(page).press("Enter");
  await expect(page.locator(".route-person").first()).toBeFocused();
  await expect(input(page)).toHaveValue("改成雾天");
  expect(requests).toHaveLength(2);
  await page
    .locator(".route-person")
    .filter({ hasText: "同时补充给本组" })
    .click();
  await input(page).press("Enter");
  await sent(4);
  expect(
    requests
      .slice(2)
      .every((x) => x.call.messages.at(-1)?.content?.includes("改成雾天")),
  ).toBe(true);
  await ask(page, "大纲里别点破背叛");
  const update = await sent(5);
  expect(system(update)).toContain("负责「大纲」");
  expect(update.messages.at(-1)?.content).toContain("别点破背叛");
  await ask(page, "停止人物");
  await expect(job(page, "人物")).toHaveAttribute("data-phase", "stopped");
  await expect(job(page, "大纲")).toHaveAttribute("data-phase", "running");
  reply(5, "风向变了。");
  await expect(job(page, "大纲")).toHaveAttribute("data-phase", "done");
  await button(page, "继续人物").click();
  const person = await sent(6);
  expect(system(person)).toContain("负责「人物」");
  expect(JSON.stringify(person)).not.toContain("别点破背叛");
  expect(JSON.stringify(person)).toContain("改成雾天");
  reply(6, "他对雾天格外敏感。");
  await sent(7);
  reply(7, "他就是第一个知道风向的人。");
  await expect(page.locator(".conversation-turn > .ai-answer")).toContainText(
    "第一个",
  );
  await expect(page.locator(".work-return")).toContainText("汇总已完成");
  await button(page, "查看大纲过程").click();
  await expect(job(page, "大纲")).toContainText("改成雾天");
  await expect(job(page, "大纲")).toContainText("别点破背叛");
});

test("另开工作互不干扰，队列停止后继续，结果提醒和切回前台都不抢走正在写的文字", async ({
  page,
}) => {
  await ready(page, { series: true });
  await ask(page, "先梳理人物，再拟大纲");
  await sent(1);
  await mode(page, "另开任务");
  await ask(page, "排时间线");
  await expect(job(page, "时间线")).toHaveAttribute("data-phase", "queued");
  await input(page).fill("先停");
  await input(page).press("Enter");
  await expect(page.locator(".route-person").first()).toBeFocused();
  expect(requests).toHaveLength(1);
  await page.locator(".route-person").filter({ hasText: "停止时间线" }).click();
  await input(page).press("Enter");
  await expect(job(page, "时间线")).toHaveAttribute("data-phase", "stopped");
  await ask(page, "全部停止");
  await expect(job(page, "人物")).toHaveAttribute("data-phase", "stopped");
  expect(requests).toHaveLength(1);
  await button(page, "继续人物").click();
  await sent(2);
  reply(2, "她在等待消息。");
  const step = await sent(3);
  expect(step.messages.at(-1)?.content).toContain("等待消息");
  reply(3, "岸上没有船。");
  const main = await sent(4);
  expect(main.model).toBe("lead");
  await input(page).fill("我还想知道");
  reply(4, "码头上等不到她要等的人。");
  await expect(page.locator(".work-return")).toContainText("汇总已完成");
  await expect(input(page)).toBeFocused();
  await expect(input(page)).toHaveValue("我还想知道");
  await page.locator(".work-return button").first().click();
  await expect(page.locator(".work-return")).toHaveCount(0);
  await button(page, "继续时间线").click();
  await sent(5);
  await page.keyboard.press("Alt+a");
  const editor = page.getByRole("textbox", { name: "章节正文" });
  await editor.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("新的一行，先不发给搭档。");
  reply(5, "辰时到港。");
  await expect(page.locator(".pet-notice")).toHaveText("有新回复");
  await expect(editor).toBeFocused();
  await page.keyboard.press("Alt+a");
  await expect(page.locator(".ai-answer").last()).toContainText("辰时到港");
  await expect(input(page)).toHaveValue("我还想知道");
  expect(JSON.stringify(requests.map((r) => r.call))).not.toContain("新的一行");
});

const followList = async (page: Page): Promise<FollowList> => {
  const result = await page.request.post("/api/v1/assistant.followups", {
    headers: { "x-yanzhou": "1" },
    data: { id: bookId },
  });
  expect(result.ok()).toBeTruthy();
  return (await result.json()).result;
};
const editor = (p: Page) => p.getByRole("textbox", { name: "章节正文" });
const follow = (p: Page) => p.getByRole("region", { name: "本书创作跟进" });
async function enableReview(p: Page, materials = false) {
  await button(p, "创作跟进").click();
  await follow(p).locator(".review-head").click();
  if (materials) await p.getByLabel("一并参考本书人物").check();
  await p.getByLabel("本次对话停笔后自动检查").check();
  await p.getByLabel("停笔时长").selectOption("30");
  await button(p, "回到对话").click();
  await button(p, "收起小鹭").click();
  await expect(editor(p)).toBeVisible();
}
async function write(p: Page, text: string) {
  await editor(p).click();
  await p.keyboard.press("Control+End");
  await p.keyboard.insertText(text);
  await p.keyboard.press("Control+s");
  await expect(p.locator(".save-indicator")).toHaveText("已保存到本机");
}
test("作者口头交代人物和地点，事项独立保存、可编辑和暂缓，跨会话不会混入其他作品", async ({
  page,
}) => {
  await ready(page);
  await ask(page, "记住，人物：阿禾要出场；地点：去渡口交信");
  await ask(page, "记住，人物：阿禾要出场");
  await ask(page, "还有哪些事没落实？");
  await expect(page.locator(".tailor-note").last()).toContainText(
    "还有 2 项待跟进",
  );
  expect(requests).toHaveLength(0);
  expect((await followList(page)).items.map((i) => i.kind)).toEqual([
    "person",
    "place",
  ]);
  await button(page, "创作跟进").click();
  await button(page, "编辑跟进 地点：去渡口交信").click();
  await page.getByLabel("跟进内容").fill("去北岸渡口交信");
  await button(page, "保存修改").click();
  await page
    .locator(".follow-item")
    .filter({ hasText: "北岸渡口" })
    .getByRole("button", { name: "暂缓" })
    .click();
  await expect(button(page, "暂缓 1")).toBeVisible();
  await page.reload();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Alt+a");
  await expect(page.locator(".conversation-turn")).toHaveCount(0);
  await button(page, "创作跟进").click();
  await expect(follow(page)).toContainText("阿禾要出场");
  await button(page, "暂缓 1").click();
  await expect(follow(page)).toContainText("北岸渡口");
  await button(page, "重新跟进").click();
  await button(page, "回到对话").click();
  await ask(page, "把北岸渡口这条标为已落实");
  await expect(page.locator(".tailor-note").last()).toContainText("已标为落实");
  expect(
    (await followList(page)).items.find((i) => i.kind === "place")?.status,
  ).toBe("done");
  await ask(page, "帮我写大纲，记得安排雾桥的伏笔");
  const ongoing = await sent(1);
  expect(JSON.stringify(ongoing)).not.toMatch(/阿禾|北岸渡口/u);
  await expect(page.locator(".follow-feedback")).toContainText("雾桥的伏笔");
  reply(1, "桥上的路灯依次熄灭。");
  await expect(page.locator(".ai-answer")).toContainText("路灯");
  await button(page, "新对话").click();
  await ask(page, "查看创作跟进");
  await expect(page.locator(".tailor-note").last()).toContainText("阿禾");
  expect(requests).toHaveLength(1);
  const other = await page.request.post("/api/v1/book.create", {
    headers: { "x-yanzhou": "1" },
    data: {
      details: {
        title: "另一册" + bookId,
        genre: "其他",
        cover: "ink",
        goal: 0,
        synopsis: "",
      },
      origin: "original",
      recording: false,
      chapters: [{ title: "卷首", body: "另一条河。" }],
    },
  });
  const second = await page.request.post("/api/v1/assistant.followups", {
    headers: { "x-yanzhou": "1" },
    data: { id: (await other.json()).result.doc.id },
  });
  expect((await second.json()).result.items).toHaveLength(0);
});

test("作者停笔才核对授权材料，原文、落实、伏笔需核对，AI 不改稿也不替作者销项", async ({
  page,
}) => {
  await ready(page);
  await ask(page, "记住：让沈霜出场；在渡口交信");
  await enableReview(page, true);
  expect(requests).toHaveLength(0);
  await write(page, "她读完了信。");
  await page.clock.fastForward(18000);
  await write(page, "有人捡走了银扣。");
  await page.clock.fastForward(21000);
  expect(requests).toHaveLength(0);
  const raw = await editor(page).innerText();
  await page.clock.fastForward(12000);
  const request = await sent(1);
  expect(request.model).toBe("worker");
  expect(request.tools).toBeUndefined();
  expect(request.messages).toHaveLength(2);
  expect(system(request)).toContain("停笔检查子对话");
  const context = request.messages[1].content!;
  expect(context).toContain("天生不识字");
  expect(context).toContain("有人捡走了银扣");
  expect(context).toContain("让沈霜出场");
  expect(context).not.toContain("未公开的线索");
  reply(
    1,
    JSON.stringify({
      findings: [
        {
          type: "seen",
          item: "A1",
          title: "沈霜已经出场",
          quote: "沈霜回来了。",
          advice: "她已经在场了。",
        },
        {
          type: "missing",
          item: "A2",
          title: "还没交信",
          advice: "如果交信安排在这里，可以让渡船来迟。",
        },
        {
          type: "thread",
          title: "追查银扣被谁捡走",
          quote: "有人捡走了银扣。",
          advice: "这枚银扣还可以回到后文。",
        },
        {
          type: "conflict",
          title: "识字设定",
          quote: "她读完了信。",
          basis: "沈霜天生不识字。",
          advice: "她何时学会识字的？也可以安排旁人代读。",
        },
        {
          type: "logic",
          title: "模型捏造的线索",
          quote: "魔法货车飞走了。",
          advice: "这条不应出现。",
        },
      ],
    }),
  );
  await expect(page.locator(".pet-notice")).toContainText("4 条停笔建议");
  await expect(editor(page)).toBeFocused();
  expect(await editor(page).innerText()).toBe(raw);
  let data = await followList(page);
  expect(data.items.map((i) => i.status)).toEqual([
    "suggested",
    "open",
    "open",
  ]);
  expect(JSON.stringify(data)).not.toMatch(/她读完了信|天生不识字|模型捏造/u);
  await page.keyboard.press("Alt+a");
  await page.locator(".follow-status").click();
  await expect(follow(page)).toContainText("识字设定");
  await expect(follow(page)).toContainText("沈霜天生不识字。");
  await expect(follow(page)).not.toContainText("模型捏造");
  await expect(page.locator(".review-advice")).toHaveCount(4);
  await button(page, "确认已落实").click();
  await expect(page.locator(".review-advice")).toHaveCount(3);
  await button(page, "确认跟进").click();
  await expect(page.locator(".review-advice")).toHaveCount(2);
  data = await followList(page);
  expect(data.items.map((i) => i.status)).toEqual(["open", "done", "open"]);
  await page.locator(".source-quote").filter({ hasText: "她读完了信" }).click();
  await expect(editor(page)).toBeFocused();
  expect(await editor(page).innerText()).toBe(raw);
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toBe("她读完了信。");
  await page.clock.fastForward(200000);
  expect(requests).toHaveLength(1);
  await page.reload();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Alt+a");
  await button(page, "创作跟进").click();
  await follow(page).locator(".review-head").click();
  await expect(page.getByLabel("本次对话停笔后自动检查")).not.toBeChecked();
  await expect(follow(page)).toContainText("追查银扣");
  expect(requests).toHaveLength(1);
});

test("作者继续动笔即中断检查，笔记与撤销不触发，关闭授权后不再发送", async ({
  page,
}) => {
  await ready(page);
  await ask(page, "记住，下一章安排客人出场");
  await enableReview(page);
  await write(page, "\n// 记下私密想法");
  await page.clock.fastForward(60000);
  expect(requests).toHaveLength(0);
  await write(page, "\n有人在敲门。");
  await page.clock.fastForward(35000);
  const first = await sent(1);
  expect(JSON.stringify(first)).not.toMatch(
    /天生不识字|私密想法|未公开的线索/u,
  );
  await write(page, "敲了三下。");
  await expect.poll(() => requests[0].res.destroyed).toBe(true);
  reply(
    1,
    JSON.stringify({
      findings: [
        {
          type: "thread",
          title: "已经作废",
          quote: "有人在敲门。",
          advice: "敲门的是谁？",
        },
      ],
    }),
  );
  await page.clock.fastForward(90000);
  expect(requests).toHaveLength(1);
  await page.clock.fastForward(100000);
  const second = await sent(2);
  expect(JSON.stringify(second)).toContain("敲了三下");
  reply(2, JSON.stringify({ findings: [] }));
  await page.keyboard.press("Alt+a");
  await page.locator(".follow-status").click();
  await expect(follow(page)).toContainText("本次没有待处理的建议");
  await expect(follow(page)).not.toContainText("已经作废");
  await button(page, "回到对话").click();
  await button(page, "收起小鹭").click();
  await write(page, "删去的句子。");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+s");
  await expect(page.locator(".save-indicator")).toHaveText("已保存到本机");
  await page.clock.fastForward(200000);
  expect(requests).toHaveLength(2);
  await page.keyboard.press("Alt+a");
  await ask(page, "关闭停笔自动检查");
  await expect(page.locator(".follow-status")).toHaveCount(0);
  await button(page, "收起小鹭").click();
  await write(page, "后来门开了。");
  await page.clock.fastForward(200000);
  expect(requests).toHaveLength(2);
});

test("下章约定在对应章节提醒，人工检查不留下后台授权，旧章思路也不会带出", async ({
  page,
}) => {
  await ready(page);
  await ask(page, "记住，下一章让林舟出场");
  await button(page, "创作跟进").click();
  await expect(follow(page)).toContainText("还没到期");
  await page.locator(".review-head").click();
  await button(page, "发送并检查一次").click();
  const first = await sent(1);
  expect(JSON.stringify(first)).not.toContain("林舟");
  reply(1, '{"findings":[]}');
  await expect(follow(page)).toContainText("本次没有待处理的建议");
  await button(page, "回到对话").click();
  await button(page, "收起小鹭").click();
  await button(page, "切换目录").click();
  await button(page, "新建章节").click();
  await button(page, "创建章节").click();
  await expect(page.locator(".chapter-heading")).toHaveText("第2章");
  await expect(page.locator(".pet-notice")).toHaveText("本章有 1 项约定");
  await write(page, "林舟搭了一班早船。");
  await page.clock.fastForward(280000);
  expect(requests).toHaveLength(1);
  await button(page, "小鹭写作助手").click();
  await expect(page.locator(".author-question").last()).toBeInViewport();
  await expect(page.locator(".follow-status")).toHaveText("本章有 1 项约定");
  await page.locator(".follow-status").click();
  await expect(follow(page)).toContainText("本章安排");
  await page.locator(".review-head").click();
  await button(page, "发送并检查一次").click();
  const second = await sent(2);
  expect(second.messages[1].content).toContain("林舟出场");
  expect(second.messages[1].content).toContain("本章安排");
  expect(second.messages[1].content).toContain("石阶上有一枚银扣");
  expect(second.messages[1].content).not.toMatch(/未公开的线索|天生不识字/u);
  reply(
    2,
    '{"findings":[{"type":"seen","item":"A1","quote":"林舟搭了一班早船。","advice":"他已在船上。"}]}',
  );
  await expect(follow(page)).toContainText("可能已落实");
  await button(page, "确认已落实").click();
  await expect(button(page, "已落实 1")).toBeVisible();
  await button(page, "已落实 1").click();
  await button(page, "移除跟进 下一章让林舟出场").click();
  await button(page, "确认移除").click();
  await expect(button(page, "已落实 0")).toBeVisible();
  expect((await followList(page)).items).toHaveLength(0);
});

test("隔章核对主动选择的早期参考，普通聊天和暂停检查不复用参考素材", async ({
  page,
}) => {
  await ready(page);
  await ask(page, "记住，让沈霜登场");
  await button(page, "收起小鹭").click();
  await button(page, "切换目录").click();
  for (const n of [2, 3]) {
    await button(page, "新建章节").click();
    await button(page, "创建章节").click();
    await expect(page.locator(".chapter-heading")).toHaveText("第" + n + "章");
    await write(
      page,
      n === 2 ? "雨停了。\n// 不外发的伞" : "沈霜这才第一次进城。",
    );
  }
  await page.keyboard.press("Alt+a");
  await button(page, "创作跟进").click();
  await page.locator(".review-head").click();
  await page.getByLabel("查找更早章节").check();
  await button(page, "发送并检查一次").click();
  const review = await sent(1);
  expect(review.messages[1].content).toContain("雨停了。");
  expect(review.messages[1].content).toContain("沈霜回来了。");
  expect(review.messages[1].content).not.toMatch(
    /不外发的伞|未公开的线索|天生不识字/u,
  );
  reply(
    1,
    JSON.stringify({
      findings: [
        {
          type: "conflict",
          title: "初次进城？",
          quote: "第一次进城",
          basis: "沈霜回来了。",
          advice: "早先的回来也发生在城里吗？",
        },
      ],
    }),
  );
  await expect(page.locator(".review-advice")).toContainText("落潮 · 第 3 行");
  await button(page, "回到对话").click();
  await ask(page, "再写一段正文");
  const message = await sent(2);
  expect(JSON.stringify(message)).not.toMatch(/沈霜|不外发|进城|早先|雨停了/u);
  reply(2, "钟声从雾里传来。");
  await expect(page.locator(".ai-answer")).toContainText("钟声");
});

test("规划失败回落单项，同角色子对话分清来源，主对话汇总和追问都不覆盖手改草稿", async ({
  page,
}) => {
  await ready(page);
  await mode(page, "一起规划");
  await ask(page, "设计两名来客");
  await sent(1);
  reply(
    1,
    JSON.stringify({
      series: false,
      tasks: [
        { role: "person", goal: "路过的灯匠" },
        { role: "person", goal: "没有票的船客" },
      ],
    }),
  );
  await sent(3);
  const first =
    requests.findIndex((x) =>
      x.call.messages.at(-1)?.content?.includes("灯匠"),
    ) + 1;
  expect(first).toBeGreaterThanOrEqual(2);
  const other = first === 2 ? 3 : 2;
  reply(first, null, [
    tool("propose_card", {
      category: "person",
      title: "阿蓝",
      content: "补灯的人。",
    }),
  ]);
  await sent(4);
  reply(4, "灯匠迟到了一天。");
  const folded = page.locator(".agent-proposal").first();
  await expect(folded).toContainText("人物 1");
  await folded.locator("summary").click();
  await folded.getByLabel("建议内容").fill("改过的稿子不公开。");
  await folded.locator("summary").click();
  reply(other, null, [
    tool("propose_card", {
      category: "person",
      title: "老谢",
      content: "船客。",
    }),
  ]);
  await sent(5);
  reply(5, "船客在找人。");
  const merge = await sent(6);
  expect(JSON.stringify(merge)).toContain("补灯的人");
  expect(JSON.stringify(merge)).not.toContain("改过的稿子");
  reply(6, "他们错过了一班船。");
  await expect(page.locator(".agent-proposal").last()).toContainText("人物 2");
  await folded.locator("summary").click();
  await expect(folded.getByLabel("建议内容")).toHaveValue("改过的稿子不公开。");
  await button(page, "追问人物 1").click();
  await ask(page, "他为何迟到");
  const follow = await sent(7);
  expect(JSON.stringify(follow)).toContain("补灯的人");
  expect(JSON.stringify(follow)).not.toMatch(/船客在找人|改过的稿子/u);
  reply(7, "在巷口停了一夜。");
  await expect(job(page, "人物")).toHaveAttribute("data-phase", "done");
  await button(page, "追问人物").click();
  await ask(page, "他看到什么了");
  const later = await sent(8);
  expect(JSON.stringify(later)).toContain("补灯的人");
  expect(JSON.stringify(later)).toContain("巷口");
  reply(8, "一只落单的鹭鸟。");
  await expect(job(page, "人物")).toHaveAttribute("data-phase", "done");
  await mode(page, "一起规划");
  await ask(page, "把下一段交给你安排");
  await sent(9);
  reply(9, '{"series":true,"tasks":[{"role":"unlisted","goal":"未知角色"}]}');
  const single = await sent(10);
  expect(system(single)).toContain("负责「写作」");
  reply(10, "我先整理下一段。");
  await expect(page.locator(".work-log").last()).toContainText(
    "已按一项任务处理",
  );
});

test("第一笔可以是离线口头交代，新稿留下零字正文，关闭应用后能找回", async ({
  page,
}) => {
  // The service was typed but not saved. Return to a completely offline book.
  await page.reload();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+Shift+n");
  await expect(page.locator(".fresh")).toBeVisible();
  await page.keyboard.press("Alt+a");
  await expect(button(page, "连接写作模型")).toBeVisible();
  await ask(page, "记住，下一章让苏凝登场");
  await expect(page.locator(".tailor-note")).toContainText("记下了");
  await button(page, "查看创作跟进").click();
  await expect(follow(page)).toContainText("让苏凝登场");
  const rpc = async (method: string, data: unknown) => {
    const res = await page.request.post("/api/v1/" + method, {
      headers: { "x-yanzhou": "1" },
      data,
    });
    expect(res.ok()).toBeTruthy();
    return (await res.json()).result;
  };
  const saved = (await rpc("book.list", {}))[0];
  const book = await rpc("book.open", { id: saved.id });
  expect(saved.words).toBe(0);
  expect(
    (
      await rpc("chapter.read", {
        id: saved.id,
        revision: book.revision,
        chapter: book.doc.active,
      })
    ).body,
  ).toBe("");
  await expect(editor(page).locator(".cm-placeholder")).toBeVisible();
  await page.reload();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Alt+a");
  await ask(page, "还有哪些事没落实？");
  await expect(page.locator(".tailor-note")).toContainText("下一章让苏凝登场");
  await expect(editor(page).locator(".cm-placeholder")).toBeVisible();
  expect(requests).toHaveLength(0);
});

test("写到一半补充的约定跟着原任务，单独讨论一条时由作者先看再发", async ({
  page,
}) => {
  await ready(page);
  await ask(page, "记住，后面补一场没公开的家宴");
  await ask(page, "帮我写这章大纲");
  await sent(1);
  await ask(page, "补充，记得让船夫在大纲结尾登场");
  const revised = await sent(2);
  expect(JSON.stringify(revised)).toContain("让船夫");
  expect(JSON.stringify(revised)).not.toContain("家宴");
  await expect(page.locator(".follow-feedback")).toContainText(
    "记入跟进 · 让船夫",
  );
  expect((await followList(page)).items.map((i) => i.text)).toEqual([
    "让船夫在大纲结尾登场",
    "后面补一场没公开的家宴",
  ]);
  reply(2, "先让渡船离岸。");
  await expect(page.locator(".ai-answer").last()).toContainText("渡船离岸");
  await button(page, "新对话").click();
  await button(page, "创作跟进").click();
  await page
    .locator(".follow-item")
    .filter({ hasText: "船夫" })
    .getByRole("button", { name: "聊聊这条" })
    .click();
  await expect(input(page)).toHaveValue(/船夫/);
  expect(requests).toHaveLength(2);
  await input(page).press("Enter");
  const talk = await sent(3);
  expect(talk.model).toBe("lead");
  expect(JSON.stringify(talk)).toContain("船夫");
  expect(JSON.stringify(talk)).not.toMatch(/家宴|银扣|渡船离岸/);
  reply(3, "先让人听见船靠岸的声音。");
  await expect(page.locator(".ai-answer").last()).toContainText("船靠岸");
  await button(page, "收起小鹭").click();
  await button(page, "返回书房").click();
  await expect(editor(page)).toHaveCount(0);
  await page.keyboard.press("Alt+a");
  await ask(page, "记住，后面写一场宴会");
  await expect(page.locator(".tailor-note").last()).toContainText(
    "请先打开要跟进的作品",
  );
  expect(requests).toHaveLength(3);
  expect((await followList(page)).items).toHaveLength(2);
});

test("跟进跨窗口更新会在发出前和收到结果后重新核对", async ({ page }) => {
  await ready(page);
  await ask(page, "记住，沈霜去北岸；路过秘密钟楼");
  await button(page, "创作跟进").click();
  await page.locator(".review-head").click();
  const other = async () => {
    const { items, generation } = await followList(page);
    const res = await page.request.post("/api/v1/assistant.remember", {
      headers: { "x-yanzhou": "1" },
      data: { id: bookId, generation, items: items.slice(0, -1) },
    });
    expect(res.ok()).toBeTruthy();
  };
  await other();
  await button(page, "发送并检查一次").click();
  const call = await sent(1);
  expect(JSON.stringify(call)).toContain("沈霜去北岸");
  expect(JSON.stringify(call)).not.toContain("秘密钟楼");
  await other();
  reply(
    1,
    JSON.stringify({
      findings: [
        {
          type: "seen",
          item: "A1",
          quote: "沈霜回来了。",
          advice: "这条回复已失效。",
        },
      ],
    }),
  );
  await expect(follow(page)).toContainText("跟进事项已变化");
  await expect(follow(page)).not.toContainText("这条回复已失效");
  await expect(page.locator(".follow-item")).toHaveCount(0);
  expect((await followList(page)).items).toHaveLength(0);
  await button(page, "发送并检查一次").click();
  await sent(2);
  reply(2, "已经改好正文，不用管了！");
  await expect(follow(page)).toContainText("没收到可核实的检查结果");
  await expect(editor(page)).toContainText("石阶上有一枚银扣");
  await expect(page.locator(".review-advice")).toHaveCount(0);
});

test("后台任务已满也能直接找主对话，不必停止写作任务", async ({ page }) => {
  await ready(page, { series: true });
  for (let i = 0; i < 6; i++) {
    if (i) await mode(page, "另开任务");
    await ask(page, "写第" + (i + 1) + "场大纲");
  }
  await sent(1);
  await ask(page, "现在做到哪了？");
  await expect(page.locator(".tailor-note").last()).toContainText("排队中");
  await ask(page, "你觉得这几场的节奏应该快一些吗？");
  const talk = await sent(2);
  expect(talk.model).toBe("lead");
  reply(2, "开篇的时间可以放长一点。");
  await expect(page.locator(".ai-answer").last()).toContainText("放长一点");
  await ask(page, "全部停止");
  await expect(page.locator(".work-step[data-phase=stopped]")).toHaveCount(6);
});

test("略过本章的同一处疑点后静默，新的证据照常提醒，手动复查仍能看到", async ({
  page,
}) => {
  await ready(page);
  await enableReview(page);
  const issue = (quote: string) => ({
    type: "logic",
    title: "银扣从何而来",
    advice: "前文有没有人遗落它？",
    quote,
  });
  const original = issue("石阶上有一枚银扣。");
  await write(page, "她捡起银扣。");
  await page.clock.fastForward(35000);
  await sent(1);
  reply(1, JSON.stringify({ findings: [original] }));
  await expect(page.locator(".pet-notice")).toContainText("1 条停笔建议");
  await page.keyboard.press("Alt+a");
  await page.locator(".follow-status").click();
  await button(page, "略过建议 银扣从何而来").click();
  await expect(page.locator(".review-advice")).toHaveCount(0);
  await button(page, "收起小鹭").click();
  await write(page, "雨没有停。");
  await page.clock.fastForward(200000);
  await sent(2);
  reply(
    2,
    JSON.stringify({ findings: [{ ...original, title: "扣子的来历" }] }),
  );
  await page.keyboard.press("Alt+a");
  await expect(follow(page).locator(".review-head")).toContainText("已开启");
  await expect(follow(page)).toContainText("本次没有待处理的建议");
  await page.locator(".review-head").click();
  await button(page, "发送并检查一次").click();
  await sent(3);
  reply(3, JSON.stringify({ findings: [original] }));
  await expect(page.locator(".review-advice")).toHaveCount(1);
  await button(page, "收起小鹭").click();
  await write(page, "银扣又回到石阶上。");
  await page.clock.fastForward(200000);
  await sent(4);
  reply(4, JSON.stringify({ findings: [issue("银扣又回到石阶上。")] }));
  await expect(page.locator(".pet-notice")).toContainText("1 条停笔建议");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Alt+a");
  await expect(page.locator(".source-quote")).toContainText("银扣又回到石阶上");
});

test("按人物、地点或伏笔在本地查询，混合请求保留下一章的时间约定", async ({
  page,
}) => {
  await ready(page);
  await ask(page, "记住，阿禾出场；地点：去旧渡口交信；伏笔：解释银扣");
  await ask(page, "还有哪些人物没出场？");
  const note = page.locator(".tailor-note").last();
  await expect(note).toContainText("阿禾");
  await expect(note).not.toContainText("银扣");
  await ask(page, "还有哪些地点没写到？");
  await expect(note).toContainText("旧渡口");
  await expect(note).not.toContainText("阿禾");
  await ask(page, "哪些伏笔还没收？");
  await expect(note).toContainText("银扣");
  await expect(note).not.toContainText("旧渡口");
  await ask(page, "还有哪些未完成的事件？");
  await expect(note).toContainText("还有 3 项待跟进");
  expect(requests).toHaveLength(0);
  await ask(page, "帮我写下一章的大纲，记得让船夫来送晚报");
  const task = await sent(1);
  expect(JSON.stringify(task)).not.toMatch(/银扣|旧渡口|阿禾/u);
  reply(1, "天快亮时，船靠了岸。");
  await expect(page.locator(".follow-feedback")).toContainText(
    "下一章 · 让船夫来送晚报",
  );
  await button(page, "创作跟进").click();
  await expect(
    page.locator(".follow-item").filter({ hasText: "晚报" }),
  ).toContainText("还没到期");
  await page.locator(".review-head").click();
  await button(page, "发送并检查一次").click();
  const inspect = await sent(2);
  expect(JSON.stringify(inspect)).not.toContain("晚报");
  reply(2, JSON.stringify({ findings: [] }));
  await expect(follow(page)).toContainText("核对了 3 项");
});

test("清单达到上限时保留原记录和本轮疑点，新线索清理后可再收下", async ({
  page,
}) => {
  await ready(page);
  await ask(page, "记住，去城门口交信");
  const { items, generation } = await followList(page);
  const full = Array.from({ length: 300 }, (_, k) => ({
    ...items[0],
    id: "t" + k,
    text: "第" + (k + 1) + "次敲门",
  }));
  const res = await page.request.post("/api/v1/assistant.remember", {
    headers: { "x-yanzhou": "1" },
    data: { id: bookId, generation, items: full },
  });
  expect(res.ok()).toBeTruthy();
  await button(page, "创作跟进").click();
  await expect(button(page, "待跟进 300")).toBeVisible();
  await page.locator(".review-head").click();
  await button(page, "发送并检查一次").click();
  const call = await sent(1);
  expect(JSON.parse(call.messages.at(-1)!.content!).跟进).toHaveLength(24);
  reply(
    1,
    JSON.stringify({
      findings: [
        {
          type: "logic",
          title: "沈霜的行踪",
          quote: "沈霜回来了。",
          advice: "何时离开的？",
        },
        {
          type: "thread",
          title: "找回失主",
          quote: "石阶上有一枚银扣。",
          advice: "谁遗落了银扣？",
        },
      ],
    }),
  );
  await expect(follow(page)).toContainText("跟进清单已满");
  await expect(follow(page)).toContainText("沈霜的行踪");
  await expect(follow(page)).toContainText("另 276 项将轮流检查");
  expect((await followList(page)).items).toEqual(full);
  await button(page, "移除跟进 第1次敲门").click();
  await button(page, "确认移除").click();
  await page
    .locator(".review-advice")
    .filter({ hasText: "找回失主" })
    .getByRole("button", { name: "加入跟进" })
    .click();
  await expect(follow(page)).not.toContainText("跟进清单已满");
  await expect(page.locator(".review-advice")).toHaveCount(1);
  const latest = await followList(page);
  expect(latest.items).toHaveLength(300);
  expect(latest.items[0]).toMatchObject({
    text: "找回失主",
    kind: "thread",
    status: "open",
  });
  expect(latest.items.slice(1)).toEqual(full.slice(1));
});

test("收起后收到回复，完整问答回到原会话，新对话隔离迟来的回包", async ({
  page,
}) => {
  await ready(page);
  await ask(page, "青舟的来处？");
  await sent(1);
  reply(1, "从灯下出发。");
  await expect(page.locator(".ai-answer")).toBeVisible();
  await ask(page, "那下一站呢？");
  await sent(2);
  await input(page).fill("我还在想");
  await button(page, "收起小鹭").click();
  reply(2, "路过问津亭。");
  await expect(page.locator(".pet-notice")).toHaveText("有新回复");
  await button(page, "小鹭写作助手").click();
  await expect(input(page)).toHaveValue("我还在想");
  const answers = page.locator(".ai-answer > p");
  await expect(answers).toHaveText(["从灯下出发。", "路过问津亭。"]);
  await expect(answers.last()).toBeInViewport();
  await ask(page, "旧会话里的桨声");
  await sent(3);
  await input(page).press("Escape");
  await page.keyboard.press("Alt+a");
  await button(page, "新对话").click();
  await expect(page.locator(".conversation-turn")).toHaveCount(0);
  await ask(page, "今天聊什么？");
  const next = await sent(4);
  expect(JSON.stringify(next)).not.toMatch(/青舟|问津亭|桨声/);
  reply(3, "旧会话的迟到回信");
  reply(4, "今天聊雨。");
  await expect(answers).toHaveText(["今天聊雨。"]);
  await input(page).press("Escape");
  await button(page, "小鹭写作助手").click();
  await expect(page.locator(".author-question")).toHaveText(["今天聊什么？"]);
  await expect(answers).toHaveText(["今天聊雨。"]);
});

test("收起再换作品，旧消息、输入、授权和在途回复不能进下一本书", async ({
  page,
}) => {
  await ready(page, { read: true });
  await ask(page, "只在甲书里问的故事是什么？");
  await sent(1);
  reply(1, "月下有一匹白马。");
  await expect(page.locator(".ai-answer")).toContainText("白马");
  await ask(page, "白马去了哪里？");
  await sent(2);
  await input(page).fill("甲书的未发送草稿");
  await button(page, "收起小鹭").click();
  await button(page, "返回书房").click();
  await expect(editor(page)).toHaveCount(0);
  await page.keyboard.press("Alt+a");
  await expect(page.locator(".conversation-turn")).toHaveCount(0);
  await expect(input(page)).toHaveValue("");
  await input(page).press("Escape");
  await button(page, "新建作品").click();
  await page.getByLabel("作品名称").fill("乙书" + bookId);
  await button(page, "开始写作").click();
  await expect(editor(page)).toBeFocused();
  await button(page, "小鹭写作助手").click();
  await expect(input(page)).toHaveValue("");
  await expect(page.locator(".ai-access summary")).toHaveText("只发对话");
  await expect(page.locator(".conversation-turn")).toHaveCount(0);
  reply(2, "甲书的迟来答复。");
  await ask(page, "新书从哪里开始？");
  const other = await sent(3);
  expect(JSON.stringify(other)).not.toMatch(/甲书|白马|月下|银扣|沈霜/);
  reply(3, "从汐水桥开始。");
  await expect(page.locator(".ai-answer")).toContainText("汐水桥");
  await input(page).press("Escape");
  await button(page, "小鹭写作助手").click();
  await expect(page.locator(".conversation-turn")).toHaveCount(1);
  await expect(page.locator(".conversation")).not.toContainText(
    /甲书|白马|月下/,
  );
  await expect(page.locator(".ai-answer")).toBeInViewport();
});

test("收起前在读旧消息，新答复只提示，点箭头才跳过去", async ({ page }) => {
  await ready(page);
  await ask(page, "听见门响，留一段让她慢慢想。");
  await sent(1);
  reply(1, "她从窗上的倒影里看见一把伞。".repeat(50));
  const first = page.locator(".author-question").first();
  await expect(page.locator(".ai-answer")).toHaveCount(1);
  await ask(page, "在那之后呢？");
  await sent(2);
  const log = page.locator(".conversation");
  await log.hover();
  await page.mouse.wheel(0, -4000);
  await expect(first).toBeInViewport();
  await expect(button(page, "回到最新消息")).toBeVisible();
  await button(page, "收起小鹭").click();
  reply(2, "她把信压在了灯下。");
  await expect(page.locator(".pet-notice")).toHaveText("有新回复");
  await button(page, "小鹭写作助手").click();
  await expect(first).toBeInViewport();
  const last = page.locator(".ai-answer").last();
  await expect(last).not.toBeInViewport();
  await button(page, "跳到新回复").click();
  await expect(last).toBeInViewport();
  await expect(last).toContainText("灯下");
  expect(requests).toHaveLength(2);
});

test("折叠时更早的任务补回长答复，重开仍从刚才那条消息读起", async ({
  page,
}) => {
  await ready(page);
  await ask(page, "起草一份大纲，暂时等一下");
  await sent(1);
  for (let i = 0; i < 7; i++) {
    await ask(page, i % 2 ? "写的时候只留计时" : "写的时候只留字数");
  }
  const log = page.locator(".conversation");
  const marker = log.locator(".author-question").nth(3);
  await marker.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect(button(page, "回到最新消息")).toBeVisible();
  const offset = () =>
    marker.evaluate(
      (el) =>
        el.getBoundingClientRect().top -
        el.closest('[role="log"]')!.getBoundingClientRect().top,
    );
  const start = await offset();
  await button(page, "收起小鹭").click();
  reply(1, "她指了指门口那盏灯。".repeat(100));
  await expect(page.locator(".pet-notice")).toHaveText("有新回复");
  await button(page, "小鹭写作助手").click();
  await expect(marker).toBeInViewport({ timeout: 1200 });
  expect(Math.abs((await offset()) - start)).toBeLessThan(3);
  await button(page, "跳到新回复").click();
  await expect(page.locator(".ai-answer")).toBeInViewport();
  await button(page, "回到最新消息").click();
  await expect(log.locator(".tailor-note").last()).toBeInViewport();
  expect(requests).toHaveLength(1);
});

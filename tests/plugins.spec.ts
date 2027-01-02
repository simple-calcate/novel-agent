import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import type { Methods, PluginSpec } from "../web/src/host/protocol";
import type {
  Message,
  ToolName,
} from "../web/src/plugins/assistant/connection";
import { resumeWriting } from "./preferences";

type Payload = {
  messages: Message[];
  stream: boolean;
  tools?: Array<{ function: { name: string } }>;
};
const names = (request: Payload) =>
  request.tools?.map((t) => t.function.name) ?? [];
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).first();
const prompt = (page: Page) => page.getByLabel("问小鹭");
const editor = (page: Page) => page.getByRole("textbox", { name: "章节正文" });
let project = "";
let endpoint = "";
let model: Server;
let requests: Payload[] = [];
const code = (k = 1): Omit<PluginSpec, "api"> => ({
  id: "rain",
  title: "雨声",
  description: "统计雨字出现次数，标记有雨的行号",
  source:
    'let mut n = 0;\nlet mut row = 0;\nfor line in text.lines() {\n    row += 1;\n    if line.contains("雨") { emit(row); }\n    n += line.matches("雨").count() as i64;\n}\nn * ' +
    k,
  tests: [
    { input: { text: "无云。\n雨中听雨。" }, expect: 2 * k, marks: [2] },
    { input: { text: "" }, expect: 0 },
  ],
});
function respond(payload: Payload): Message {
  const step = payload.messages.filter((m) => m.role === "tool");
  const q =
    payload.messages.filter((m) => m.role === "user").at(-1)?.content ?? "";
  const result = JSON.parse(step.at(-1)?.content || "{}");
  const tool = (name: ToolName, params: unknown): Message => ({
    role: "assistant",
    content: null,
    tool_calls: [
      {
        id: "t" + step.length,
        type: "function",
        function: { name, arguments: JSON.stringify(params) },
      },
    ],
  });
  const say = (content: string): Message => ({ role: "assistant", content });
  if (q.includes("只测试")) {
    if (!step.length) return tool("test_plugin", code());
    return say("测试结束，未安装。");
  }
  if (q.includes("跳过读回")) {
    if (!step.length) {
      const message = tool("read_plugin", { id: "rain" });
      message.tool_calls!.push({
        ...tool("test_plugin", code(2)).tool_calls![0],
        id: "sibling",
      });
      return message;
    }
    return say(result.error ?? "更新不应成功");
  }
  if (q.includes("句首更新")) {
    if (!step.length) return tool("read_plugin", { id: "rain" });
    if (step.length === 1) return tool("test_plugin", code(2));
  }
  if (q.includes("新雨") || q.includes("句首更新")) {
    if (!step.length) return tool("test_plugin", { ...code(), source: "0" });
    if (result.error) return tool("test_plugin", code());
    if (result.tested) return tool("load_plugin", { ticket: result.ticket });
    if (result.loaded) return tool(result.name, { text: "雨，雨，雨。" });
    return say("新工具已调用，返回 " + result.value + "。");
  }
  if (q.includes("本章分析")) {
    if (!step.length) return tool("keel_rain", { source: "chapter" });
    return say(result.error ?? "本章有 " + result.value + " 处。");
  }
  if (q.includes("伪造安装"))
    return tool("load_plugin", { ticket: "not-issued" });
  if (q.includes("普通提问")) return say("已看到 " + names(payload).join("、"));
  return say("只讨论，不变更。");
}

async function rpc<K extends keyof Methods>(
  page: Page,
  method: K,
  data: Methods[K][0],
) {
  const response = await page.request.post("/api/v1/" + method, {
    headers: { "x-yanzhou": "1" },
    data,
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()).result as Methods[K][1];
}
async function newBook(page: Page) {
  const p = await rpc(page, "book.create", {
    details: {
      title: "雨巷" + Date.now(),
      genre: "悬疑",
      cover: "ink",
      goal: 0,
      synopsis: "",
    },
    origin: "original",
    recording: true,
    chapters: [
      { title: "夜渡", body: "夜雨。\n// 私密的雨字不能发送\n又一场雨。" },
    ],
  });
  return p.doc.id;
}
test.beforeEach(resumeWriting);
test.beforeEach(async ({ page }) => {
  requests = [];
  model = createServer(async (req, res) => {
    let body = "";
    for await (const part of req.setEncoding("utf8")) body += part;
    const payload = JSON.parse(body) as Payload;
    requests.push(payload);
    const message = respond(payload);
    if (payload.stream) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      const call = message.tool_calls?.[0];
      const delta = (part: object) =>
        res.write(
          "data: " +
            JSON.stringify({ choices: [{ index: 0, delta: part }] }) +
            "\n\n",
        );
      if (call) {
        const { name, arguments: args } = call.function;
        delta({
          role: "assistant",
          tool_calls: [
            {
              ...call,
              index: 0,
              function: { name: name.slice(0, 3), arguments: args.slice(0, 5) },
            },
          ],
        });
        delta({
          tool_calls: [
            {
              index: 0,
              function: { name: name.slice(3), arguments: args.slice(5) },
            },
          ],
        });
      } else delta({ role: "assistant", content: message.content });
      res.end("data: [DONE]\n\n");
    } else
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ choices: [{ message }] }));
  });
  model.listen(0, "127.0.0.1");
  await once(model, "listening");
  const address = model.address();
  if (!address || typeof address === "string") throw Error();
  endpoint = "http://127.0.0.1:" + address.port + "/v1";
  project = await newBook(page);
});
test.afterEach(() => {
  model.closeAllConnections();
  model.close();
});
async function setup(page: Page, stream = false) {
  await page.goto("/");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+End");
  await button(page, "小鹭写作助手").click();
  await button(page, "连接写作模型").click();
  await page.getByLabel("接口地址").fill(endpoint);
  await page.getByLabel("模型名称").fill("local-keel-test");
  if (stream) {
    await page.locator(".worker-settings summary").click();
    await page.getByRole("switch", { name: "边生成边显示" }).click();
  }
  await button(page, "保存并打开对话").click();
  await expect(prompt(page)).toBeVisible();
}
async function ask(page: Page, text: string) {
  await prompt(page).fill(text);
  await prompt(page).press("Enter");
  await expect(prompt(page)).toHaveValue("");
}
async function create(page: Page) {
  await ask(page, "帮我写一个插件，统计新雨出现次数，标记行号");
  await expect(page.locator(".plugin-receipt").last()).toContainText(
    "2 项测试通过",
  );
  await expect(page.locator(".ai-answer").last()).toContainText("返回 3");
}
async function manage(page: Page) {
  await button(page, "创作跟进").click();
  await page.locator(".plugin-door").click();
  await expect(
    page.getByRole("region", { name: "本书插件管理" }),
  ).toBeVisible();
}
test("从聊天编写 Rust、按测试报告修正、同轮热加载，重启后复用并在窄屏管理", async ({
  page,
}, testInfo) => {
  test.setTimeout(45000);
  await setup(page);
  const before = await editor(page).innerText();
  await create(page);
  expect(requests).toHaveLength(5);
  expect(names(requests[0])).toContain("test_plugin");
  expect(names(requests[0])).not.toContain("load_plugin");
  expect(requests[1].messages.at(-1)?.content).toContain("实际 0");
  expect(names(requests[2])).toContain("load_plugin");
  expect(names(requests[3])).toContain("keel_rain");
  expect(names(requests[3])).not.toContain("load_plugin");
  expect(requests[4].messages.at(-1)?.content).toContain('"marks":[1]');
  expect(await editor(page).innerText()).toBe(before);
  await page.locator(".plugin-receipt").click();
  const panel = page.locator(".plugin-panel");
  await expect(panel).toContainText("雨声");
  await button(page, "试用附近正文").click();
  await expect(panel.locator(".plugin-result")).toContainText("结果 2");
  await panel.getByRole("button", { name: /源码与/ }).click();
  await expect(panel.locator("pre")).toContainText("text.lines()");
  await page
    .locator(".assistant-window")
    .screenshot({ path: testInfo.outputPath("plugins-wide.png") });
  await button(page, "回到对话").click();
  await button(page, "收起小鹭").click();
  await page.reload();
  await expect(editor(page)).toBeFocused();
  await button(page, "小鹭写作助手").click();
  await ask(page, "本章分析");
  await expect(page.locator(".ai-answer").last()).toContainText("没有正文权限");
  expect(names(requests.at(-1)!)).not.toContain("test_plugin");
  await page.locator(".ai-access summary").click();
  await page.getByLabel("允许查目录").check();
  await page.locator(".ai-access summary").click();
  await ask(page, "再用雨声做本章分析");
  await expect(page.locator(".ai-answer").last()).toContainText("本章有 2 处");
  expect(JSON.stringify(requests)).not.toContain("私密的雨字");
  await ask(page, "帮我更新插件 rain，句首更新，用二倍计数");
  await expect(page.locator(".ai-answer").last()).toContainText("返回 6");
  await page.setViewportSize({ width: 375, height: 667 });
  await manage(page);
  await button(page, "回退一版").click();
  await expect(button(page, "试用附近正文")).toBeEnabled();
  await button(page, "试用附近正文").click();
  await expect(panel.locator(".plugin-result")).toContainText("结果 2");
  await page
    .locator(".assistant-window")
    .screenshot({ path: testInfo.outputPath("plugins-small.png") });
  expect(
    await panel.evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
  ).toBeTruthy();
  await button(page, "停用雨声").click();
  await expect(button(page, "启用雨声")).toBeVisible();
  await button(page, "回到对话").click();
  await ask(page, "普通提问");
  await expect(page.locator(".ai-answer").last()).toContainText("已看到");
  expect(names(requests.at(-1)!)).not.toContain("keel_rain");
  await manage(page);
  await button(page, "启用雨声").click();
  await button(page, "移除雨声").click();
  await button(page, "确认移除").click();
  await expect(panel).toContainText("把常做的检查交给助手");
  expect(await rpc(page, "assistant.plugins", { id: project })).toEqual([]);
});
test("流式工具可热加载，停笔插件不请求模型、不读思路，换书不串工具", async ({
  page,
}) => {
  test.setTimeout(35000);
  await page.clock.install();
  await setup(page, true);
  await create(page);
  expect(requests.every((r) => r.stream)).toBeTruthy();
  await page.locator(".plugin-receipt").last().click();
  const enabled = page.getByLabel("停笔小结出现时在本机运行");
  await expect(enabled).not.toBeChecked();
  // This is a controlled checkbox backed by an asynchronous SQLite commit.
  await enabled.click();
  await expect(enabled).toBeChecked();
  await button(page, "收起小鹭").click();
  await expect(editor(page)).toBeFocused();
  const count = requests.length;
  const pause = page.waitForResponse(
    (r) =>
      r.url().endsWith("/assistant.pluginRun") &&
      r.request().postDataJSON().pause,
  );
  await page.keyboard.insertText("又下雨了。");
  await page.clock.fastForward(16100);
  const response = await pause;
  expect(response.request().postDataJSON().input.text).not.toContain("私密");
  expect((await response.json()).result.output.value).toBe(3);
  expect(requests.length).toBe(count);
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Alt+a");
  await expect(page.locator(".assistant-window")).toContainText("雨声 · 3");
  await button(page, "收起小鹭").click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("风");
  await expect(editor(page)).toContainText("风");
  await expect(
    page.locator(".follow-status").filter({ hasText: "雨声" }),
  ).toHaveCount(0);
  await page.keyboard.press("Control+s");
  await expect(page.locator(".save-indicator")).toHaveText("已保存到本机");
  await button(page, "返回书房").click();
  await expect(editor(page)).toHaveCount(0);
  await button(page, "新建作品").click();
  const other = "第二本" + project;
  await page.getByLabel("作品名称").fill(other);
  await button(page, "开始写作").click();
  await expect(editor(page)).toBeFocused();
  await expect(button(page, other)).toBeVisible();
  await expect(editor(page)).not.toContainText("又下雨了");
  await button(page, "小鹭写作助手").click();
  await ask(page, "普通提问");
  await expect(page.locator(".ai-answer").last()).toContainText("已看到");
  expect(names(requests.at(-1)!)).not.toContain("keel_rain");
  expect(requests.at(-1)!.messages[1].content).not.toContain("雨声");
});
test("未发布的测试留在任务内，普通聊天和模型伪造调用不能安装", async ({
  page,
}) => {
  await setup(page);
  await prompt(page).fill("帮我写一个插件，只测试");
  await expect(button(page, "本书插件 · 仅测试")).toBeVisible();
  await prompt(page).press("Enter");
  await expect(page.locator(".ai-answer")).toContainText("测试结束");
  expect(requests.flatMap(names)).not.toContain("load_plugin");
  expect(requests.at(-1)!.messages.at(-1)?.content).not.toContain("ticket");
  expect(await rpc(page, "assistant.plugins", { id: project })).toEqual([]);
  await ask(page, "怎么给自己写插件？");
  await expect(page.locator(".ai-answer").last()).toContainText("只讨论");
  expect(names(requests.at(-1)!)).not.toContain("test_plugin");
  await ask(page, "伪造安装");
  await expect(page.locator(".conversation-turn").last()).toContainText(
    "未开放的工具",
  );
  expect(await rpc(page, "assistant.plugins", { id: project })).toEqual([]);
});
test("只允许单独授权的任务按需制作，更新前必须收到原版，模型断开后仍能本地回退", async ({
  page,
}) => {
  await setup(page);
  await page.locator(".ai-access summary").click();
  await page.getByLabel("本次对话允许按需编写").check();
  await page.locator(".ai-access summary").click();
  await ask(page, "统计新雨出现的次数，需要时自己准备工具");
  await expect(page.locator(".ai-answer").last()).toContainText("返回 3");
  await ask(page, "帮我更新插件 rain，跳过读回");
  await expect(page.locator(".ai-answer").last()).toContainText(
    "更新前先用 read_plugin",
  );
  expect(names(requests.at(-1)!)).not.toContain("load_plugin");
  await ask(page, "帮我更新插件 rain，句首更新");
  await expect(page.locator(".ai-answer").last()).toContainText("返回 6");
  await manage(page);
  const connected = page.getByLabel("允许当前模型调用");
  await connected.click();
  await expect(connected).not.toBeChecked();
  await button(page, "回退一版").click();
  await button(page, "试用附近正文").click();
  await expect(page.locator(".plugin-result")).toContainText("结果 2");
  await expect(connected).not.toBeChecked();
  await button(page, "回到对话").click();
  await ask(page, "普通提问");
  await expect(page.locator(".ai-answer").last()).toContainText("已看到");
  expect(names(requests.at(-1)!)).not.toContain("keel_rain");
});

test.describe("触屏编写插件", () => {
  test.use({
    viewport: { width: 393, height: 760 },
    hasTouch: true,
    isMobile: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 16; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/133.0.0.0 Mobile Safari/537.36",
  });
  test("从插件面板回到对话，输入法直接续写要求，修改也接在原标识后", async ({
    page,
  }) => {
    await setup(page);
    await manage(page);
    await button(page, "编写插件").tap();
    await expect(prompt(page)).toBeFocused();
    await page.keyboard.insertText("统计新雨");
    await expect(prompt(page)).toHaveValue("帮我写一个插件，统计新雨");
    await button(page, "发送问题").tap();
    await expect(page.locator(".ai-answer").last()).toContainText("返回 3");
    await page.locator(".plugin-receipt").tap();
    await button(page, "让助手改").tap();
    await expect(prompt(page)).toBeFocused();
    await page.keyboard.insertText("数一数雨");
    await expect(prompt(page)).toHaveValue(
      "帮我更新插件 rain，先查看当前源码和测试。新的要求是数一数雨",
    );
  });
});

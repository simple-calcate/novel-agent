import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { test, expect, type Page } from "@playwright/test";
import type { Methods } from "../web/src/host/protocol";
import type {
  Message,
  ToolCall,
} from "../web/src/plugins/assistant/connection";
type Request = {
  messages: Message[];
  model: string;
  tools?: { function: { name: string } }[];
};
import { resumeWriting } from "./preferences";
test.beforeEach(resumeWriting);
const btn = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).first();
const editor = (page: Page) => page.getByRole("textbox", { name: "章节正文" });
const rpc = async <K extends keyof Methods>(
  p: Page,
  method: K,
  data: Methods[K][0],
) => {
  const r = await p.request.post("/api/v1/" + method, {
    headers: { "x-yanzhou": "1" },
    data,
  });
  expect(r.ok()).toBeTruthy();
  return (await r.json()).result as Methods[K][1];
};
let model: Server;
let endpoint = "";
let projectId = "";
let requests: Request[] = [];
const gate = {
  id: "fog-gate",
  title: "雾门",
  category: "world",
  content:
    "开门先点南灯。" + "🌫潮水涨落，".repeat(560) + "雾门暗号是三声短笛。",
};
function tool(name: ToolCall["function"]["name"], args: unknown): ToolCall {
  return {
    type: "function",
    id: "tool" + Math.random().toString(36).slice(2),
    function: { name, arguments: JSON.stringify(args) },
  };
}
test.beforeEach(async ({ page }) => {
  requests = [];
  model = createServer(async (req, res) => {
    if (
      req.url !== "/v1/chat/completions" ||
      req.headers.authorization !== "Bearer test-session-key"
    ) {
      res.writeHead(401).end();
      return;
    }
    let body = "";
    for await (const part of req.setEncoding("utf8")) body += part;
    const data = JSON.parse(body) as Request;
    requests.push(data);
    const q =
      data.messages.filter((m) => m.role === "user").at(-1)?.content ?? "";
    const steps = data.messages.filter((m) => m.role === "tool").length;
    if (q.includes("慢回复")) {
      return;
    }
    let message: Message = {
      role: "assistant",
      content: "让船桨上的新漆成为迟来的线索。",
    };
    if (q.includes("大纲") && steps === 0)
      message = {
        role: "assistant",
        content: null,
        tool_calls: [
          tool("find_materials", { category: "person" }),
          tool("search_book", { query: "船桨" }),
        ],
      };
    else if (q.includes("大纲") && steps === 2)
      message = {
        role: "assistant",
        content: null,
        tool_calls: [
          tool("propose_card", {
            title: "夜渡",
            category: "outline",
            content: "阿照发现船桨上有新漆。",
          }),
        ],
      };
    if (q.includes("续写") && !steps)
      message = {
        role: "assistant",
        content: null,
        tool_calls: [tool("propose_prose", { content: "她收起了船桨。" })],
      };
    if (q.includes("阅读目录") && !steps)
      message = {
        role: "assistant",
        content: null,
        tool_calls: [tool("list_chapters", {}), tool("read_chapter", {})],
      };
    if (q.includes("擅查"))
      message = {
        role: "assistant",
        content: null,
        tool_calls: [tool("read_chapter", {})],
      };
    if (q.includes("改人物") && !steps)
      message = {
        role: "assistant",
        content: null,
        tool_calls: [
          tool("find_materials", { category: "person", query: "阿照" }),
        ],
      };
    if (q.includes("改人物") && steps === 1)
      message = {
        role: "assistant",
        content: null,
        tool_calls: [
          tool("propose_card", {
            id: "azhao",
            title: "阿照",
            category: "person",
            content: "旧木匠，识得桐油的气味。",
          }),
        ],
      };
    if (q.includes("雾门暗号")) {
      const blind = tool("propose_card", {
        ...gate,
        content: "只见一行就覆盖",
      });
      const calls =
        steps === 0
          ? [tool("find_materials", { query: "雾门暗号" }), blind]
          : steps === 2
            ? [blind]
            : steps === 3
              ? [tool("find_materials", { id: gate.id })]
              : steps === 4
                ? [
                    tool("propose_card", {
                      ...gate,
                      content: gate.content + "遇风停用。",
                    }),
                  ]
                : [];
      if (calls.length)
        message = { role: "assistant", content: null, tool_calls: calls };
    }
    res
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ choices: [{ message }] }));
  });
  model.listen(0, "127.0.0.1");
  await once(model, "listening");
  const info = model.address();
  if (!info || typeof info === "string") throw Error();
  endpoint = "http://127.0.0.1:" + info.port + "/v1";
  const p = await rpc(page, "book.create", {
    details: {
      title: "夜航" + info.port,
      genre: "悬疑",
      cover: "ink",
      goal: 0,
      synopsis: "",
    },
    origin: "original",
    recording: true,
    chapters: [
      {
        title: "雾夜",
        body: "船桨的旧漆斑驳。\n// 不能发送的秘密船桨\n阿照上船。",
      },
    ],
  });
  projectId = p.doc.id;
  await rpc(page, "manuscript.commit", {
    id: p.doc.id,
    revision: p.revision,
    session: "base",
    requestId: "seed",
    steps: [
      {
        at: Date.now(),
        op: {
          type: "putCard",
          card: {
            category: "person",
            id: "azhao",
            chapter: p.doc.active,
            title: "阿照",
            content: "熟悉木料的船工",
            updatedAt: Date.now(),
          },
        },
      },
    ],
  });
  await page.goto("/");
  await expect(editor(page)).toBeFocused();
  await expect(editor(page)).toContainText("阿照上船");
  await page.keyboard.press("Control+End");
});
test.afterEach(async () => {
  model.closeAllConnections();
  model.close();
});
async function configure(page: Page, tools = true, windowSize?: number) {
  await btn(page, "小鹭写作助手").click();
  await btn(page, "连接写作模型").click();
  await page.getByLabel("接口地址").fill(endpoint);
  await page.getByLabel("模型名称").fill("local-qa");
  await page.getByLabel("API 密钥").fill("test-session-key");
  if (windowSize) {
    await page.locator(".budget-settings summary").click();
    await page.getByLabel("主模型上下文窗口").fill(String(windowSize));
  }
  if (!tools) await page.getByRole("switch", { name: "工具调用" }).click();
  await btn(page, "保存并打开对话").click();
  await expect(page.getByLabel("问小鹭")).toBeFocused();
  expect(requests).toHaveLength(0);
}
async function ask(page: Page, text: string) {
  const input = page.getByLabel("问小鹭");
  await input.fill(text);
  await input.press("Enter");
}
test("可查阅已授权的人物与原文，预览后再把建议写进大纲，轨迹不含聊天和密钥", async ({
  page,
}) => {
  await configure(page);
  await page.locator(".ai-access summary").click();
  await page.getByLabel("允许查本书素材").check();
  await page.getByLabel("允许查目录").check();
  await page.locator(".ai-access summary").click();
  await ask(page, "独特问题甲，帮我写大纲");
  await expect(page.locator(".ai-answer")).toContainText("新漆");
  expect(requests).toHaveLength(3);
  expect(requests[0].tools?.map((t) => t.function.name)).toHaveLength(6);
  expect(JSON.stringify(requests[1])).toContain("熟悉木料的船工");
  expect(JSON.stringify(requests[1])).toContain("船桨的旧漆斑驳");
  expect(JSON.stringify(requests)).not.toContain("不能发送的秘密");
  expect(
    (await rpc(page, "card.list", {})).some(
      (c) => c.project === projectId && c.card.title === "夜渡",
    ),
  ).toBeFalsy();
  await page.getByLabel("建议内容").fill("阿照从新漆辨出伪造的船。");
  await btn(page, "收起小鹭").click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Alt+a");
  await expect(page.getByLabel("建议内容")).toHaveValue(
    "阿照从新漆辨出伪造的船。",
  );
  await btn(page, "存为大纲").click();
  await expect(page.locator(".draft-result")).toContainText("已保存");
  await btn(page, "收起小鹭").click();
  await page.keyboard.press("Alt+a");
  await expect(page.locator(".draft-result")).toContainText("已保存");
  await expect(btn(page, "存为大纲")).toHaveCount(0);
  await btn(page, "收起小鹭").click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+s");
  await expect(page.locator(".save-indicator")).toHaveText("已保存到本机");
  const card = (await rpc(page, "card.list", {})).find(
    (c) => c.project === projectId && c.card.title === "夜渡",
  )!;
  expect(card.card.content).toContain("伪造的船");
  const history = await rpc(page, "history.list", {
    id: card.project,
    limit: 100,
    filter: "assistance",
  });
  expect(
    history.items.some(
      (x) =>
        x.activity?.tool === "assistant.read.person" &&
        x.activity.label === "阿照",
    ),
  ).toBeTruthy();
  expect(
    history.items.some((x) => x.activity?.tool === "assistant.accept.outline"),
  ).toBeTruthy();
  const journal = await rpc(page, "history.export", {
    id: card.project,
    revision: (await rpc(page, "book.open", { id: card.project })).revision,
    after: 0,
    limit: 100,
    includeCards: true,
  });
  expect(JSON.stringify(journal)).not.toMatch(/独特问题甲|test-session-key/);
  expect(
    await page.evaluate(
      () => JSON.stringify(localStorage) + JSON.stringify(sessionStorage),
    ),
  ).not.toMatch(/独特问题甲|test-session-key/);
  await page.reload();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Alt+a");
  await btn(page, "助手设置").click();
  await expect(page.getByLabel("API 密钥")).toHaveValue("");
  await expect(page.getByLabel("模型名称")).toHaveValue("local-qa");
});
test("只聊天不放行读稿工具，取消无响应的请求时仍可写作和保存", async ({
  page,
}) => {
  await configure(page);
  await ask(page, "擅查");
  await expect(page.locator(".conversation .connection-error")).toContainText(
    "未开放",
  );
  expect(JSON.stringify(requests)).not.toContain("船桨");
  await ask(page, "慢回复");
  await expect.poll(() => requests.length).toBe(2);
  await editor(page).focus();
  await page.keyboard.insertText("等候时写的一句。");
  await page.keyboard.press("Control+s");
  await expect(page.locator(".save-indicator")).toHaveText("已保存到本机");
  await btn(page, "停止回复").click();
  await expect(page.locator(".conversation-turn").last()).toContainText(
    "已停止",
  );
  await expect(editor(page)).toContainText("等候时写的一句");
  await ask(page, "说点建议");
  await expect(page.locator(".ai-answer")).toContainText("新漆");
});
test("助手正文只在显式确认的位置插入，单次撤销且不增加手写字数", async ({
  page,
}) => {
  await configure(page);
  const before = await rpc(page, "growth.summary", {});
  await ask(page, "在后面续写");
  await expect(btn(page, "插入正文")).toBeVisible();
  await expect(editor(page)).not.toContainText("她收起");
  await btn(page, "插入正文").click();
  await expect(editor(page)).toContainText("阿照上船。她收起了船桨。");
  await expect(editor(page)).toBeFocused();
  expect((await rpc(page, "growth.summary", {})).total).toBe(before.total);
  await page.keyboard.press("Control+z");
  await expect(editor(page)).not.toContainText("她收起");
  await page.keyboard.press("Alt+a");
  await ask(page, "另一次续写");
  await expect(btn(page, "插入正文")).toBeVisible();
  await editor(page).focus();
  await page.keyboard.insertText("我先改了。");
  await btn(page, "插入正文").click();
  await expect(page.locator(".toast")).toContainText("落笔处有变化");
  await expect(editor(page)).not.toContainText("她收起");
  await btn(page, "改用当前光标").click();
  await btn(page, "插入正文").click();
  await expect(editor(page)).toContainText("我先改了。她收起了船桨。");
});
test("收起后仍能对照提问时的选文，相同范围的等长改稿也要重新确认", async ({
  page,
}) => {
  await configure(page);
  await btn(page, "收起小鹭").click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Shift+Home");
  await page.keyboard.press("Alt+a");
  await ask(page, "请续写一句");
  await expect(btn(page, "替换选中正文")).toBeVisible();
  expect(JSON.stringify(requests)).not.toMatch(/阿照上船|不能发送的秘密/);
  await btn(page, "收起小鹭").click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText("小禾上岸。");
  await page.keyboard.press("Shift+Home");
  await page.keyboard.press("Alt+a");
  await page.locator(".proposal-old summary").click();
  await expect(page.locator(".proposal-old p")).toHaveText("阿照上船。");
  await btn(page, "替换选中正文").click();
  await expect(page.locator(".toast")).toContainText("落笔处有变化");
  await expect(editor(page)).toContainText("小禾上岸。");
  await btn(page, "改用当前光标").click();
  await expect(page.locator(".proposal-old p")).toHaveText("小禾上岸。");
  await btn(page, "替换选中正文").click();
  await expect(editor(page)).toContainText("她收起了船桨。");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect(editor(page)).toContainText("小禾上岸。");
});
test("把大纲建议写在所选原句下方，整段可撤销，助手来源与手写分开", async ({
  page,
}) => {
  const key = (name: string) => page.keyboard.press(name);
  await configure(page);
  await btn(page, "收起小鹭").click();
  await expect(editor(page)).toBeFocused();
  await key("Control+End");
  await key("Shift+ArrowLeft");
  await key("Shift+ArrowLeft");
  await key("Alt+a");
  await page.locator(".ai-access summary").click();
  await page.getByLabel("允许查本书素材").check();
  await page.getByLabel("允许查目录").check();
  await page.locator(".ai-access summary").click();
  const before = await rpc(page, "growth.summary", {});
  await ask(page, "写大纲");
  await expect(btn(page, "写在段下")).toBeVisible();
  await page.getByLabel("建议内容").fill("让阿照藏起灯。\n\n等船靠岸再点亮。");
  await expect(editor(page)).not.toContainText("藏起灯");
  await btn(page, "写在段下").click();
  await expect(editor(page)).toBeFocused();
  await expect(page.locator(".cm-line")).toHaveText([
    "船桨的旧漆斑驳。",
    "不能发送的秘密船桨",
    "阿照上船。",
    "#夜渡：让阿照藏起灯。",
    "",
    "等船靠岸再点亮。",
  ]);
  await expect(page.locator(".cm-note-line")).toHaveCount(4);
  await expect(editor(page).locator('[data-reference="夜渡"]')).toHaveText(
    "夜渡",
  );
  await expect(editor(page)).not.toContainText("//");
  await key("Alt+m");
  await expect(page.getByLabel("筛选素材与注释")).toHaveValue("船。");
  await key("Escape");
  await expect(editor(page)).toBeFocused();
  await key("Control+s");
  await expect(page.locator(".save-indicator")).toHaveText("已保存到本机");
  const project = await rpc(page, "book.open", { id: projectId });
  expect(project.doc.cards.map((item) => item.title)).toEqual(["阿照"]);
  expect((await rpc(page, "growth.summary", {})).total).toBe(before.total);
  const history = await rpc(page, "history.list", {
    id: projectId,
    limit: 100,
    filter: "assistance",
  });
  const accepted = history.items.filter(
    (x) => x.activity?.tool === "assistant.annotate.outline",
  );
  expect(accepted).toHaveLength(1);
  expect(accepted[0].activity?.line).toBe(4);
  const opts = { id: projectId, revision: project.revision };
  const preview = await rpc(page, "training.preview", {
    ...opts,
    options: {
      byParagraph: true,
      includeImports: false,
      includeReflections: true,
      includeResearch: true,
    },
  });
  expect(preview.edits + preview.reflections).toBe(0);
  const journal = await rpc(page, "history.export", {
    ...opts,
    after: 0,
    limit: 100,
    includeCards: false,
  });
  expect(JSON.stringify(journal)).not.toMatch(/藏起灯|夜渡|靠岸再点亮/);
  await key("Control+Shift+p");
  await expect(page.locator(".clean-sheet .cm-line")).toHaveText([
    "船桨的旧漆斑驳。",
    "阿照上船。",
  ]);
  await key("Escape");
  await expect(editor(page)).toBeFocused();
  await key("Alt+m");
  await key("Alt+2");
  await page.getByLabel("筛选素材与注释").fill("夜渡");
  await expect(page.locator(".inline-list")).toContainText("让阿照藏起灯");
  await key("Escape");
  await expect(editor(page)).toBeFocused();
  await key("Control+z");
  await expect(page.locator(".cm-line")).toHaveCount(3);
  await expect(editor(page)).not.toContainText("藏起灯");
});
test("普通聊天可写为随文思路，光标变化时要重新确认，在空思路处原地填入", async ({
  page,
}) => {
  await configure(page, false);
  await ask(page, "我有点卡住了");
  await page.locator(".answer-actions summary").click();
  await btn(page, "随文思路").click();
  await expect(page.locator(".ai-draft")).toContainText("随文思路");
  await expect(btn(page, "插入正文")).toHaveCount(0);
  await editor(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".empty-thought")).toHaveCount(1);
  await btn(page, "写在段下").click();
  await expect(page.locator(".toast")).toContainText("落笔处有变化");
  await expect(editor(page)).not.toContainText("新漆");
  await btn(page, "改用当前光标").click();
  await btn(page, "写在段下").click();
  await expect(editor(page)).toBeFocused();
  await expect(page.locator(".cm-line")).toHaveCount(4);
  await expect(page.locator(".cm-note-line").last()).toHaveText(
    "让船桨上的新漆成为迟来的线索。",
  );
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.insertText("她等着。");
  await page.keyboard.press("Control+Shift+p");
  await expect(page.locator(".clean-sheet .cm-line")).toHaveText([
    "船桨的旧漆斑驳。",
    "阿照上船。",
    "她等着。",
  ]);
});
test("选到换行符时建议仍放在原段下，空白正文处留一行可直接动笔", async ({
  page,
}) => {
  const key = (k: string) => page.keyboard.press(k);
  await configure(page, false);
  await btn(page, "收起小鹭").click();
  await expect(editor(page)).toBeFocused();
  await key("Control+End");
  await key("Shift+Enter");
  await page.keyboard.insertText("她等着。");
  await key("Home");
  await key("Shift+ArrowUp");
  const note = async (text: string) => {
    await key("Alt+a");
    await ask(page, "给这里加点悬念");
    await page.locator(".answer-actions summary").last().click();
    await page
      .locator(".answer-actions")
      .last()
      .getByRole("button", { name: "随文思路" })
      .click();
    await page.getByLabel("建议内容").fill(text);
    await btn(page, "写在段下").click();
    await expect(editor(page)).toBeFocused();
  };
  await note("等到第二声钟响。");
  await expect(page.locator(".cm-line")).toHaveText([
    "船桨的旧漆斑驳。",
    "不能发送的秘密船桨",
    "阿照上船。",
    "等到第二声钟响。",
    "她等着。",
  ]);
  await key("Control+End");
  await key("Shift+Enter");
  await note("先让读者听见浪声。");
  await page.keyboard.insertText("水退了。");
  await expect(page.locator(".cm-note-line").last()).toHaveText(
    "先让读者听见浪声。",
  );
  await key("Control+Shift+p");
  await expect(page.locator(".clean-sheet .cm-line")).toHaveText([
    "船桨的旧漆斑驳。",
    "阿照上船。",
    "她等着。",
    "水退了。",
  ]);
});
test("先读再改人物，采纳前显示原文且不创建重名人物", async ({ page }) => {
  await configure(page);
  await page.locator(".ai-access summary").click();
  await page.getByLabel("允许查本书素材").check();
  await page.locator(".ai-access summary").click();
  await ask(page, "改人物");
  await expect(btn(page, "更新人物")).toBeVisible();
  await page.locator(".proposal-old summary").click();
  await expect(page.locator(".proposal-old")).toContainText("熟悉木料");
  await btn(page, "更新人物").click();
  await expect(page.locator(".draft-result")).toContainText("已更新");
  await btn(page, "收起小鹭").click();
  await btn(page, "作品素材").click();
  await expect(page.locator(".note-item")).toHaveCount(1);
  await expect(page.locator(".note-item")).toContainText("识得桐油");
});
test("长设定先给出关键词所在原句，同批或只读片段不能提议覆盖，读完后仍需采纳", async ({
  page,
}) => {
  const p = await rpc(page, "book.open", { id: projectId });
  await rpc(page, "manuscript.commit", {
    id: projectId,
    revision: p.revision,
    session: "materials",
    requestId: "long-gate",
    steps: [
      {
        at: Date.now(),
        op: {
          type: "putCard",
          card: { ...gate, chapter: p.doc.active, updatedAt: Date.now() },
        },
      },
    ],
  });
  await page.reload();
  await expect(editor(page)).toBeFocused();
  await configure(page, true, 65536);
  await page.locator(".ai-access summary").click();
  await page.getByLabel("允许查本书素材").check();
  await page.locator(".ai-access summary").click();
  await ask(page, "查一下雾门暗号，补充遇风的设定");
  await expect(page.locator(".ai-answer")).toBeVisible();
  expect(requests).toHaveLength(5);
  const replies = requests
    .at(-1)!
    .messages.filter((m) => m.role === "tool")
    .map((m) => JSON.parse(m.content!));
  expect(replies[0][0].content).toContain("雾门暗号是三声短笛");
  expect(replies[0][0].content).not.toContain("开门先点南灯");
  expect(Array.from(replies[0][0].content).length).toBeLessThanOrEqual(1800);
  expect(replies[0][0].partial).toBe(true);
  expect(replies[1].error).toBeTruthy();
  expect(replies[2].error).toBeTruthy();
  expect(replies[3][0].content).toBe(gate.content);
  expect(replies[4].status).toContain("尚未写入");
  await page.locator(".work-name").last().click();
  await expect(page.locator(".work-detail")).toContainText(
    "查阅设定 · 雾门 · 节选",
  );
  await expect(page.locator(".work-detail")).toContainText(
    "查阅设定 · 雾门 · 已读完",
  );
  await expect(page.locator(".work-context")).toContainText("未带旧问答");
  await expect(page.getByLabel("建议内容")).toHaveValue(
    gate.content + "遇风停用。",
  );
  const saved = async () =>
    (await rpc(page, "card.list", {})).find(
      (c) => c.project === projectId && c.card.id === gate.id,
    )!.card.content;
  expect(await saved()).toEqual(gate.content);
  await btn(page, "更新设定").click();
  await expect(page.locator(".draft-result")).toContainText("已更新");
  expect(await saved()).toEqual(gate.content + "遇风停用。");
  expect(JSON.stringify(requests)).not.toContain("不能发送的秘密");
});
test("不支持工具的模型可普通对话，改变授权后不发送之前的对话", async ({
  page,
}) => {
  await configure(page, false);
  await page.locator(".ai-access summary").click();
  await btn(page, "光标附近").click();
  await expect(page.locator(".access-preview")).toContainText("船桨的旧漆");
  await expect(page.locator(".access-preview")).not.toContainText("不能发送");
  await ask(page, "前一条私有消息");
  await expect(page.locator(".ai-answer")).toBeVisible();
  expect(requests[0].tools).toBeUndefined();
  expect(JSON.stringify(requests[0])).not.toContain("不能发送");
  await page.locator(".work-name").first().click();
  await expect(page.locator(".work-context")).toContainText("光标附近");
  await btn(page, "不附文稿").click();
  await ask(page, "另一条消息");
  await expect(page.locator(".ai-answer")).toHaveCount(2);
  expect(JSON.stringify(requests[1])).not.toMatch(/船桨|私有消息/);
  await page.locator(".answer-actions summary").last().click();
  await page
    .locator(".answer-actions")
    .last()
    .getByRole("button", { name: "时间线" })
    .click();
  await btn(page, "存为时间线").click();
  await expect(page.locator(".draft-result")).toContainText("已保存");
});
test("选文和人物入口只预填问题，能隐藏选中思路、撤回上次授权并接着写", async ({
  page,
}) => {
  await configure(page);
  await page.locator(".ai-access summary").click();
  await page.getByLabel("允许查本书素材").check();
  await page.getByLabel("在以上范围内包含").check();
  await btn(page, "收起小鹭").click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+a");
  await btn(page, "问小鹭").click();
  const query = page.getByRole("textbox", { name: "问小鹭", exact: true });
  await expect(query).toHaveValue(/这段读起来/);
  await expect(page.locator(".access-preview")).toBeVisible();
  await expect(page.locator(".access-preview")).toContainText("阿照上船。");
  await expect(page.locator(".access-preview")).not.toContainText("秘密");
  await expect(page.getByLabel("允许查本书素材")).not.toBeChecked();
  await query.press("Escape");
  await expect(editor(page)).toBeFocused();
  await btn(page, "问小鹭").click();
  await expect(query).toHaveValue(/^这段读起来顺吗？请给两条具体修改建议。$/);
  expect(requests).toHaveLength(0);
  await query.press("Enter");
  await expect(page.locator(".ai-answer")).toBeVisible();
  expect(JSON.stringify(requests)).toContain("阿照上船。");
  expect(JSON.stringify(requests)).not.toContain("秘密");
  await btn(page, "收起小鹭").click();
  await page.keyboard.press("Alt+m");
  await btn(page, "人物").click();
  await btn(page, "和小鹭聊人物").click();
  await expect(query).toHaveValue(/设计一个/);
  await expect(page.locator(".ai-access summary")).toHaveText("只发对话");
  expect(requests).toHaveLength(1);
  await query.press("Enter");
  await expect(page.locator(".ai-answer")).toHaveCount(2);
  expect(JSON.stringify(requests[1])).not.toMatch(/阿照上船|这段读起来|船桨/);
  await btn(page, "收起小鹭").click();
  await expect(editor(page)).toBeFocused();
});
test("追问可接着讨论模型的上版草稿，不会传出作者尚未分享的改动", async ({
  page,
}) => {
  await configure(page);
  await ask(page, "续写两句");
  await expect(page.locator(".ai-answer")).toBeVisible();
  await page
    .getByLabel("建议内容")
    .fill("我改在了草稿框里，这四个字不要外发。");
  await ask(page, "把动作写慢些");
  await expect(page.locator(".ai-answer")).toHaveCount(2);
  const last = JSON.stringify(requests.at(-1));
  expect(last).toContain("她收起了船桨。");
  expect(last).not.toContain("我改在了草稿框里");
  await btn(page, "新对话").click();
  await ask(page, "换个方向");
  await expect(page.locator(".ai-answer")).toHaveCount(1);
  expect(JSON.stringify(requests.at(-1))).not.toMatch(
    /她收起了船桨|动作写慢些/,
  );
});
test("作者可以单独选中一行思路提问，明确允许并预览前不会发送", async ({
  page,
}) => {
  await configure(page);
  await btn(page, "收起小鹭").click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await expect(page.locator(".writer-status")).toContainText("已选思路");
  await btn(page, "问小鹭").click();
  const query = page.getByRole("textbox", { name: "问小鹭", exact: true });
  await expect(query).toHaveValue(/这条思路/);
  await expect(page.locator(".access-preview")).toContainText("思路已隐藏");
  await query.press("Enter");
  await expect(page.locator(".toast")).toContainText("没有可分享的节选");
  expect(requests).toHaveLength(0);
  await page.getByLabel("在以上范围内包含").check();
  await expect(page.locator(".access-preview")).toContainText(
    "（思路）不能发送的秘密船桨",
  );
  await btn(page, "发送问题").click();
  await expect(page.locator(".ai-answer")).toBeVisible();
  const data = JSON.stringify(requests);
  expect(data).toContain("不能发送的秘密船桨");
  expect(data).not.toMatch(/阿照上船|船桨的旧漆/);
});
test("授权读章时阅读的是本书纯正文，切换界面保留对话，通读时自动收起", async ({
  page,
}) => {
  await configure(page);
  await page.locator(".ai-access summary").click();
  await page.getByLabel("允许查目录").check();
  await page.locator(".ai-access summary").click();
  await ask(page, "阅读目录和本章");
  await expect(page.locator(".ai-answer")).toBeVisible();
  expect(requests).toHaveLength(2);
  const replies = requests[1].messages
    .filter((m) => m.role === "tool")
    .map((m) => JSON.parse(m.content!));
  expect(replies[0].chapters).toHaveLength(1);
  expect(replies[0].chapters[0].title).toBe("雾夜");
  expect(replies[1].text).toBe("船桨的旧漆斑驳。\n阿照上船。");
  expect(replies[1].line).toBe(1);
  await btn(page, "切换界面").click();
  await expect(page.locator(".folio-paper")).toBeVisible();
  await expect(page.locator(".ai-answer")).toContainText("新漆");
  await editor(page).focus();
  await page.keyboard.press("Control+Shift+p");
  await expect(page.locator(".clean-sheet")).toBeVisible();
  await expect(page.locator(".assistant-window")).not.toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Alt+a");
  await expect(page.locator(".ai-answer")).toContainText("新漆");
  await editor(page).focus();
  await page.keyboard.press("Control+Shift+f");
  await expect(page.locator(".assistant-window")).not.toBeVisible();
});

test("收起再点头像，保持原对话、未发文字和正在读的那一段", async ({ page }) => {
  await configure(page, false);
  for (let i = 1; i <= 7; i++) {
    await ask(page, "第" + i + "次问船会驶向哪里？");
    await expect(page.locator(".ai-answer")).toHaveCount(i);
  }
  const log = page.locator(".conversation");
  const first = log.locator(".author-question").first();
  await log.hover();
  await page.mouse.wheel(0, -2400);
  await expect(first).toBeInViewport();
  await page.getByLabel("问小鹭").fill("这句还想再斟酌");
  await btn(page, "收起小鹭").click();
  await expect(log).not.toBeVisible();
  await btn(page, "小鹭写作助手").click();
  await expect(log).toBeVisible();
  await expect(first).toBeInViewport({ timeout: 1200 });
  await expect(page.getByLabel("问小鹭")).toHaveValue("这句还想再斟酌");
  await expect(log.locator(".ai-answer")).toHaveCount(7);
  expect(requests).toHaveLength(7);
});

test("收起再开长对话，窗口足够时同话题超过二十轮仍可找回第一问", async ({
  page,
}) => {
  await configure(page);
  await ask(page, "续写两句，第一问留着核对");
  await expect(page.locator(".ai-answer")).toBeVisible();
  await page.getByLabel("建议内容").fill("改过但没采用的开篇");
  const questions = ["续写两句，第一问留着核对"];
  for (let i = 2; i <= 23; i++) {
    const q = "再想想第" + i + "处的月色？";
    await ask(page, q);
    questions.push(q);
    await expect(page.locator(".author-question").last()).toHaveText(q);
    await expect(
      page.locator(".conversation-turn").last().locator(".ai-answer"),
    ).toBeVisible();
  }
  await btn(page, "收起小鹭").click();
  await page.keyboard.press("Alt+a");
  const log = page.locator(".conversation");
  await expect(log).toBeVisible();
  await expect(log.locator(".ai-answer").last()).toBeInViewport();
  expect(await log.locator(".author-question").allTextContents()).toEqual(
    questions,
  );
  await expect(log.locator(".ai-answer")).toHaveCount(23);
  await expect(page.getByLabel("建议内容")).toHaveValue("改过但没采用的开篇");
  const last = JSON.stringify(requests.at(-1));
  expect(last).toContain("第一问留着核对");
  expect(last).not.toContain("改过但没采用的开篇");
  expect(last).toContain("第22处");
  expect(
    requests
      .at(-1)!
      .messages.filter((m) => m.role === "user")
      .map((m) => m.content),
  ).toEqual(questions);
});

test("从创作跟进或搭档造型收起，再打开能直接看见上一轮问答", async ({
  page,
}) => {
  await configure(page);
  await ask(page, "你看船会驶向哪儿？");
  const answer = page.locator(".ai-answer");
  await expect(answer).toBeVisible();
  for (const subpage of ["创作跟进", "设计与更换搭档"]) {
    await btn(page, subpage).click();
    await expect(answer).toBeHidden();
    await btn(page, "收起小鹭").click();
    await btn(page, "小鹭写作助手").click();
    await expect(answer).toBeInViewport({ timeout: 1400 });
    await expect(page.getByLabel("问小鹭")).toBeFocused();
  }
});

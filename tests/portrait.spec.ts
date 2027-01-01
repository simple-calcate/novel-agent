import { test, expect, type Page } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import type { Methods } from "../web/src/host/protocol";
import type { Message } from "../web/src/plugins/assistant/connection";
import { resumeWriting } from "./preferences";

const btn = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const field = (page: Page) => page.locator(".ask textarea");
const trial = (page: Page) => page.locator(".try-on").last();
const editor = (page: Page) => page.getByRole("textbox", { name: "章节正文" });
const ask = async (page: Page, q: string) => {
  await field(page).fill(q);
  await field(page).press("Enter");
};
async function rpc<K extends keyof Methods>(
  p: Page,
  method: K,
  data: Methods[K][0],
): Promise<Methods[K][1]> {
  const response = await p.request.post("/api/v1/" + method, {
    headers: { "x-yanzhou": "1" },
    data,
  });
  if (!response.ok()) throw Error(await response.text());
  return (await response.json()).result;
}
const body =
  "窗外的钟响了三声。\n// @沈霜：银色长发，蓝眼睛，一袭红衣。冷静寡言。秘密口令青瓷。\n// @同名：白衣。";
const make = (page: Page, title: string, text: string) =>
  rpc(page, "book.create", {
    recording: true,
    origin: "original",
    details: { title, synopsis: "", genre: "奇幻", cover: "ink", goal: 0 },
    chapters: [{ title: "第一章 寒山", body: text }],
  });
type Query = { messages: Message[]; model: string; tools?: unknown };
type Picture = { model: string; prompt: string; n: number; size: string };
let service: Server,
  endpoint: string,
  id: string,
  requests: Query[],
  paintings: Picture[],
  png: string;
test.beforeEach(resumeWriting);
test.beforeEach(async ({ page }) => {
  requests = [];
  paintings = [];
  png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 48;
    const g = canvas.getContext("2d")!;
    g.fillStyle = "teal";
    g.fillRect(1, 1, 46, 46);
    return canvas.toDataURL().split(",")[1];
  });
  service = createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer portrait-test-token") {
      res.writeHead(401).end();
      return;
    }
    let raw = "";
    for await (const part of req.setEncoding("utf8")) raw += part;
    const reply = (value: unknown) =>
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(value));
    if (req.url === "/v1/images/generations") {
      const query: Picture = JSON.parse(raw);
      paintings.push(query);
      if (query.prompt.includes("长时间绘图")) return;
      if (query.prompt.includes("只给网址")) {
        reply({ data: [{ url: "https://example.invalid/forbidden.png" }] });
        return;
      }
      reply({ data: [{ b64_json: png }] });
      return;
    }
    if (req.url !== "/v1/chat/completions") {
      res.writeHead(404).end();
      return;
    }
    const query = JSON.parse(raw) as Query;
    requests.push(query);
    const q =
      query.messages.filter((m) => m.role === "user").at(-1)?.content ?? "";
    const design = query.messages[0].content?.includes("搭档造型师");
    if (q.includes("慢回复")) return;
    let message: Message = { role: "assistant", content: "纸灯可以留到天亮。" };
    if (design) {
      const patch = q.includes("只改动作")
        ? {
            name: "越权改名",
            form: "cat",
            voice: "不应改变",
            thinking: "tilt",
            speaking: "wave",
          }
        : {
            name: "灯九",
            form: "dragon",
            eyes: "#ffd876",
            coat: "#457c70",
            voice: "先反问再鼓励，称呼作者为船长。",
            sample: "船长，雾里有什么？",
            look: "琥珀眼的青龙，背着一盏橙灯。",
            idle: "float",
            thinking: "tail",
            ornament: "moon",
            book: "bad",
            photo: "https://example.invalid/no.png",
            script: "alert(1)",
          };
      message.content = q.includes("无效回复")
        ? "not JSON"
        : "\x60\x60\x60json\n" + JSON.stringify(patch) + "\n\x60\x60\x60";
    }
    if (
      q.includes("续写一句") &&
      !query.messages.some((m) => m.role === "tool")
    )
      message = {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "offer",
            type: "function",
            function: {
              name: "propose_prose",
              arguments: JSON.stringify({ content: "纸灯亮了。" }),
            },
          },
        ],
      };
    reply({ choices: [{ message }] });
  });
  service.listen(0, "127.0.0.1");
  await once(service, "listening");
  const info = service.address();
  if (!info || typeof info === "string") throw Error();
  endpoint = "http://127.0.0.1:" + info.port + "/v1/chat/completions";
  const book = await make(page, "寻灯" + info.port, body);
  id = book.doc.id;
  await rpc(page, "manuscript.commit", {
    id,
    revision: book.revision,
    requestId: "seed",
    session: "seed",
    steps: ["阿照", "同名"].map((title, i) => ({
      at: Date.now(),
      op: {
        type: "putCard",
        card: {
          category: "person",
          chapter: book.doc.active,
          title,
          id: "actor-" + i,
          content: "戴着眼镜的少年。性格腼腆。没有给任何人看的备注。",
          updatedAt: Date.now(),
        },
      },
    })),
  });
  await page.goto("/");
  await expect(editor(page)).toBeFocused();
  await btn(page, "小鹭写作助手").click();
});
test.afterEach(() => {
  service.closeAllConnections();
  service.close();
});
async function connect(page: Page, painter = false, tools = true) {
  await btn(page, "连接写作模型").click();
  await page.getByLabel("接口地址").fill(endpoint);
  await page.getByLabel("模型名称").fill("chat-demo");
  await page.getByLabel("API 密钥").fill("portrait-test-token");
  if (painter) {
    await page.locator(".paint-settings summary").click();
    await page.getByLabel("绘图模型", { exact: true }).fill("paint-demo");
  }
  if (!tools) await page.getByRole("switch", { name: "工具调用" }).click();
  await btn(page, "保存并打开对话").click();
  await expect(field(page)).toBeFocused();
}

test("离线对话可试动作、追改、收藏、换回和重新打开，切换前端后仍是同一位搭档", async ({
  page,
}) => {
  await ask(
    page,
    "把自己变成一只戴圆框眼镜、披星空斗篷的小黑猫，叫你阿墨。平时趴着睡觉，思考时尾巴轻轻摆动，性格温柔。",
  );
  await expect(trial(page)).toContainText("阿墨");
  const avatar = trial(page).locator(".doll");
  await expect(avatar).toHaveAttribute("data-motion", "sleep");
  await expect(page.locator(".pet-profile .doll")).toHaveAttribute(
    "data-figure",
    "egret",
  );
  await btn(page, "试试思考").click();
  await expect(avatar).toHaveAttribute("data-motion", "tail");
  await btn(page, "收藏搭档").click();
  await ask(page, "只改动作，思考时歪头，回答时点头");
  await expect(page.locator(".try-on")).toHaveCount(2);
  await expect(trial(page)).toContainText("歪头");
  await expect(trial(page)).toContainText("温柔");
  await ask(page, "就用这个");
  await expect(page.locator(".assistant-title b")).toHaveText("阿墨");
  await btn(page, "收起阿墨").click();
  await expect(btn(page, "阿墨写作助手").locator(".doll")).toHaveAttribute(
    "data-figure",
    "cat",
  );
  await btn(page, "切换界面").click();
  await btn(page, "阿墨写作助手").click();
  await expect(page.locator(".try-on")).toHaveCount(2);
  await ask(page, "换回小鹭");
  await expect(page.locator(".assistant-title b")).toHaveText("小鹭");
  await ask(page, "换回阿墨");
  await expect(page.locator(".try-on")).toHaveCount(3);
  await expect(trial(page)).toContainText("摇尾巴");
  await trial(page).getByRole("button", { name: "换上" }).click();
  await page.reload();
  await btn(page, "阿墨写作助手").click();
  await btn(page, "设计与更换搭档").click();
  await expect(page.locator(".saved-pet")).toHaveCount(2);
  await btn(page, "取消收藏阿墨").click();
  await expect(page.locator(".saved-pet")).toHaveCount(1);
  await expect(page.locator(".assistant-title b")).toHaveText("阿墨");
  await expect(editor(page)).toContainText("窗外的钟响了三声。");
  expect(requests).toHaveLength(0);
  expect((await rpc(page, "book.open", { id })).doc.cards).toHaveLength(2);
});
test("书中人可取自人物卡或行间思路，重名要选择，保留原稿、跨书隔离", async ({
  page,
}) => {
  await connect(page);
  await ask(page, "我想用自己小说里的人物");
  await expect(page.locator(".person-row")).toHaveCount(4);
  await ask(page, "你能扮演一下沈霜吗？");
  await expect(trial(page).locator("h3")).toHaveText("沈霜");
  await btn(page, "新对话").click();
  await ask(page, "请让书里的同名来陪我写作");
  await expect(page.locator(".person-row")).toHaveCount(2);
  await expect(page.locator(".person-row").first()).toContainText("同名");
  await page
    .locator(".person-row")
    .filter({ hasText: "人物素材" })
    .filter({ hasText: "同名" })
    .click();
  await expect(trial(page)).toContainText("腼腆细心");
  await ask(page, "换成沈霜");
  await expect(trial(page)).toContainText("冷静克制");
  await expect(trial(page)).toContainText("沈霜");
  await page.setViewportSize({ width: 320, height: 565 });
  const putOn = trial(page).getByRole("button", { name: "换上" });
  await expect(putOn).toBeInViewport({ ratio: 1 });
  await putOn.click();
  await expect(page.locator(".assistant-title b")).toHaveText("沈霜");
  await page.setViewportSize({ width: 1320, height: 840 });
  expect(requests).toHaveLength(0);
  await ask(page, "我有点卡住了");
  await expect(page.locator(".ai-answer")).toHaveCount(1);
  expect(requests[0].messages[0].content).toContain("沈霜");
  expect(requests[0].messages[0].content).toContain("惜字如金");
  expect(JSON.stringify(requests)).not.toMatch(
    /秘密口令|窗外的钟|没有给任何人|银色长发|来当我的助手/,
  );
  await btn(page, "收起沈霜").click();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Control+a");
  await expect(btn(page, "问沈霜")).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Control+s");
  const book = await rpc(page, "book.open", { id });
  expect(book.doc.cards[0].content).toContain("没有给任何人");
  const chapter = await rpc(page, "chapter.read", {
    id,
    revision: book.revision,
    chapter: book.doc.active,
  });
  expect(chapter.body).toBe(body);
  const title = "另一部作品" + id;
  await make(page, title, "江上。");
  await btn(page, "返回书房").click();
  await page.locator(".shelf-toggle").click();
  await btn(page, "打开《" + title + "》").click();
  await expect(btn(page, "小鹭写作助手")).toBeVisible();
  await expect(editor(page)).toContainText("江上。");
});
test("模型设计与写作上下文隔离，换上后保留草稿和对话，模型未获授权的字段无效", async ({
  page,
}) => {
  await connect(page);
  await ask(page, "续写一句");
  await expect(page.getByLabel("建议内容")).toHaveValue("纸灯亮了。");
  await page.getByLabel("建议内容").fill("这段在本地暂存，还没给模型。");
  await ask(page, "给你换个形象，按夜色里的灯火设计一个搭档");
  await expect(trial(page)).toContainText("AI 设计");
  await expect(trial(page)).toContainText("灯九");
  await expect(trial(page).locator(".doll")).toHaveAttribute(
    "data-figure",
    "dragon",
  );
  expect(requests.at(-1)?.tools).toBeUndefined();
  expect(requests.at(-1)?.messages).toHaveLength(2);
  expect(JSON.stringify(requests.at(-1))).not.toMatch(/纸灯|青瓷|暂存|续写/);
  await ask(page, "只改动作，思考时歪头，回复时挥手");
  await expect(page.locator(".try-on")).toHaveCount(2);
  await expect(trial(page)).toContainText("歪头");
  await expect(trial(page)).toContainText("灯九");
  await expect(trial(page)).not.toContainText("越权");
  await trial(page).getByRole("button", { name: "换上" }).click();
  await expect(field(page)).toHaveAccessibleName("问灯九");
  await ask(page, "先聊聊刚才的段落");
  await expect(page.locator(".ai-answer")).toHaveCount(2);
  const input = JSON.stringify(requests.at(-1)?.messages);
  expect(input).toContain("船长");
  expect(input).toContain("纸灯亮了");
  expect(input).not.toMatch(
    /暂存|青瓷|越权|搭档造型师|灯火设计|example.invalid|alert/,
  );
  await expect(page.getByLabel("建议内容")).toHaveValue(
    "这段在本地暂存，还没给模型。",
  );
  await expect(editor(page)).not.toContainText("纸灯亮了");
  const all = await page.evaluate(() => JSON.stringify(localStorage));
  expect(all).not.toMatch(/青瓷|暂存|portrait-test-token|example.invalid/);
});
test("对话模型无工具也能设计，图片导入只存本机缩略图，绘图只发核过的描述", async ({
  page,
}) => {
  await connect(page, true, false);
  await btn(page, "设计与更换搭档").click();
  const file = page.getByLabel("选择搭档图片");
  await file.setInputFiles({
    name: "unsafe.png",
    mimeType: "image/png",
    buffer: Buffer.from("<svg/>"),
  });
  await expect(page.getByRole("alert")).toContainText("PNG");
  await file.setInputFiles({
    name: "私有文件名.png",
    mimeType: "image/png",
    buffer: Buffer.from(png, "base64"),
  });
  await expect(trial(page).locator("image")).toHaveAttribute(
    "href",
    /^data:image\/(webp|png);base64,/u,
  );
  await ask(page, "只改性格，直接一点");
  await expect(page.locator(".try-on")).toHaveCount(2);
  await expect(trial(page).locator("image")).toHaveCount(1);
  expect(requests).toHaveLength(1);
  expect(JSON.stringify(requests)).not.toMatch(
    /data:image|私有文件名|秘密口令/,
  );
  await trial(page).getByRole("button", { name: "用 AI 绘图" }).click();
  await page
    .getByLabel("画面描述", { exact: true })
    .fill("星空里一位背着灯的守夜人。");
  expect(paintings).toHaveLength(0);
  await btn(page, "生成一张").click();
  await expect(page.locator(".try-on")).toHaveCount(3);
  await expect(trial(page)).toContainText("AI 绘图");
  expect(paintings).toEqual([
    {
      model: "paint-demo",
      prompt: "星空里一位背着灯的守夜人。",
      size: "1024x1024",
      n: 1,
    },
  ]);
  await trial(page).getByRole("button", { name: "换上" }).click();
  await page.reload();
  await expect(page.locator(".perch .doll image")).toHaveCount(1);
  await page.locator(".perch").click();
  await ask(page, "换回动画造型");
  await expect(trial(page)).toContainText("本机试装");
  await expect(trial(page).locator("image")).toHaveCount(0);
  expect(requests).toHaveLength(1);
  await trial(page).getByRole("button", { name: "换上" }).click();
  await expect(page.locator(".pet-profile image")).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(
    /私有文件名|portrait-test-token|守夜人/,
  );
});
test("单独发给造型师的片段可删改，不进入桌面问题和后续写作上下文", async ({
  page,
}) => {
  await connect(page, true);
  await ask(page, "让小说里的沈霜来做我的搭档");
  await btn(page, "让 AI 参考人物片段").click();
  const excerpt = page.getByRole("textbox", { name: "人物片段", exact: true });
  await expect(excerpt).toHaveValue(/秘密口令/);
  expect(requests).toHaveLength(0);
  await excerpt.fill("保留银发，善于从植物看天色。");
  await btn(page, "发送片段并设计").click();
  await expect(page.locator(".try-on")).toHaveCount(2);
  await expect(trial(page)).toContainText("AI 设计");
  await expect(trial(page)).toContainText("沈霜");
  await expect(trial(page)).not.toContainText("灯九");
  await expect(page.locator(".author-question").last()).not.toContainText(
    "从植物看天色",
  );
  expect(requests).toHaveLength(1);
  expect(requests[0].tools).toBeUndefined();
  expect(requests[0].messages[1].content).toContain("从植物看天色");
  expect(JSON.stringify(requests)).not.toMatch(
    /秘密口令|窗外的钟|没有给任何人|白衣/,
  );
  await trial(page).getByRole("button", { name: "换上" }).click();
  await ask(page, "继续聊第一段");
  await expect(page.locator(".ai-answer")).toHaveCount(1);
  expect(requests.at(-1)?.messages[0].content).toContain("沈霜");
  expect(JSON.stringify(requests.at(-1))).not.toContain("从植物看天色");
  expect(paintings).toHaveLength(0);
});
test("设计可以停止，格式错误回退本机，绘图拒绝外链，过程中不自动应用", async ({
  page,
}) => {
  await connect(page, true);
  await ask(page, "把你变成小兔，慢回复");
  await expect(page.locator(".pet-profile .doll")).toHaveAttribute(
    "data-scene",
    "thinking",
  );
  await btn(page, "停止回复").click();
  await expect(page.locator(".connection-error")).toContainText("已停止");
  await expect(trial(page)).toHaveCount(0);
  await ask(page, "把你变成一只狐狸，无效回复");
  await expect(trial(page)).toContainText("本机试装");
  await expect(trial(page).locator(".doll")).toHaveAttribute(
    "data-figure",
    "fox",
  );
  await btn(page, "用 AI 绘图").click();
  await page.getByLabel("画面描述", { exact: true }).fill("只给网址");
  await btn(page, "生成一张").click();
  await expect(page.locator(".connection-error").last()).toContainText(
    "b64_json",
  );
  await btn(page, "用 AI 绘图").click();
  await page.getByLabel("画面描述", { exact: true }).fill("长时间绘图");
  await btn(page, "生成一张").click();
  await expect.poll(() => paintings.length).toBe(2);
  await btn(page, "停止回复").click();
  await expect(page.locator(".connection-error").last()).toContainText(
    "已停止",
  );
  await expect(page.locator(".try-on")).toHaveCount(1);
  await expect(page.locator(".pet-profile .doll")).toHaveAttribute(
    "data-figure",
    "egret",
  );
});
test("陪写动作只响应编辑，停笔回待机，输入不发给模型", async ({ page }) => {
  await ask(page, "我打字时你也跟着写，停下来就喝茶");
  await expect(trial(page)).toContainText("落笔");
  await btn(page, "试试陪写").click();
  await expect(trial(page).locator(".doll-pen")).toHaveCount(1);
  await btn(page, "换上").click();
  await btn(page, "收起小鹭").click();
  await expect(editor(page)).toBeFocused();
  const pet = page.locator(".perch .doll");
  await expect(pet).toHaveAttribute("data-motion", "tea");
  await page.keyboard.press("ArrowRight");
  await expect(pet).toHaveAttribute("data-motion", "tea");
  await page.keyboard.insertText("这次只在本地写。");
  await expect(pet).toHaveAttribute("data-scene", "writing");
  await expect(pet.locator(".doll-pen")).toHaveCount(1);
  await expect(pet).toHaveAttribute("data-motion", "tea", { timeout: 5000 });
  expect(requests).toHaveLength(0);
});
test("连续试装仍保留待采纳的改稿，口头收藏后能直接换上上一版", async ({
  page,
}) => {
  await connect(page);
  await ask(page, "续写一句");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const draft = page.getByLabel("建议内容");
  await expect(draft).toHaveValue("纸灯亮了。");
  await draft.fill("搁在这里，还要再看看。");
  for (let i = 0; i < 21; i++) {
    const who = i % 2 ? "沈霜" : "阿照";
    await ask(page, "换成" + who);
    await expect(trial(page).locator("h3")).toHaveText(who);
  }
  await btn(page, "收起小鹭").click();
  await btn(page, "小鹭写作助手").click();
  await expect(page.locator(".try-on")).toHaveCount(21);
  await expect(page.locator(".try-on h3").first()).toHaveText("阿照");
  await expect(trial(page)).toBeInViewport();
  const doll = page.locator(".try-on .doll-body");
  await expect(doll.first()).toHaveCSS("animation-play-state", "paused");
  await expect(doll.last()).toHaveCSS("animation-play-state", "running");
  await expect(draft).toHaveValue("搁在这里，还要再看看。");
  await ask(page, "收藏");
  await expect(page.locator(".tailor-note").last()).toContainText(
    "已收藏「阿照」",
  );
  await ask(page, "就用这个");
  await expect(page.locator(".assistant-title b")).toHaveText("阿照");
  await expect(draft).toHaveValue("搁在这里，还要再看看。");
  expect(requests).toHaveLength(2);
  await ask(page, "说说刚才那句话");
  await expect(page.locator(".ai-answer")).toHaveCount(2);
  expect(requests).toHaveLength(3);
  const chat = JSON.stringify(requests.at(-1)?.messages);
  expect(chat).toContain("纸灯亮了");
  expect(chat).not.toMatch(/搁在这里|换成|收藏|秘密口令/);
});

test("选中旧试装后继续调整，撤回同时恢复个人搭档和书中人，清理只影响相应作品", async ({
  page,
}) => {
  const title = (await rpc(page, "book.open", { id })).doc.details.title;
  const name = page.locator(".assistant-title b");
  const area = page.locator(".try-on");
  const cat = area.nth(0),
    rabbit = area.nth(1);
  await ask(page, "变成戴眼镜的黑猫，叫你阿墨");
  await expect(cat.locator("h3")).toHaveText("阿墨");
  await ask(page, "变成一只白兔，叫你小满");
  await expect(rabbit.locator("h3")).toHaveText("小满");
  await cat.getByRole("button", { name: "换上" }).click();
  await expect(name).toHaveText("阿墨");
  await ask(page, "再戴朵小花");
  await expect(trial(page).locator(".doll")).toHaveAttribute(
    "data-figure",
    "cat",
  );
  await ask(page, "让书里的沈霜来陪写");
  await expect(trial(page).locator("h3")).toHaveText("沈霜");
  await trial(page).getByRole("button", { name: "收藏搭档" }).click();
  await trial(page).getByRole("button", { name: "换上" }).click();
  await expect(name).toHaveText("沈霜");
  await rabbit.getByRole("button", { name: "换上" }).click();
  await expect(name).toHaveText("小满");
  await rabbit.getByRole("button", { name: "收藏搭档" }).click();
  await rabbit.getByRole("button", { name: "撤回" }).click();
  await expect(name).toHaveText("沈霜");
  await btn(page, "收起沈霜").click();
  await btn(page, "返回书房").click();
  await expect(btn(page, "阿墨写作助手")).toBeVisible();
  const closet = () =>
    page.evaluate(
      () =>
        localStorage.getItem(
          Object.keys(localStorage).find((k) => k.endsWith(":companions"))!,
        ) ?? "",
    );
  const manage = async (action: string) => {
    await btn(page, "管理《" + title + "》")
      .first()
      .click();
    await page
      .getByRole("menuitem", { name: action, exact: true })
      .first()
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: action, exact: true })
      .click();
  };
  await manage("移入回收站");
  await page.locator(".shelf-toggle").click();
  await btn(page, "回收站").click();
  expect(await closet()).toContain("沈霜");
  await manage("永久删除");
  await expect.poll(closet).not.toContain("沈霜");
  expect(await closet()).toContain("小满");
  expect(await closet()).toContain("阿墨");
  expect(requests).toHaveLength(0);
});

test("已授权读全文和随文思路时，设计与短句追改仍是独立请求，谈主角才恢复写作授权", async ({
  page,
}) => {
  await connect(page);
  await page.locator(".ai-access summary").click();
  await btn(page, "光标附近").click();
  await page.getByLabel("允许查本书素材").check();
  await page.getByLabel("允许查目录、读章节和搜索正文").check();
  await page.getByLabel("在以上范围内包含随文思路").check();
  await expect(page.locator(".access-preview")).toContainText("秘密口令");
  await ask(page, "给你换个形象，变成琥珀眼的小龙");
  await expect(trial(page)).toContainText("灯九");
  await ask(page, "就用这个");
  await expect(page.locator(".assistant-title b")).toHaveText("灯九");
  await field(page).fill("再戴一副眼镜");
  await expect(page.locator(".design-cue")).toContainText("只发描述和造型");
  await field(page).press("Enter");
  await expect(page.locator(".try-on")).toHaveCount(2);
  expect(requests).toHaveLength(2);
  for (const req of requests) {
    expect(req.tools).toBeUndefined();
    expect(req.messages).toHaveLength(2);
    expect(JSON.stringify(req)).not.toMatch(
      /窗外|秘密口令|青瓷|沈霜|本轮附带|没有给任何人/,
    );
  }
  await field(page).fill("主角的性格再冷一点");
  await expect(page.locator(".design-cue")).toHaveCount(0);
  await expect(page.locator(".ai-access summary")).toContainText("含思路");
  await field(page).press("Enter");
  await expect(page.locator(".ai-answer")).toHaveCount(1);
  expect(requests).toHaveLength(3);
  expect(requests[2].tools).toBeDefined();
  expect(JSON.stringify(requests[2].messages)).toContain("秘密口令");
  expect(JSON.stringify(requests[2].messages)).not.toMatch(
    /再戴一副|琥珀眼的小龙/,
  );
});

// Linux integration smoke test. Uses the installed WebKitGTK WebDriver, on a test display.
import { createServer as mockServer } from "node:http";
import { spawn } from "node:child_process";
import {
  mkdtemp,
  writeFile,
  rm,
  access,
  mkdir,
  readFile,
  readlink,
  realpath,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:net";
import { once } from "node:events";
import assert from "node:assert/strict";

const binary = resolve(process.env.YANZHOU_BINARY || "target/release/yanzhou");
await access(binary);
const base = await mkdtemp(join(tmpdir(), "yanzhou-desktop-"));
const port = await new Promise((ok, fail) => {
  const server = createServer();
  server.once("error", fail).listen(0, "127.0.0.1", () => {
    const p = server.address().port;
    server.close(() => ok(p));
  });
});
const output = process.env.YANZHOU_SHOTS;
if (output) await mkdir(output, { recursive: true });
const driver = spawn("WebKitWebDriver", ["--port=" + port], {
  stdio: "inherit",
  env: {
    ...process.env,
    TAURI_WEBVIEW_AUTOMATION: "true",
    YANZHOU_HOME: join(base, "home"),
    XDG_DATA_HOME: join(base, "data"),
    XDG_CONFIG_HOME: join(base, "config"),
    XDG_CACHE_HOME: join(base, "cache"),
  },
});
const api = async (path, params, method) => {
  const response = await fetch("http://127.0.0.1:" + port + path, {
    method: method ?? (params ? "POST" : "GET"),
    headers: { "content-type": "application/json" },
    body: params ? JSON.stringify(params) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const { value } = await response.json();
  if (!response.ok) throw Error(JSON.stringify(value));
  return value;
};
let session = "";
const script = (script, ...args) =>
  api(session + "/execute/sync", { script, args });
async function until(check, timeout = 9500) {
  const until = Date.now() + timeout;
  do {
    if (await check()) return;
    await delay(100);
  } while (Date.now() < until);
  const details = await script("return document.body.innerText.slice(-800)");
  throw Error("Timeout: " + check + "\n" + details);
}
const bySelector = (selector) =>
  until(() =>
    script("return !!document.querySelector(arguments[0])", selector),
  );
const fill = (selector, value) =>
  script(
    'const el=document.querySelector(arguments[0]);const set=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set;set.call(el,arguments[1]);el.dispatchEvent(new Event("input",{bubbles:true}));return true',
    selector,
    value,
  );
async function click(selector) {
  await bySelector(selector);
  const ref = await api(session + "/element", {
    using: "css selector",
    value: selector,
  });
  await api(session + "/element/" + Object.values(ref)[0] + "/click", {});
}
// WebKit can acknowledge a newly opened form before the containing log
// finishes scrolling. Wait for its button to be the actual pointer target.
async function settled(selector) {
  await bySelector(selector);
  await script(
    'document.querySelector(arguments[0]).scrollIntoView({block:"nearest"})',
    selector,
  );
  let previous = "";
  await until(async () => {
    const position = await script(
      'const el=document.querySelector(arguments[0]);if(!el || el.disabled)return "";const b=el.getBoundingClientRect();return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)) ? [b.x,b.y,b.width,b.height].join(",") : ""',
      selector,
    );
    const stable = !!position && previous === position;
    previous = position;
    return stable;
  });
}
async function snap(name) {
  if (output) {
    await delay(420);
    const screenshot = await api(session + "/screenshot");
    await writeFile(
      join(output, name + ".png"),
      Buffer.from(screenshot, "base64"),
    );
  }
}
// Runs inside the real WebKit window. Observe both layers on the display's
// animation clock, independently of WebDriver's click and polling latency.
function watchOpening() {
  const home = document.querySelector(".on-lake");
  const cover = home.querySelector(".lake-cover-leaf");
  const menu = home.querySelector(".lake-action-leaf");
  const initial = cover.getBoundingClientRect().x;
  const result = (window.openingResult = {
    reduce: matchMedia("(prefers-reduced-motion: reduce)").matches,
    painted: 0,
    frames: 0,
    moving: 0,
    done: false,
  });
  function sample() {
    if (!home.isConnected) {
      result.done = true;
      return;
    }
    if (!home.dataset.entry) result.painted++;
    if (home.dataset.entry === "parting") {
      result.frames++;
      if (
        home.inert &&
        document.querySelector(".cm-content") &&
        cover.getBoundingClientRect().x < initial - 4 &&
        menu.getBoundingClientRect().x > initial + 4 &&
        getComputedStyle(menu).maskImage?.includes("radial-gradient")
      )
        result.moving++;
    }
    requestAnimationFrame(sample);
  }
  requestAnimationFrame(sample);
}
async function open() {
  const settings = { "webkitgtk:browserOptions": { binary } };
  const result = await api("/session", {
    capabilities: { alwaysMatch: settings },
  });
  session = "/session/" + result.sessionId;
  await bySelector(".lake-write");
  await until(() => script('return !document.querySelector("#boot-screen")'));
  await script(`(${watchOpening.toString()})()`);
  // DOM readiness can precede the first visible frame by seconds when the
  // Wayland compositor is initializing a cold software renderer.
  await until(() => script("return window.openingResult.painted >= 3"));
  await snap("native-lake");
  await click(".lake-write");
  await bySelector(".cm-content");
  await until(() =>
    script('return document.activeElement.matches(".cm-content")'),
  );
  await until(() => script("return window.openingResult.done"));
  const opening = await script("return window.openingResult");
  console.log("Native opening", opening);
  if (opening.reduce) assert.equal(opening.frames, 0);
  else
    assert.ok(
      opening.moving >= 2,
      "Expected two moving leaves over the editor",
    );
  assert.equal(await script("return location.protocol"), "tauri:");
  assert.equal(
    await script("return typeof window.__TAURI_INTERNALS__"),
    "object",
  );
  await until(() => script('return !document.querySelector("#boot-screen")'));
}
async function close() {
  await api(session, undefined, "DELETE");
  session = "";
}
// Only on a dedicated virtual display: this interacts with its real clipboard.
async function clipboardSmoke(passage) {
  await click(".lake-write");
  await until(() =>
    script('return document.activeElement.matches(".cm-content")'),
  );
  const chord = async (...keys) => {
    const actions = [
      ...keys.map((value) => ({ type: "keyDown", value })),
      ...keys.toReversed().map((value) => ({ type: "keyUp", value })),
    ];
    await api(session + "/actions", {
      actions: [{ type: "key", id: "kbd", actions }],
    });
  };
  const ctrl = "\ue009";
  await chord(ctrl, "a");
  await chord(ctrl, "c");
  await chord(ctrl, "\ue010");
  await chord("\ue008", "\ue007");
  await chord(ctrl, "v");
  await until(() =>
    script('return document.querySelectorAll(".cm-note-line").length===2'),
  );
  await click('button[aria-label^="只看正文"]');
  await bySelector(".clean-sheet");
  const published = await script(
    'return document.querySelector(".clean-sheet .cm-content").innerText.trim()',
  );
  assert.equal(published, passage + "\n" + passage);
  console.log("Native mixed clipboard passed.");
}
const handles = () => api(session + "/window/handles");
const activate = (handle) => api(session + "/window", { handle });
async function detach(main) {
  await click('button[aria-label="悬浮到桌面"]');
  await until(async () => (await handles()).length === 2);
  return (await handles()).find((id) => id !== main);
}
async function floatingSmoke(requests) {
  const main = await api(session + "/window");
  const revision = "先写岸上的灯。这里再想想船夫为什么没来。";
  await fill(".ai-draft textarea", revision);
  const bird = await detach(main);
  await api(session + "/window/minimize", {});
  await until(() => script("return document.hidden"));
  await activate(bird);
  await bySelector(".bird");
  await until(() => script("return innerWidth===76 && innerHeight===76"));
  const position = await script("return [screenX,screenY]");
  await snap("native-bird");
  // The secondary window may only relay questions. Even an explicit
  // attempt to use the main window's book command must fail.
  await script(`window.__TAURI_INTERNALS__.invoke("dispatch",{method:"book.list",params:{}})
    .then(()=>window.permissionResult="unexpected",e=>window.permissionResult=JSON.stringify(e))`);
  await until(() => script("return !!window.permissionResult"));
  assert.match(await script("return window.permissionResult"), /请回到稿纸/);
  await click(".bird");
  await bySelector(".float-chat .answer");
  await until(() => script("return innerWidth===364 && innerHeight>=400"));
  assert.ok(
    !(await script("return document.body.innerText")).includes(revision),
  );
  await fill(".float-chat textarea", "接着写，船夫为什么没有来？");
  await click(".float-chat .send");
  await until(() =>
    script(
      'return document.querySelectorAll(".float-chat .answer").length===2',
    ),
  );
  assert.equal(requests.length, 3);
  const body = requests[2].payload;
  assert.match(body.messages.at(-1).content, /船夫为什么没有来/);
  assert.match(JSON.stringify(body.messages), /再揭示等船的人/);
  assert.ok(!JSON.stringify(body.messages).includes(revision));
  assert.equal(
    await script("return document.querySelector('textarea').value"),
    "",
  );
  await snap("native-float");
  await click(".float-log .return");
  await bySelector(".bird");
  await until(() => script("return innerWidth===76 && innerHeight===76"));
  const folded = await script("return [screenX,screenY]");
  assert.ok(
    folded.every((v, i) => Math.abs(v - position[i]) <= 3),
    JSON.stringify({ position, folded }),
  );
  await activate(main);
  await until(() => script("return !document.hidden"));
  await bySelector(".assistant-window:not([hidden])");
  await until(() =>
    script('return document.querySelectorAll(".ai-answer").length===2'),
  );
  assert.equal(
    await script("return document.querySelector('.ai-draft textarea').value"),
    revision,
  );
  await fill(
    ".ask textarea",
    "把你变成一只戴圆框眼镜的黑猫，叫你阿墨。思考时摇尾巴。",
  );
  await click(".ask-send");
  await bySelector('.try-on [data-figure="cat"]');
  await click(".try-on .put-on");
  await bySelector('button[aria-label="收起阿墨"]');
  // The edit action must refer to this specific preview, even when a
  // newer version exists. Keep the rabbit in preview without wearing it.
  await fill(".ask textarea", "变成小兔子，叫你小满");
  await click(".ask-send");
  await bySelector('.conversation-turn:last-child [data-figure="rabbit"]');
  await activate(bird);
  await bySelector('.bird [data-figure="cat"]');
  await click(".bird");
  await bySelector('.float-log .try-on [data-figure="rabbit"]');
  await click(".float-log .try-on .fitting-actions button");
  await bySelector(".editing-profile");
  assert.match(
    await script(
      'return document.querySelector(".editing-profile").textContent',
    ),
    /阿墨/,
  );
  await fill(".float-chat textarea", "只改动作，思考时歪头，回答时挥手。");
  await click(".float-chat .send");
  const latest = ".float-log > section:last-of-type .try-on";
  // Wait for the new cat. Until the IPC response arrives the last
  // unconfirmed preview is still the rabbit and also has a wear button.
  await bySelector(latest + ' [data-figure="cat"]');
  await bySelector(latest + " .put-on");
  await click(latest + ' button[aria-label="试试思考"]');
  await bySelector(latest + ' [data-motion="tilt"]');
  await snap("native-portrait");
  await click(latest + " .put-on");
  await bySelector(latest + " .wearing");
  assert.equal(requests.length, 6);
  assert.ok(!JSON.stringify(requests.slice(-3)).includes(revision));
  assert.ok(!requests[5].payload.tools);
  assert.match(requests[5].payload.messages[0].content, /阿墨/);
  assert.doesNotMatch(requests[5].payload.messages[0].content, /小满/);
  await click('button[aria-label="回到砚舟"]');
  await activate(main);
  await bySelector(".assistant-window:not([hidden])");
  await bySelector(".conversation-turn:last-child .wearing");
  assert.equal(
    await script("return document.querySelector('.ai-draft textarea').value"),
    revision,
  );
  // The portrait request has a dedicated, main-window-only transport.
  const last = ".conversation-turn:last-child .try-on";
  await click(last + ' [aria-label="用 AI 绘图"]');
  await fill(".picture-brief textarea", "背着纸灯的黑猫");
  assert.equal(requests.length, 6);
  await settled(".picture-brief button[type=submit]");
  await click(".picture-brief button[type=submit]");
  await bySelector(last + " .doll image");
  assert.equal(requests.length, 7);
  assert.equal(requests[6].url, "/v1/images/generations");
  assert.equal(requests[6].key, "Bearer temporary-test-token");
  assert.deepEqual(requests[6].payload, {
    prompt: "背着纸灯的黑猫",
    model: "paint-native",
    size: "1024x1024",
    n: 1,
  });
  await click(last + " .put-on");
  await bySelector(".pet-profile .doll image");
  await activate(bird);
  await bySelector(".bird .doll image");
  await activate(main);
  console.log(
    "Native image generation, local thumbnail and desktop sync passed.",
  );
  await fill(".ask textarea", "换回小鹭");
  await click(".ask-send");
  await bySelector('.pet-profile [data-figure="egret"]');
  // A live reply in the main editor can be steered from the compact
  // companion. The old stream must be dropped and the same job retained.
  await fill(".ask textarea", "起草大纲，先等一等渡船");
  await click(".ask-send");
  await bySelector(".conversation-turn:last-child .work-preview");
  assert.equal(requests.length, 8);
  assert.equal(requests[7].payload.stream, true);
  assert.match(requests[7].payload.messages[0].content, /负责「大纲」/);
  // Sending a follow-up in the detached window must not move the
  // bookmark in the writer or consume its unsent question.
  const pendingQuestion = "我在原稿里还有一句话想问";
  await fill(".ask textarea", pendingQuestion);
  await script('document.querySelector(".conversation").scrollTop=0');
  await bySelector('.ask [aria-label="回到最新消息"]');
  await click('button[aria-label="收起小鹭"]');
  await activate(bird);
  await click(".bird");
  const work = ".float-log > section:last-of-type";
  await bySelector(work + " .work-preview");
  await until(() => script("return innerWidth===364 && innerHeight>=400"));
  await snap("native-live");
  // The detached window used to discard everything before the fifth
  // latest turn. Fold while reading the first entry during a live job.
  const questions = () =>
    script(
      'return Array.from(document.querySelectorAll(".float-log .question"), el => el.textContent)',
    );
  const history = await questions();
  assert.ok(history.length > 5);
  assert.equal(history[0], "起草一份大纲");
  await script('document.querySelector(".float-log").scrollTop=0');
  await bySelector('[aria-label="回到最新消息"]');
  await click('button[aria-label="收起对话"]');
  await bySelector(".bird");
  await until(() => script("return innerWidth===76 && innerHeight===76"));
  await click(".bird");
  await until(() => script("return innerWidth===364 && innerHeight>=400"));
  await bySelector(work + " .work-preview");
  assert.deepEqual(await questions(), history);
  assert.equal(
    await script('return document.querySelector(".float-log").scrollTop'),
    0,
  );
  assert.ok(
    !(await script("return document.body.innerText")).includes(revision),
  );
  await click('[aria-label="回到最新消息"]');
  await until(() =>
    script(
      'const l=document.querySelector(".float-log");return l.scrollHeight-l.clientHeight-l.scrollTop<6',
    ),
  );
  console.log(
    "Native desktop fold restored all",
    history.length,
    "turns and the reading position.",
  );
  // The first row can stay at zero even if the bookmark was measured in
  // the folded icon. Check an offset *inside* a later row as well.
  const middle = ".float-log > section:nth-of-type(3)";
  const relative = `const row = document.querySelector(arguments[0]);
    const log = row.parentElement;
    const top = row.getBoundingClientRect().top - log.getBoundingClientRect().top;`;
  await script(relative + "log.scrollTop += top + 12", middle);
  await bySelector('[aria-label="回到最新消息"]');
  const offset = () => script(relative + "return top", middle);
  const beforeFold = await offset();
  assert.ok(Math.abs(beforeFold + 12) < 2);
  await click('button[aria-label="收起对话"]');
  await until(() => script("return innerWidth===76 && innerHeight===76"));
  await click(".bird");
  await bySelector(middle);
  await until(() => script("return innerWidth===364 && innerHeight>=400"));
  assert.ok(Math.abs((await offset()) - beforeFold) < 2);
  await click('[aria-label="回到最新消息"]');
  await until(() =>
    script(
      'const log = document.querySelector(".float-log");return log.scrollHeight-log.clientHeight-log.scrollTop<6',
    ),
  );
  console.log("Native mid-conversation bookmark survived folding and reflow.");
  await click(work + ' [aria-label="引导大纲"]');
  await fill(".float-chat textarea", "补充，改成没有人上船");
  await snap("native-steer");
  await click(".float-chat .send");
  await bySelector(work + " .answer");
  await until(() =>
    script('return !document.querySelector(".float-chat textarea").value'),
  );
  assert.equal(requests.length, 9);
  assert.match(requests[8].payload.messages.at(-1).content, /没有人上船/);
  assert.match(JSON.stringify(requests[8].payload.messages), /先等一等渡船/);
  assert.doesNotMatch(
    JSON.stringify(requests[8].payload.messages),
    /船上坐满了人/,
  );
  assert.ok(!JSON.stringify(requests[8]).includes(revision));
  await click('button[aria-label="回到砚舟"]');
  await activate(main);
  await bySelector(".conversation-turn:last-child .ai-answer");
  await bySelector(".assistant-window:not([hidden])");
  assert.equal(
    await script('return document.querySelector(".ask textarea").value'),
    pendingQuestion,
  );
  assert.equal(
    await script('return document.querySelector(".conversation").scrollTop'),
    0,
    "Conversation in the writer moved while the companion was in use",
  );
  await click('.ask [aria-label="跳到新回复"]');
  await until(() =>
    script(
      'const el=document.querySelector(".conversation");return el.scrollHeight-el.clientHeight-el.scrollTop<6',
    ),
  );
  await fill(".ask textarea", "");
  assert.match(
    await script(
      'return document.querySelector(".conversation-turn:last-child .ai-answer").innerText',
    ),
    /空船靠岸/,
  );
  assert.equal(
    await script("return document.querySelector('.ai-draft textarea').value"),
    revision,
  );
  console.log(
    "Native live streaming and steering from a floating companion passed.",
  );
  const manuscript = await text();
  await activate(bird);
  // Wait for the window manager to finish folding before reopening it.
  await until(() => script("return innerWidth===76 && innerHeight===76"));
  await click(".bird");
  await until(() => script("return innerWidth===364 && innerHeight>=400"));
  await fill(".float-chat textarea", "记住，让船夫在山口露面");
  await click(".float-chat .send");
  await bySelector(work + " .return");
  assert.equal(requests.length, 9);
  await click(work + " .return");
  await activate(main);
  await bySelector(".follow-item");
  assert.match(
    await script('return document.querySelector(".follow-item").innerText'),
    /山口/,
  );
  await click(".review-head");
  await click(".review-settings .check-now");
  await bySelector(".review-advice .source-quote");
  assert.equal(requests.length, 10);
  const check = requests[9].payload;
  assert.equal(check.messages.length, 2);
  assert.ok(!check.tools);
  assert.ok(check.messages.at(-1).content.includes("风停在篷上"));
  assert.ok(!JSON.stringify(check).includes("收起橹"));
  assert.ok(!JSON.stringify(check).includes(revision));
  assert.equal(await text(), manuscript);
  await snap("native-review");
  await click(".follow-title button");
  await bySelector(".conversation:not([hidden])");
  console.log(
    "Native creative follow-ups, explicit review, note exclusion and unchanged manuscript passed.",
  );
  // Adjusting the sharing scope invalidates pending actions. It does
  // not start another chat or authorize sending a pending draft.
  const pendingText = "这句话先不要发";
  const pendingDesktop =
    "此前的答复\n> 已整理一份待确认的大纲。\n\n" + pendingText;
  await activate(bird);
  await until(() => script("return innerWidth===76 && innerHeight===76"));
  await click(".bird");
  await bySelector(".float-chat textarea");
  await fill(".float-chat textarea", pendingText);
  await script('document.querySelector(".float-log").scrollTop=0');
  await bySelector('[aria-label="回到最新消息"]');
  const first = ".float-log > section:first-of-type";
  await settled(first + " .work-name");
  await click(first + " .work-name");
  const cite = first + " .work-sources button:last-child";
  await settled(cite);
  await click(cite);
  await until(() =>
    script(
      'return document.activeElement === document.querySelector(".float-chat textarea")',
    ),
  );
  assert.equal(
    await script('return document.querySelector(".float-chat textarea").value'),
    pendingDesktop,
  );
  assert.equal(requests.length, 10);
  await click('button[aria-label="回到砚舟"]');
  await activate(main);
  await click(".ai-access summary");
  await click('.ai-access input[type="checkbox"]');
  await activate(bird);
  await until(() => script("return innerWidth===76 && innerHeight===76"));
  await click(".bird");
  await until(() =>
    script(
      'return document.querySelector(".float-options .scope")?.textContent.includes("可查素材")',
    ),
  );
  assert.equal(
    await script('return document.querySelector(".float-chat textarea").value'),
    pendingDesktop,
  );
  assert.match(
    await script(
      'return document.querySelector(".float-chat .route-pick").textContent',
    ),
    /只聊聊/,
  );
  assert.equal(
    await script('return document.querySelector(".float-log").scrollTop'),
    0,
  );
  assert.equal(requests.length, 10);
  await click('button[aria-label="回到砚舟"]');
  await activate(main);
  await click('.ai-access input[type="checkbox"]');
  await click(".ai-access summary");
  console.log(
    "Native quote, talk mode, pending draft and independent bookmarks survived permission change.",
  );
  await click('button[aria-label="收回桌面小鹭"]');
  console.log(
    "Native assistant avatar, gesture, two-way sync and reset passed.",
  );
  await until(async () => (await handles()).length === 1);
  console.log(
    "Native minimization, floating chat, permissions, return and unpublished edits passed.",
  );
}

async function cleanupSmoke() {
  if (await script("return !!document.querySelector('.lake-write')"))
    await click(".lake-write");
  if (await script("return !!document.querySelector('.clean-sheet')"))
    await script(
      "window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))",
    );
  const main = await api(session + "/window");
  await click(".perch");
  const bird = await detach(main);
  await activate(bird);
  await click(".bird");
  await bySelector(".float-chat textarea");
  await fill(
    ".float-chat textarea",
    "写的时候只留字数和计时，休息时只看人物和时间",
  );
  await click(".float-chat .send");
  await bySelector(".float-log .answer");
  await until(() =>
    script('return !document.querySelector(".float-chat textarea").value'),
  );
  await fill(".float-chat textarea", "旧会话的问题还没发送");
  await click('button[aria-label="回到砚舟"]');
  await activate(main);
  await click('button[aria-label="新对话"]');
  await click('button[aria-label="收起小鹭"]');
  await activate(bird);
  await until(() => script("return innerWidth===76 && innerHeight===76"));
  await click(".bird");
  await bySelector(".float-log .hello");
  assert.equal(
    await script('return document.querySelector(".float-chat textarea").value'),
    "",
  );
  assert.equal(
    await script(
      'return document.querySelectorAll(".float-log .question").length',
    ),
    0,
  );
  console.log(
    "Native new conversation cleared the other window's messages and draft.",
  );
  try {
    await click('button[aria-label="结束桌面悬浮"]');
  } catch (error) {
    // WebKit can remove the target window before acknowledging this click.
    // Only accept that race if the original editor is the sole survivor.
    if (!(
      error instanceof Error &&
      error.message.includes('"error":"no such window"')
    ))
      throw error;
    assert.deepEqual(await handles(), [main]);
  }
  await activate(main);
  await until(async () => (await handles()).length === 1);
  assert.deepEqual(await handles(), [main]);
  await until(() =>
    script('return document.querySelector(".cm-content")?.isContentEditable'),
  );
  await click(".perch");
  await detach(main);
  const children = (
    await readFile(`/proc/${driver.pid}/task/${driver.pid}/children`, "utf8")
  )
    .trim()
    .split(/\s+/);
  const target = await realpath(binary);
  const app = (
    await Promise.all(
      children.map(async (pid) =>
        (await readlink("/proc/" + pid + "/exe").catch(() => "")) === target
          ? pid
          : null,
      ),
    )
  ).find(Boolean);
  assert.ok(app, "expected the isolated Yanzhou child");
  // Issue the same destruction command used after the save-on-close guard.
  await script(
    'setTimeout(()=>window.__TAURI_INTERNALS__.invoke("plugin:window|destroy",{label:"main"}),50)',
  );
  await until(() =>
    access("/proc/" + app).then(
      () => false,
      () => true,
    ),
  );
  console.log("Closing the bird alone and exiting with it attached passed.");
}
// Script only the model. The native window must run every tool through
// Tauri, including compiling and testing the proposed rule on this host.
function pluginAnswer(payload) {
  const tools = payload.messages.filter((m) => m.role === "tool");
  const result = JSON.parse(tools.at(-1)?.content ?? "{}");
  const invoke = (name, args) => ({
    role: "assistant",
    content: null,
    tool_calls: [
      {
        type: "function",
        id: "native" + tools.length,
        function: { name, arguments: JSON.stringify(args) },
      },
    ],
  });
  if (!tools.length)
    return invoke("test_plugin", {
      id: "lamp",
      title: "灯火",
      description: "统计灯字出现次数",
      source: "text.matches('灯').count() as i64",
      tests: [
        { input: { text: "一盏灯，两盏灯" }, expect: 2 },
        { input: {}, expect: 0 },
      ],
    });
  if (result.tested) return invoke("load_plugin", { ticket: result.ticket });
  if (result.loaded) return invoke(result.name, { text: "岸边的灯亮了。" });
  return {
    role: "assistant",
    content: result.error ?? "灯火试算 " + result.value,
  };
}
async function pluginSmoke(requests, original) {
  const start = requests.length;
  await click(".perch");
  await bySelector(".ask textarea");
  await fill(".ask textarea", "帮我写个插件，统计灯字，取名灯火");
  await settled(".ask-send");
  await click(".ask-send");
  await until(
    () =>
      script(
        'return document.querySelector(".plugin-receipt") && document.querySelector(".assistant-window").textContent.includes("灯火试算 1")',
      ),
    30000,
  );
  const calls = requests.slice(start);
  assert.equal(calls.length, 4);
  const allowed = (n) => calls[n].payload.tools.map((t) => t.function.name);
  assert.ok(allowed(0).includes("test_plugin"));
  assert.ok(!allowed(0).includes("load_plugin"));
  assert.ok(allowed(1).includes("load_plugin"));
  assert.ok(allowed(2).includes("keel_lamp"));
  assert.equal(await text(), original);
  await settled(".plugin-receipt");
  await click(".plugin-receipt");
  await settled(".plugin-actions button");
  await click(".plugin-actions button");
  await bySelector(".plugin-result");
  const result = await script(
    'return document.querySelector(".plugin-result").textContent',
  );
  assert.match(result, /结果 \d+/);
  assert.equal(requests.length, start + 4);
  assert.equal(await text(), original);
  await snap("native-plugin");
  await click('.assistant-window button[aria-label="收起小鹭"]');
  console.log(
    "Native plugin lifecycle, local preview and unchanged manuscript passed.",
    result,
  );
}

async function modelSmoke() {
  const requests = [];
  const png = await script(
    'const canvas=document.createElement("canvas"); canvas.width=canvas.height=40; const ctx=canvas.getContext("2d");ctx.fillStyle="teal";ctx.fillRect(1,1,38,38);return canvas.toDataURL().split(",")[1]',
  );
  const model = mockServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req.setEncoding("utf8")) raw += chunk;
    const payload = JSON.parse(raw);
    requests.push({ payload, url: req.url, key: req.headers.authorization });
    if (
      payload.messages
        ?.filter((m) => m.role === "user")
        .at(-1)
        ?.content?.includes("取名灯火")
    ) {
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ choices: [{ message: pluginAnswer(payload) }] }));
      return;
    }
    if (payload.messages?.[0]?.content?.includes("停笔检查子对话")) {
      const findings = [
        {
          type: "logic",
          title: "船还在借风吗？",
          quote: "风停在篷上",
          advice: "若是逆流的船，可以点出是谁在撑篙。",
        },
      ];
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          choices: [
            {
              message: {
                role: "assistant",
                content: JSON.stringify({ findings }),
              },
            },
          ],
        }),
      );
      return;
    }
    if (payload.messages?.at(-1)?.content?.includes("先等一等渡船")) {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(
        'data: {"choices":[{"delta":{"role":"assistant","content":"船上坐满了人"}}]}\n\n',
      );
      return;
    }
    if (payload.messages?.at(-1)?.content?.includes("没有人上船")) {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(
        'data: {"choices":[{"delta":{"role":"assistant","content":"空船"}}]}\n\n',
      );
      res.end(
        'data: {"choices":[{"delta":{"content":"靠岸。"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      );
      return;
    }
    if (req.url === "/v1/images/generations") {
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ data: [{ b64_json: png }] }));
      return;
    }
    const proposal = {
      type: "function",
      id: "propose01",
      function: {
        name: "propose_card",
        arguments: JSON.stringify({
          category: "outline",
          title: "临水",
          content: "先写岸上的灯，再揭示等船的人。",
        }),
      },
    };
    const message =
      requests.length === 1
        ? { role: "assistant", tool_calls: [proposal], content: null }
        : {
            role: "assistant",
            content:
              requests.length === 2
                ? "已整理一份待确认的大纲。"
                : "船夫其实已经到了。他摘下了船头的灯，怕岸上等他的人认出这条船。",
          };
    if (payload.messages[0].content?.includes("搭档造型师")) {
      message.content = JSON.stringify(
        payload.messages.at(-1).content.includes("只改动作")
          ? { thinking: "tilt", speaking: "wave" }
          : payload.messages.at(-1).content.includes("小兔子")
            ? { name: "小满", form: "rabbit" }
            : {
                name: "阿墨",
                form: "cat",
                glasses: true,
                wear: "stars",
                voice: "沉稳，喜欢用反问点出细节。",
                sample: "船上没灯，来的人靠什么认路？",
                thinking: "tail",
              },
      );
    }
    res
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ choices: [{ message }] }));
  });
  model.listen(0, "127.0.0.1");
  await once(model, "listening");
  try {
    await click('button[aria-label="收起面板"]');
    await click(".perch");
    await click(".connection-prompt .btn");
    await bySelector(".assistant-settings input[type=url]");
    await fill(
      ".assistant-settings input[type=url]",
      "http://127.0.0.1:" + model.address().port + "/v1",
    );
    await fill(".assistant-settings input:not([type])", "native-test");
    await fill(
      ".assistant-settings input[type=password]",
      "temporary-test-token",
    );
    if (process.env.YANZHOU_TEST_FLOAT === "1") {
      await click(".worker-settings summary");
      await click('.worker-settings [aria-label="边生成边显示"]');
      await click(".worker-settings summary");
      await click(".paint-settings summary");
      await fill(".paint-settings input", "paint-native");
    }
    await click(".connection-actions .primary");
    await bySelector(".ask textarea");
    await fill(".ask textarea", "起草一份大纲");
    await click(".ask-send");
    await bySelector(".ai-answer");
    assert.equal(requests.length, 2);
    assert.equal(requests[0].url, "/v1/chat/completions");
    assert.equal(requests[0].key, "Bearer temporary-test-token");
    assert.equal(requests[0].payload.model, "native-test");
    assert.ok(!JSON.stringify(requests).includes("风停在篷上"));
    assert.ok(!JSON.stringify(requests).includes("沈砚"));
    assert.ok(
      !(await script("return JSON.stringify(localStorage)")).includes(
        "temporary-test-token",
      ),
    );
    await snap("native-assistant");
    if (process.env.YANZHOU_TEST_FLOAT === "1") await floatingSmoke(requests);
    await click(".ai-draft .primary");
    await bySelector(".draft-result");
    const original = await text();
    if (process.env.YANZHOU_TEST_FLOAT !== "1") {
      // A proposal already has its own adoption controls. Only a separate
      // reply offers "使用这段文字". floatingSmoke already asked for one.
      assert.equal(
        await script(
          'return document.querySelectorAll(".answer-actions").length',
        ),
        0,
      );
      await fill(".ask textarea", "只聊聊，船夫为什么摘下船头的灯？");
      await settled(".ask-send");
      await click(".ask-send");
      await bySelector(".answer-actions summary");
      assert.match(
        await script(
          'return document.querySelector(".answer-actions").closest(".ai-answer").innerText',
        ),
        /船夫其实已经到了/,
      );
      assert.equal(await text(), original);
    }
    await click(".answer-actions summary");
    await click(".answer-actions .chips button:first-child");
    await bySelector(".ai-answer .ai-draft textarea");
    await fill(
      ".ai-answer .ai-draft textarea",
      "先让岸上熄灯。\n再写船上亮灯。",
    );
    await click(".ai-answer .draft-controls .link");
    await click(".ai-answer .draft-controls .primary");
    await until(() =>
      script(
        'return document.activeElement.matches(".cm-content") && document.querySelectorAll(".cm-note-line").length === 3',
      ),
    );
    assert.ok((await text()).includes("再写船上亮灯"));
    await script(
      'document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"z",ctrlKey:true,bubbles:true,cancelable:true}))',
    );
    await until(async () => (await text()) === original);
    console.log("Native multiline assistant thought and single undo passed.");
    if (process.env.YANZHOU_TEST_FLOAT !== "1")
      await pluginSmoke(requests, original);
    await click('button[aria-label="作品素材"]');
    await bySelector(".note-item");
    assert.ok(
      (
        await script("return document.querySelector('.note-item').innerText")
      ).includes("临水"),
    );
    await click('button[aria-label="收起面板"]');
    await click(".today-written");
    await bySelector(".growth-grid");
    await snap("native-growth");
    await click('.growth-dialog button[aria-label="关闭"]');
    await click(".to-library");
    await bySelector(".lake-compass");
    await until(() =>
      script(
        'return document.querySelector(".lake-compass").textContent.includes("临水")',
      ),
    );
    await snap("native-desk");
    if (process.env.YANZHOU_TEST_IDLE === "1") await idleSmoke(requests);
  } finally {
    model.closeAllConnections();
    model.close();
  }
}

// Verify the real WebKitGTK clock on an isolated desktop, without
// substituting the browser timer used by the production editor.
async function idleSmoke(requests) {
  const initial = requests.length;
  await click(".lake-write");
  await until(() =>
    script("return document.activeElement.matches('.cm-content')"),
  );
  const original = await text();
  await click(".perch");
  await click(".follow-toggle");
  await click(".review-head");
  await click(".review-settings label:last-of-type input");
  await bySelector(".review-timing select");
  await script(
    'const el=document.querySelector(".review-timing select");el.value="30";el.dispatchEvent(new Event("change",{bubbles:true}))',
  );
  await click('button[aria-label="收起小鹭"]');
  await until(() =>
    script("return document.activeElement.matches('.cm-content')"),
  );
  const phrase = "雾里传来了桨声。";
  const started = Date.now();
  await script(
    'const el=document.querySelector(".cm-content");el.focus();getSelection().collapse(el.querySelector(".cm-line").firstChild,0);return document.execCommand("insertText",false,arguments[0])',
    phrase,
  );
  await until(async () => (await text()) === phrase + original);
  await bySelector('html[data-quiet="writing"]');
  await until(() =>
    script(
      'return document.querySelector(".save-indicator")?.innerText.includes("已保存")',
    ),
  );
  await until(
    () => script("return !!document.querySelector('.pause-line[data-show]')"),
    18000,
  );
  const pause = () =>
    script(
      "return document.querySelector('.pause-line .pause-times')?.textContent",
    );
  const paused = await pause();
  assert.ok(paused?.includes("已歇"), "停笔小结缺少休息计时");
  assert.ok(
    await script(
      "return document.querySelector('.pause-volume')?.textContent.includes(arguments[0])",
      "正文 " + Array.from(phrase).length + " 字",
    ),
  );
  await until(async () => {
    const next = await pause();
    return next && next !== paused;
  }, 4000);
  assert.equal(requests.length, initial);
  assert.ok(
    await script("return document.activeElement.matches('.cm-content')"),
  );
  await snap("native-rest");
  console.log("Native writing focus, time summary and live rest timer passed.");
  await until(() => requests.length > initial, 46000);
  const elapsed = Date.now() - started;
  assert.ok(elapsed >= 29500, "停笔前发送了请求");
  await bySelector(".pet-notice");
  await until(() =>
    script(
      'return document.querySelector(".pet-notice")?.textContent.includes("条停笔建议")',
    ),
  );
  assert.equal(requests.length, initial + 1);
  const payload = requests[initial].payload;
  assert.equal(payload.messages.length, 2);
  assert.ok(!payload.tools);
  assert.ok(payload.messages.at(-1).content.includes(phrase));
  assert.ok(!JSON.stringify(payload).includes("沈砚"));
  if (process.env.YANZHOU_TEST_FLOAT === "1")
    assert.ok(payload.messages.at(-1).content.includes("山口"));
  assert.equal(await text(), phrase + original);
  assert.ok(
    await script("return document.activeElement.matches('.cm-content')"),
  );
  await snap("native-automatic");
  await script(
    'document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"z",ctrlKey:true,bubbles:true,cancelable:true}))',
  );
  await until(async () => (await text()) === original);
  await click(".to-library");
  await bySelector(".lake-compass");
  console.log(
    "Native automatic pause review after " +
      elapsed +
      " ms, saved content, privacy and focus passed.",
  );
}
async function moduleSmoke(source) {
  const dir = join(base, "home", "extensions");
  const file = join(dir, "clue.json");
  await mkdir(dir, { recursive: true });
  await writeFile(file, await readFile("examples/extensions/foreshadow.json"));
  await click('button[aria-label="更多写作选项"]');
  await bySelector('[role="menuitem"]');
  await script(`Array.from(document.querySelectorAll('[role="menuitem"]'))
    .find(x=>x.textContent.trim()==="设置").click()`);
  await settled('button[data-section="system"]');
  await click('button[data-section="system"]');
  const reload = ".extension-refresh button";
  const hasExtension = () =>
    script(
      'return document.querySelector(".module-list").textContent.includes("伏笔与回收")',
    );
  await settled(reload);
  assert.equal(await hasExtension(), false);
  await click(reload);
  await until(hasExtension);
  await script(
    `document.querySelector('[data-variant="scan"]').closest('details').querySelector('summary').click()`,
  );
  for (const variant of ["scan", ""]) {
    const selector = `button[data-variant="${variant}"]`;
    await settled(selector);
    await click(selector);
    await bySelector(selector + '[aria-pressed="true"]');
    assert.deepEqual(
      JSON.parse(await readFile(join(base, "home", "modules.json"), "utf8")),
      variant ? { search: variant } : {},
    );
  }
  await writeFile(file, "{}");
  await settled(reload);
  await click(reload);
  await bySelector('.extension-refresh [role="alert"]');
  assert.equal(await hasExtension(), true);
  await rm(file);
  await settled(reload);
  await click(reload);
  await until(async () => !(await hasExtension()));
  await bySelector('.extension-refresh [role="status"]');
  await snap("native-modules");
  await click('.settings-dialog button[aria-label="关闭"]');
  await until(() =>
    script('return document.activeElement.matches(".cm-content")'),
  );
  assert.equal(await text(), source);
  console.log(
    "Native module activation, rollback, removal and active editor passed.",
  );
}

async function text() {
  return script(
    'return document.querySelector(".cm-content").innerText.trim()',
  );
}
try {
  await until(() =>
    api("/status")
      .then((x) => x.ready)
      .catch(() => false),
  );
  await open();
  await snap("native-home");
  assert.ok(
    await script("return document.activeElement.matches('.cm-content')"),
  );
  assert.ok(await script("return !!document.querySelector('.fresh')"));
  assert.equal(
    await script(
      "return getComputedStyle(document.querySelector('.cm-scroller')).display",
    ),
    "flex",
    "The native style policy must allow the CodeMirror base sheet",
  );
  assert.equal(
    await script("return document.querySelector('.chapter-path').offsetWidth"),
    0,
  );
  const passage = "风停在篷上，船去往山中。🚣";
  await script(
    'const el=document.querySelector(".cm-content");el.focus();return document.execCommand("insertText",false,arguments[0])',
    passage,
  );
  await until(async () => (await text()) === passage);
  await until(() =>
    script(
      'return document.querySelector(".save-indicator")?.innerText.includes("已保存")',
    ),
  );
  const key = async (k, ctrl = false, alt = false) =>
    script(
      'return document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:arguments[0],ctrlKey:arguments[1],altKey:arguments[2],bubbles:true,cancelable:true}))',
      k,
      ctrl,
      alt,
    );
  await key("Enter");
  await bySelector(".cm-note-line");
  assert.ok(
    await script("return document.activeElement.matches('.cm-content')"),
  );
  const note = "@沈砚：收起橹，等水退。";
  await script(
    'return document.execCommand("insertText",false,arguments[0])',
    note,
  );
  await until(async () => (await text()).includes(note));
  await key("s", true);
  await until(() =>
    script(
      'return document.querySelector(".save-indicator").innerText.includes("已保存")',
    ),
  );
  const source = await text();
  assert.ok(!source.includes("//"));
  await snap("native-writer");
  await moduleSmoke(source);
  const alt = (k) => key(k, false, true);
  await alt("m");
  await until(() =>
    script('return document.activeElement.matches(".material-search input")'),
  );
  await alt("1");
  await script('return document.execCommand("insertText",false,"沈砚")');
  await until(() =>
    script(
      'return document.querySelector(".material-search input")?.value === "沈砚"',
    ),
  );
  await key("ArrowDown");
  await bySelector("[data-picked]");
  assert.ok(
    await script(
      'return document.querySelector("[data-picked]").innerText.includes("收起橹")',
    ),
  );
  await key("Enter");
  await until(() =>
    script(
      'return !document.querySelector(".note-panel") && document.activeElement.matches(".cm-content")',
    ),
  );
  await alt("ArrowLeft");
  await until(() =>
    script('return document.activeElement.matches(".cm-content")'),
  );
  assert.equal(await text(), source);
  console.log("Native keyboard lookup kept the manuscript intact.");
  await click('button[aria-label^="只看正文"]');
  await bySelector(".clean-sheet");
  assert.equal(
    await script(
      'return document.querySelector(".clean-sheet .cm-content").innerText.trim()',
    ),
    passage,
  );
  await key("Escape");
  await click(".publish-trigger");
  await bySelector(".proof-paper[aria-busy=false]");
  assert.equal(
    await script(
      'return document.querySelector(".proof-paper p").textContent.trim()',
    ),
    passage,
  );
  await click(".platform-tabs button:nth-child(2)");
  await until(() =>
    script(
      'return document.querySelector(".platform-tabs button[aria-pressed=true]")?.textContent === "番茄小说"',
    ),
  );
  if (process.env.YANZHOU_TEST_CLIPBOARD === "1") {
    await click(".copy-pair .primary");
    await until(() =>
      script(
        'return document.querySelector("dialog")?.innerText.includes("纯正文已复制")',
      ),
    );
  }
  await script(
    'const s=document.querySelector(".receipt-form select");s.value="submitted";s.dispatchEvent(new Event("change",{bubbles:true}))',
  );
  await click(".receipt-form .btn");
  await until(() =>
    script(
      'return document.querySelector(".receipt-line span")?.textContent==="已提交"',
    ),
  );
  await click(".platform-tabs button:first-child");
  await until(() =>
    script(
      'return document.querySelector(".receipt-line span")?.textContent==="待发布"',
    ),
  );
  await click(".platform-tabs button:nth-child(2)");
  await until(() =>
    script(
      'return document.querySelector(".receipt-line span")?.textContent==="已提交"',
    ),
  );
  if (output) {
    await script(
      "window.didPaint = false; requestAnimationFrame(()=> requestAnimationFrame(()=> window.didPaint=true))",
    );
    await until(() => script("return window.didPaint"));
  }
  await snap("native-fanqie");
  await click('.publish-dialog button[aria-label="关闭"]');
  await bySelector(".writer-switch");
  await click(".writer-switch");
  await bySelector("html[data-interface=studio] .writer");
  assert.equal(await text(), source);
  await click('button[aria-label="切换界面"]');
  await bySelector(".writer-top");
  await click(".to-library");
  await bySelector(".lake-compass");
  await close();
  await open();
  assert.equal(await text(), source);
  await click(".publish-trigger");
  await until(() =>
    script(
      'return document.querySelector(".platform-tabs button[aria-pressed=true]")?.textContent === "番茄小说"',
    ),
  );
  await until(() =>
    script(
      'return document.querySelector(".receipt-line span")?.textContent==="已提交"',
    ),
  );
  await click('.publish-dialog button[aria-label="关闭"]');
  await until(() =>
    script('return document.activeElement.matches(".cm-content")'),
  );
  assert.ok(
    await script("return document.activeElement.matches('.cm-content')"),
  );
  await click('button[aria-label="创作轨迹"]');
  await bySelector(".event-edit");
  assert.ok(
    (
      await script(
        'return Array.from(document.querySelectorAll(".event-edit")).map(e=>e.innerText).join(" ")',
      )
    ).includes("风停在篷上"),
  );
  await snap("native-restart");
  await modelSmoke();
  if (process.env.YANZHOU_TEST_CLIPBOARD === "1") await clipboardSmoke(passage);
  if (process.env.YANZHOU_TEST_FLOAT === "1") await cleanupSmoke();
  console.log(
    "Native IPC, lake start, channel-specific publishing records, blank first page, inline comments, clean preview, UI swap, save, resume, model calls, proposed drafts, growth and recent desk passed.",
  );
} finally {
  if (session) await close().catch(() => {});
  if (driver.exitCode === null) {
    const closed = once(driver, "exit");
    driver.kill();
    await closed;
  }
  // WebKit can flush a final cache entry just after the driver exits.
  await rm(base, { recursive: true, maxRetries: 6, retryDelay: 120 });
}

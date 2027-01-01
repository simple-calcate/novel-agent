import { expect, test } from "@playwright/test";
import type { ConversationView } from "../web/src/plugins/assistant/floating";
import { original } from "../web/src/plugins/assistant/portrait/profile";

const folded = { width: 76, height: 76 };
const open = { width: 364, height: 516 };
test.use({ viewport: folded });

test("桌面小鹭在窗口变大后再排版，快速翻阅和折叠中的早期补答不挪走阅读位置", async ({
  page,
}) => {
  const view: ConversationView = {
    conversation: "river",
    session: "private",
    sequence: 1,
    live: original,
    scene: "idle",
    book: "渡月记",
    model: "local",
    theme: "paper",
    disabled: false,
    waiting: false,
    designing: false,
    reviewLabel: "",
    reviewAlert: false,
    hasBook: true,
    active: [],
    review: false,
    scope: "只发对话",
    turns: Array.from({ length: 18 }, (_, i) => ({
      id: "turn-" + i,
      question: "第" + (i + 1) + "个渡口，有什么线索？",
      answer: "船夫从雾里捞起一盏灯。".repeat(3),
      uses: [],
      drafts: 0,
    })),
  };
  // The native command can complete well before the compositor delivers
  // the new size to WebKit. Drive those two events independently.
  await page.addInitScript((state) => {
    const label = "egret";
    let notify: (event: { payload: ConversationView }) => void;
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label }, currentWebview: { label } },
        transformCallback(fn: typeof notify) {
          notify = fn;
          return 1;
        },
        async invoke(command: string, args: { action?: string }) {
          if (command === "plugin:event|listen") return 1;
          if (command !== "companion_control") throw Error(command);
          if (args.action === "ready") notify({ payload: state });
          document.documentElement.dataset.action = args.action;
        },
      },
    });
    addEventListener("previous-answer", () => {
      state.turns = state.turns.map((turn, i) =>
        i === 0 ? { ...turn, answer: "先前的长答复。".repeat(60) } : turn,
      );
      state.sequence++;
      notify({ payload: state });
    });
  }, view);
  await page.goto("/egret.html");
  const log = page.locator(".float-log");
  const draft = page.locator(".float-chat textarea");
  const recent = page.getByRole("button", { name: "回到最新消息" });
  const unfold = async () => {
    await page.locator(".bird").click();
    await expect(page.locator("html")).toHaveAttribute("data-action", "open");
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(log).toHaveCount(0);
    await page.setViewportSize(open);
    await expect(draft).toBeFocused();
  };
  await unfold();
  await draft.fill("等我再琢磨一下");
  const row = log.locator('[data-turn="turn-7"]');
  const relativeTop = () =>
    row.evaluate(
      (node) =>
        node.getBoundingClientRect().top -
        node.parentElement!.getBoundingClientRect().top,
    );
  await row.evaluate((node) => node.scrollIntoView({ block: "start" }));
  await expect(recent).toBeVisible();
  const before = await relativeTop();
  await page.getByRole("button", { name: "收起对话" }).click();
  await expect(page.locator(".bird")).toBeVisible();
  await page.setViewportSize(folded);
  await page.evaluate(() => window.dispatchEvent(new Event("previous-answer")));
  await unfold();
  await expect(draft).toHaveValue("等我再琢磨一下");
  await expect(log.locator(".answer").first()).toContainText("先前的长答复");
  await expect
    .poll(async () => Math.abs((await relativeTop()) - before))
    .toBeLessThan(2);
  await recent.click();
  await expect(recent).toBeHidden();
  await expect(log.locator(".answer").last()).toBeInViewport();
});

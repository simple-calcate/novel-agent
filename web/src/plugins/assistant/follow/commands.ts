import { labels, matchItem, type Intent } from "./intent";
import type { Ledger } from "./ledger";
import type { PauseReview } from "./pause";

export type FollowPage = "items" | "check";
type Reply = { note: string; link: FollowPage; show?: boolean };
// These commands are handled locally. "Check now" may use the model only
// after the writer has opted in for this session. Merely requesting automatic
// checking opens the consent controls.
export async function respondToFollow(
  cmd: Intent,
  ledger: Ledger,
  review: PauseReview,
  connected: boolean,
): Promise<Reply> {
  const check = review.get();
  switch (cmd.type) {
    case "off":
      review.configure({ auto: false });
      return {
        link: "check",
        note: "已关闭停笔自动检查。创作事项仍保存在本书。",
      };
    case "remember": {
      const added = await ledger.add(cmd.items.map((text) => ({ text })));
      const count = ledger
        .get()
        .items.filter(
          (item) => item.status === "open" || item.status === "suggested",
        ).length;
      return {
        link: "items",
        note:
          (added.length
            ? "记下了 " + added.length + " 件事。"
            : "这件事已经记过了。") +
          "本书有 " +
          count +
          " 项待跟进。" +
          (review.get().auto ? "停笔后我会帮你核对。" : "只保存在本机。"),
      };
    }
    case "inspect":
    case "watch": {
      if (cmd.type === "inspect" && check.auto) {
        if (!check.running) void review.run();
        return { link: "check", note: "正在核对正文和待跟进事项。" };
      }
      return {
        link: "check",
        show: true,
        note: connected
          ? "可以先核对分享范围，选择检查一次或在停笔后自动检查。"
          : "连接写作模型后就能核对正文和跟进事项。",
      };
    }
    case "mark": {
      const match = matchItem((await ledger.fetch(true)).items, cmd.fragment);
      if (!match)
        return {
          link: "items",
          note: "没能确定你指的是哪一条，请在跟进里选一下。",
        };
      await ledger.amend(match.id, { status: cmd.status });
      check.result?.findings
        .filter((f) => f.item?.id === match.id)
        .forEach((f) => review.dismiss(f));
      const action = {
        done: "已标为落实",
        later: "已暂缓",
        open: "已继续跟进",
        suggested: "待确认",
      }[cmd.status];
      return { link: "items", note: "「" + match.text + "」" + action + "。" };
    }
    case "show": {
      const todo = (await ledger.fetch(true)).items.filter(
        (a) =>
          (a.status === "open" || a.status === "suggested") &&
          (!cmd.kinds || cmd.kinds.includes(a.kind)),
      );
      const scope = cmd.kinds?.map((k) => labels[k]).join("、") ?? "";
      return {
        link: "items",
        note: todo.length
          ? scope +
            "还有 " +
            todo.length +
            " 项待跟进。\n" +
            todo
              .slice(0, 8)
              .map((i, n) => n + 1 + ". " + i.text)
              .join("\n")
          : scope
            ? "本书的跟进清单里没有待处理的" + scope + "事项。"
            : "本书还没有待跟进事项。可以说「记住，下一章让阿禾去渡口」。",
      };
    }
  }
}

import { describe, expect, it } from "vitest";
import { changes, receive, type SourceTurn } from "./transcript";

function turn(id: string): SourceTurn {
  return { id, question: "这是提问" + id, drafts: [], uses: [] };
}

describe("桌面小窗的会话记录", () => {
  it("迟到的答复只更新原消息，长回答和早期问答均保留，不携带稿纸和未公开草稿", () => {
    const first = {
      ...turn("开篇"),
      place: { doc: "未选择的文稿" },
      excerpt: "人物卡摘录",
      drafts: [{ content: "不外发的草稿" }],
    };
    const turns = [
      first,
      ...Array.from({ length: 80 }, (_, i) => turn(String(i))),
    ];
    const initial = { session: "甲", sequence: 1, ...changes(turns) };
    const answer = "灯下有两个人。".repeat(2400);
    const next = [{ ...first, answer }, ...turns.slice(1), turn("结尾")];
    const delta = {
      session: "甲",
      sequence: 2,
      ...changes(next, { turns, sequence: 1 }),
    };
    expect(delta.turns.map((t) => t.id)).toEqual(["开篇", "结尾"]);
    expect(JSON.stringify([initial, delta])).not.toMatch(
      /未选择的文稿|人物卡摘录|不外发的草稿/,
    );
    const result = receive(initial, delta);
    expect(result).toEqual(changes(next).turns);
    expect(result[0]).toMatchObject({ answer, drafts: 1 });
  });

  it("更换作品或会话要完整同步，忽略旧包，缺了一次更新可以重新接收", () => {
    const turns = [turn("甲书的问答")];
    const first = { session: "甲", sequence: 1, ...changes(turns) };
    const more = {
      session: "甲",
      sequence: 2,
      ...changes([...turns, turn("补充")], { turns, sequence: 1 }),
    };
    const second = {
      session: "乙",
      sequence: 3,
      ...changes([turn("乙书的问答")]),
    };
    expect(receive(undefined, more)).toBe("resync");
    expect(receive(first, { ...more, session: "乙" })).toBe("resync");
    expect(receive(first, { ...more, after: 2, sequence: 3 })).toBe("resync");
    expect(receive(first, second)).toEqual(second.turns);
    expect(receive(second, more)).toBe("stale");
    expect(receive(second, first)).toBe("stale");
    expect(
      receive(second, { session: "新", sequence: 4, ...changes([]) }),
    ).toEqual([]);
    expect(changes([], { turns, sequence: 1 })).toEqual({ turns: [] });
  });
});

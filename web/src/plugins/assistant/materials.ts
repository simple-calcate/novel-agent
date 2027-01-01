import type { Card, Margin } from "../../host/protocol";
import { definition } from "../../editor/notation";
import { around, limit } from "./context";

export const categories = {
  outline: "大纲",
  person: "人物",
  time: "时间线",
  world: "设定",
  idea: "灵感",
  prose: "正文",
};
export type Category = keyof typeof categories;
export function category(value: string): value is Category {
  return Object.hasOwn(categories, value);
}

type Source = {
  category: Category;
  title: string;
  content: string;
  card?: Card;
  note?: Margin;
};
export type ReadMaterial = { card: Card; next: number | null };
export function sameMaterial(old: Card, latest?: Card) {
  return (
    !!latest &&
    latest.id === old.id &&
    latest.category === old.category &&
    latest.updatedAt === old.updatedAt &&
    latest.title === old.title &&
    latest.content === old.content &&
    latest.chapter === old.chapter &&
    JSON.stringify(latest.anchor) === JSON.stringify(old.anchor)
  );
}

// A title match outranks incidental mentions. Keep ties in manuscript order;
// never inspect notes unless the caller supplied a reader for them.
export function findMaterials(
  cards: readonly Card[],
  notes: (() => readonly Margin[]) | undefined,
  kind: string,
  query: string,
) {
  const hits: { source: Source; rank: number; at: number }[] = [];
  const literal =
    query && new RegExp(query.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "iu");
  function add(source: Source) {
    const { title, content, note } = source;
    let at = 0,
      rank = 0;
    if (literal) {
      const name = literal.exec(title);
      at = content.search(literal);
      if (!name && at < 0 && !(note && literal.test(note.text))) return;
      rank = name ? (name[0].length === title.length ? 0 : 1) : 2;
    }
    const i = hits.findIndex((h) => h.rank > rank);
    if (i >= 0) hits.splice(i, 0, { source, rank, at });
    else if (hits.length < 5) hits.push({ source, rank, at });
    if (hits.length > 5) hits.pop();
  }
  for (const card of cards) {
    if (hits[4]?.rank === 0) break;
    const { category: k, title, content } = card;
    if (category(k) && k !== "prose" && (!kind || k === kind))
      add({ category: k, title, content, card });
  }
  if (notes && hits[4]?.rank !== 0) {
    for (const note of notes()) {
      if (hits[4]?.rank === 0) break;
      const d = definition(note.text);
      const k = d && category(d.kind) ? d.kind : "idea";
      if (kind && k !== kind) continue;
      add({
        category: k,
        title: d?.label ?? "随文思路",
        content: d?.content || note.text,
        note,
      });
    }
  }
  return hits.map(({ source, at }) => {
    const { card, category, title, content: raw } = source;
    const size = card ? 1800 : 1000;
    const content =
      at > 0 ? around(raw, at, size, Math.floor(size / 3)) : limit(raw, size);
    const partial = content.length !== raw.length;
    // Only the explicit projection goes to the model. In particular an anchor
    // can contain a quote from prose outside the current grant.
    const view = {
      category,
      title,
      content,
      ...(card
        ? { id: card.id, ...(partial && { next: 0 }) }
        : { readOnly: true }),
      ...(partial && { partial: true }),
    };
    return { source, view };
  });
}

// Search can return a middle excerpt. Only consecutive pages from offset zero
// in the very same edition grant permission to propose a replacement.
export function materialPage(
  cards: readonly Card[],
  known: ReadMaterial | undefined,
  kind: string,
  offset: number,
) {
  if (!known || (kind && kind !== known.card.category))
    return { error: "请先按关键词或类型查找本书素材。" };
  const { card } = known;
  if (
    !sameMaterial(
      card,
      cards.find((c) => c.id === card.id),
    )
  )
    return { error: "原素材已变化，请重新查找并从头阅读。" };
  if (offset !== 0 && offset !== known.next)
    return { error: "请按 next 顺序阅读原文。", next: known.next };
  const chars: string[] = [];
  let index = 0,
    next: number | null = null;
  for (const ch of card.content) {
    if (index++ < offset) continue;
    if (chars.length === 6000) {
      next = offset + chars.length;
      break;
    }
    chars.push(ch);
  }
  const { id, title, category } = card;
  return {
    card,
    view: {
      id,
      title,
      category,
      content: chars.join(""),
      offset,
      next,
      partial: next !== null,
    },
  };
}

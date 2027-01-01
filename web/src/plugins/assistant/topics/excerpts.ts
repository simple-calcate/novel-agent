import type { TopicExchange } from "../../../host/protocol";
import { around, limit } from "../context";
import { lookupWords, type TopicHistory } from "./memory";
import { authorRequest } from "./intent";
import { historyLimit, messageBytes } from "../agents/history";

// Fold ASCII names without changing UTF-16 offsets in the original.
function searchable(text: string, words: string[]) {
  return words.some((w) => /[a-z]/u.test(w))
    ? text.replace(/[A-Z]+/g, (s) => s.toLowerCase())
    : text;
}

function focusOf(text: string, terms: string[]) {
  const folded = searchable(text, terms);
  let fallback = -1;
  for (const word of terms) {
    const i = folded.indexOf(word);
    if (i < 0) continue;
    // A single mention of an object is more useful than a recurring name.
    if (folded.indexOf(word, i + word.length) < 0) return i;
    if (fallback < 0) fallback = folded.lastIndexOf(word);
  }
  return fallback;
}

const gap = "\n…（节选）…\n";
function excerpt(text: string, focus: number, size: number) {
  if (limit(text, size).length === text.length) return text;
  const prefix = Math.floor(size / 4);
  const suffix = Math.floor(size / 3);
  const start = limit(text, prefix);
  const end = around(text, text.length, suffix, 0);
  const middle = text.slice(start.length, text.length - end.length);
  const left = size - prefix - suffix;
  const at = focus - start.length;
  if (at >= 0 && at < middle.length) {
    const center = around(middle, at, left, Math.floor(left / 3));
    return start + gap + center + gap + end;
  }
  // Without a useful middle match, keep more of the closing lines.
  return start + gap + around(text, text.length, size - prefix, 0);
}

// Return alternatives from broad to narrow for a *single* local meter pass.
// Preserve paragraph breaks, attribution and the last correction verbatim.
export function recentExcerpts(turn: TopicExchange, question: string) {
  const terms = lookupWords(question);
  const author = focusOf(turn.question, terms);
  const reply = focusOf(turn.answer, terms);
  return [1440, 680, 320, 128].map((size) => {
    const ask = excerpt(turn.question, author, Math.floor(size / 3));
    const answer = excerpt(
      turn.answer,
      reply,
      size - Math.min(Math.floor(size / 3), Array.from(ask).length),
    );
    return (
      "第" +
      turn.ordinal +
      "轮原文节选\n作者原问　" +
      ask +
      "\n助手答复（未确认）　" +
      answer
    );
  });
}

// A brief follow-up can push a long answer out of both the full exchanges
// and the most recent excerpt. Look for one missing passage in the already
// selected thread. This never participates in cross-topic routing or the
// persistent index of author notes.
export function relatedExcerpts(
  history: TopicHistory,
  before: number,
  question: string,
) {
  const words = lookupWords(question);
  if (!words.length) return;
  let best:
    | {
        score: number;
        ordinal: number;
        author: boolean;
        text: string;
        at: number;
      }
    | undefined;
  // In particular, an in-memory conversation can be arbitrarily long.
  let remaining = messageBytes;
  let turns = historyLimit;
  for (let i = history.turns.length - 1; i >= 0 && turns-- > 0; i--) {
    const turn = history.turns[i];
    if (turn.ordinal >= before || turn.state !== "answered" || !turn.answer)
      continue;
    for (const author of [true, false]) {
      const source = author ? turn.question : turn.answer;
      if (source.length <= 180 || source.length > remaining) continue;
      remaining -= source.length;
      const text = author ? authorRequest(source) : source;
      if (text.length <= 180) continue;
      const folded = searchable(text, words);
      const matches = [];
      for (const word of words) {
        const first = folded.indexOf(word);
        if (first >= 0)
          matches.push({ word, first, last: folded.lastIndexOf(word) });
      }
      // Dense local matches win. Prefer a one-off clue over a recurring
      // phrase, then the author over a suggestion. Search newest first.
      const ceiling =
        matches.length * 4 +
        Number(matches.some((m) => m.first === m.last)) * 2 +
        Number(author);
      if (!matches.length || (best && best.score >= ceiling)) continue;
      const notes = history.memories.filter(
        (m) => m.ordinal === turn.ordinal && (m.kind !== "proposal") === author,
      );
      for (const { first, last } of matches) {
        for (const at of first === last ? [first] : [last, first]) {
          const near = folded.slice(Math.max(0, at - 36), at + 52);
          const hits = matches.reduce(
            (n, m) => n + Number(near.includes(m.word)),
            0,
          );
          const score = hits * 4 + Number(first === last) * 2 + Number(author);
          if (best && score <= best.score) continue;
          const phrase = around(text, at, 40, 14).replace(/\s+/gu, " ").trim();
          if (!phrase || notes.some((n) => n.text.includes(phrase))) continue;
          best = { score, ordinal: turn.ordinal, author, text, at };
        }
      }
    }
  }
  if (!best) return;
  const { ordinal, author, text, at } = best;
  const label = author ? "作者原问" : "助手答复（未确认）";
  const lines = [220, 104, 52].map((size) => {
    const excerpt = around(text, at, size, Math.floor(size * 0.4));
    return "第" + ordinal + "轮相关原文 · " + label + "　" + excerpt;
  });
  return { ordinal, lines };
}

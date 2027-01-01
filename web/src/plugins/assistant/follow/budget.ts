import type { Model } from "../connection";
import { BudgetExceeded, prepare } from "../topics/budget";
import { reviewMessages, type Context } from "./review";

// Trim the evidence object itself, then validate the response against that
// exact object. A model cannot cite a passage removed to fit a small window.
export function narrowReview(context: Context, head: number) {
  const prose = context.lines.reduce((n, l) => n + l.text.length, 0);
  const sources = context.references.reduce(
    (n, r) => n + r.text.length + (r.focus?.length ?? 0) + r.title.length,
    0,
  );
  const tasks = context.items.reduce((n, i) => n + i.text.length + 60, 0);
  if (
    context.references.length &&
    sources >= Math.max(prose * 0.4, tasks * 0.6)
  ) {
    context.references.splice(Math.floor(context.references.length / 2));
    return true;
  }
  if (context.items.length && tasks >= prose * 0.6) {
    const keep = Math.floor(context.items.length / 2);
    context.remaining += context.items.length - keep;
    context.items.splice(keep);
    context.timing.splice(keep);
    return true;
  }
  if (prose <= 50) return false;
  context.omitted = true;
  const byDistance = context.lines.slice().sort((a, b) => {
    const dist = (l: typeof a) =>
      Math.max(l.from - head, head - (l.from + l.text.length), 0);
    return dist(a) - dist(b);
  });
  let room = Math.max(Math.floor(prose / 2), 48);
  const kept = [];
  for (const line of byDistance) {
    if (room <= 0) break;
    if (line.text.length <= room) {
      kept.push(line);
      room -= line.text.length + 1;
    } else {
      let begin = Math.max(
        0,
        Math.min(
          line.text.length - room,
          head - line.from - Math.floor(room / 2),
        ),
      );
      if (/[\udc00-\udfff]/u.test(line.text[begin])) begin++;
      const text = line.text
        .slice(begin, begin + room)
        .replace(/[\ud800-\udbff]$/u, "");
      if (text) kept.push({ ...line, from: line.from + begin, text });
      break;
    }
  }
  context.lines = kept.sort((a, b) => a.line - b.line);
  return true;
}

export async function fitReview(
  model: Model,
  context: Context,
  head: number,
  signal: AbortSignal,
) {
  for (;;) {
    signal.throwIfAborted();
    try {
      return await prepare(model, reviewMessages(context), [], signal);
    } catch (error) {
      if (!(error instanceof BudgetExceeded) || !narrowReview(context, head))
        throw error;
    }
  }
}

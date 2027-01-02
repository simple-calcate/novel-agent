import { limit } from "../context";
import type { Message } from "../connection";

const omitted = "\n…（中段已省略）…\n";

// An explicit quotation is ordinary, editable text. It cannot restore the
// old task's grants, attached manuscript, private reads or pending proposals.
export function withQuote(
  draft: string,
  source: string,
  label: "原问" | "答复",
) {
  const quote =
    "此前的" + label + "\n> " + source.replaceAll("\n", "\n> ") + "\n\n";
  if (draft.startsWith(quote)) return draft;
  if (quote.length + draft.length > 8000) return;
  return quote + draft;
}
export const quoteTooLong =
  "引用后会超过输入框上限。已保留原来的输入，可以只复制需要的几句。";

// Preserve the original task and the conclusion. Bound either slice before
// splitting it into code points, even for a very large reply with drafts.
export function handoff(
  text: string,
  size = 18000,
  tail = Math.floor(size / 3),
) {
  if (text.length <= size) return text;
  const prefix = limit(text, size);
  if (prefix.length === text.length) return text;
  const end = Array.from(text.slice(-2 * tail))
    .slice(-tail)
    .join("");
  return limit(prefix, size - omitted.length - tail) + omitted + end;
}

export function historyQuestion(
  question: string,
  guides: string[],
  goal?: string,
) {
  return [question, goal && goal !== question ? goal : "", ...guides]
    .filter(Boolean)
    .join("\n");
}

// The adapter enforces 512 KiB on the complete JSON request. Leave room
// for the model name, envelope and all function schemas (tested in Rust).
export const messageBytes = 496 * 1024;
export const messageLimit = 512;
export const historyLimit = (messageLimit - 2) / 2;
const encoder = new TextEncoder();
export function fitHistory(messages: Message[], carried: number) {
  if (!carried) return messages;
  const json = JSON.stringify(messages);
  // Most requests are small even at the worst UTF-8 expansion per code unit.
  if (messages.length <= messageLimit && json.length * 3 <= messageBytes)
    return messages;
  let bytes = encoder.encode(json).byteLength;
  let drop = 0;
  while (
    drop + 2 <= carried &&
    (bytes > messageBytes || messages.length - drop > messageLimit)
  ) {
    const question = messages[1 + drop],
      answer = messages[2 + drop];
    // Only ordinary, complete exchanges preceding the current question may
    // be removed. Never separate a tool invocation from its results.
    if (
      question?.role !== "user" ||
      answer?.role !== "assistant" ||
      answer.tool_calls?.length ||
      messages.length <= 3 + drop
    )
      break;
    for (const row of [question, answer])
      bytes -= encoder.encode(JSON.stringify(row)).byteLength + 1;
    drop += 2;
  }
  return drop ? [messages[0], ...messages.slice(1 + drop)] : messages;
}

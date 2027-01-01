const forceNew =
  /^(?:(?:请|再|帮我|给我|我们|先|现在|[\s，,]){0,5})(?:全新话题|另起(?:一个)?(?:全新|独立)|忽略(?:前面|之前|先前)|不接(?:上|之)一?个?|与前文无关|不要参考之前|start from scratch)/iu;

// "引用" prepends a block each time. The input is trimmed on send, so
// the last quoted line may end at EOF. Leave the verbatim message intact
// for the conversation, but never attribute quoted text to the writer.
export function authorRequest(raw: string) {
  const text = raw.trim();
  if (!text.startsWith("此前的")) return text;
  const lines = text.split(/\r?\n/u);
  let i = 0;
  while (
    (lines[i] === "此前的原问" || lines[i] === "此前的答复") &&
    lines[i + 1]?.startsWith(">")
  ) {
    i++;
    while (lines[i]?.startsWith(">")) i++;
    while (i < lines.length && !lines[i].trim()) i++;
  }
  return i ? lines.slice(i).join("\n").trimStart() : text;
}
export function subject(raw: string) {
  return authorRequest(raw).replace(
    /^(?:只聊聊|聊聊就好|只讨论|先讨论|就聊聊)[，,：:\s]*/u,
    "",
  );
}
export function requestsNewTopic(raw: string) {
  return forceNew.test(subject(raw));
}
export function topicText(raw: string) {
  return (
    subject(raw).replace(
      /^(?:换个话题|另外一个问题|全新话题|新话题|新任务)[，,:：\s]*/u,
      "",
    ) || authorRequest(raw)
  );
}

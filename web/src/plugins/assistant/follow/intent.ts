import type {
  FollowItem,
  FollowKind,
  FollowStatus,
} from "../../../host/protocol";

export const labels: Record<FollowKind, string> = {
  person: "人物",
  place: "地点",
  event: "事件",
  thread: "伏笔",
  setting: "设定",
  other: "事项",
};
export function kindOf(text: string): FollowKind {
  if (/伏笔|回收|悬念|谜团|暗线|揭晓|埋线|线索/u.test(text)) return "thread";
  if (
    /人物|角色|出场|登场|露面|主角|反派|出镜|配角|人名|[个位名]叫.{1,14}的(?:人|男|女|孩子|朋友)/u.test(
      text,
    )
  )
    return "person";
  if (
    /地点|地名|场景|地方|地标|回到|经过|抵达|前往|搬到|到达|途经|去往|路过|去.{1,22}(?:桥|山|路|城|镇|楼|口|街|岛|河|村|庄|寺|馆|港|园|店|站|湾)/u.test(
      text,
    )
  )
    return "place";
  if (/设定|世界观|能力|规则|不能|不会|必须遵守/u.test(text)) return "setting";
  if (/事件|情节|剧情|发生|之后|以后|下一|后面|结局|第.{1,8}章/u.test(text))
    return "event";
  return "other";
}

export type Intent =
  | { type: "remember"; items: string[]; alsoWork: boolean }
  | { type: "show"; kinds?: FollowKind[] }
  | { type: "inspect" | "watch" | "off" }
  | { type: "mark"; fragment: string; status: FollowStatus };
const reminder =
  /^(?:请|麻烦|你|帮我|给我|替我|为我|再|也|先|顺便|要|要帮我|把这件事){0,6}(?:记住|记着|记得|记一笔|记一下|记下来|记下|记录一下|记录下|记录这件事|别忘了|别忘记|不要忘记|提醒我|持续跟进|跟进一下|加到待办|添加待办|新增事项|写作待办|待办|待写|待跟进|待落实)(?:一下|这件事|这个要求|这几件事|这几点)?[\s，,:：。]*/u;
const later =
  /^(?:我(?:想|打算|准备|希望|要))?(?:在)?(?:下一章|下章|后面|之后|回头|接下来|以后|将来|稍后|后续|后文|第.{1,6}章|这章|这一章|到时候|结局时|结尾)(?:里|中|时|的时候|一定|还|也|再|可|我|想|打算|应该|需要|要|得|会|别忘了|记得|安排|，|,){0,6}(?:让|写进|写入|带出|加上|加入|增加|出现|安排|加个|埋下|收回|回收|收掉|收这|交代|去|补上|提到|提及|引入|记得|别忘了|揭开|揭晓|补写|带到|写到|点出|引出|.+?(?:出场|登场|露面|伏笔|收尾|登台|要去|归还))/u;
const story =
  /^(?:我(?:想|要|希望|计划|准备|打算)|请你记一下)?(?:在(?:书|小说|文|故事)(?:里|中))?(?:一定要|需要|要)?(?:写进去|写入|写进|引入|加进|加入|加上|添加)(?:一位|一个|一名|一处|这个|这位|这处|这些)?(?:新的?|名为.{1,20}的|叫(?:作|做)?.{1,20}的)?(?:人物|角色|地点|地名|场景|事件|情节|设定|伏笔|人设|反派|配角|主角)/u;
const namedAddition =
  /^(?:我(?:想|要|希望|计划|准备|打算)|请你记一下)(?:在(?:书|小说|文|故事)(?:里|中))?(?:再|还要|把|加上|加入|安排|让){1,3}[^，。！？\n]{1,25}(?:写进(?:去|来|书里|故事里|小说里|正文|这一章)|登场|出场|出现|露面|加入故事|作为(?:角色|地点|人物|场景|反派))/u;
const mixed =
  /^(?:请|麻烦|帮我|替我|给我|先|你|再){0,5}(?:写|起草|构思|设计|梳理|安排|整理|润色|列|试写|续写|检查|拟|补写|帮忙|讨论|分析|补充|改成|调整|重写|修改|接着|继续|改一下)/u;
const chapterName =
  /第[零〇一二两三四五六七八九十百千0-9０-９]{1,6}章|下(?:一)?章|接下来一章|本章|这(?:一)?章/u;
const persona =
  /^(?:你(?:自己|是|的|叫|以后|说话|现在|要叫我)|我(?:喜欢|叫|的名字|是谁|说过|刚才)|叫我|以后叫我|换个头像|刚才的对话)/u;
export const normal = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}]+/gu, "");
export const cleanItem = (s: string) =>
  s
    .replace(/^\s*(?:[-•*]|\d+[.、)])\s*/u, "")
    .replace(/\s+/gu, " ")
    .trim();
const normalizeList = (s: string) =>
  s
    .split(
      /(?:[;；\n]+|[，。！,]\s*(?=再让|还要|记得|另外|别忘|地点[：:]|人物[：:]|事件[：:]|伏笔[：:]))/u,
    )
    .map((t) => cleanItem(t.replace(reminder, "")))
    .filter(Boolean);

const queryParts: [FollowKind, RegExp][] = [
  ["person", /人物|角色|登场|出场|露面/u],
  ["place", /地点|地名|场景|地方/u],
  ["thread", /伏笔|悬念|线索|暗线|回收/u],
  ["setting", /设定/u],
];
// Asking about outstanding work is a local query. Avoid matching unrelated
// creative questions such as “哪些人物适合在这里登场”.
function pendingQuery(s: string): Intent | undefined {
  if (
    /^(?:创作跟进|跟进事项|待跟进|写作待办|待办(?:清单|事项)?|有什么(?:事|要写的)|(?:之前|先前|上次|刚才)?(?:让你|要你|请你)?记(?:住|下|过|下来)的(?:事|事情|事项|安排|要求)(?:有哪?些|有什么|有哪些了|还在吗)?)$/u.test(
      s,
    )
  )
    return { type: "show" };
  if (!/哪些|什么|未完成的|待跟进的/u.test(s)) return;
  if (!/未|没|待|需要|跟进/u.test(s)) return;
  const action = s
    .replace(/还剩哪些|有哪些|有什么|哪些|什么/gu, "")
    .replace(
      /事项|事情|事件|情节|伏笔|人物|角色|地点|地名|地方|场景|线索|悬念|暗线|设定|事|和|、/gu,
      "",
    );
  if (
    !/^(?:还|尚|仍|都|需要|要|没有|没|未|待){0,4}(?:落实|写完|写到|写进去|收回|收掉|收|回收|完成|交代|解决|登场|出场|露面|提到|写|跟进)的?$/u.test(
      action,
    )
  )
    return;
  const kinds = queryParts.filter(([, re]) => re.test(s)).map(([kind]) => kind);
  return kinds.length ? { type: "show", kinds } : { type: "show" };
}

// Only deliberate creative commitments are recorded. An ordinary question,
// a pasted scene and a request about the companion stay in their own flow.
export function followIntent(input: string): Intent | undefined {
  const q = input.trim();
  const short = q.replace(/[。?？!！吧呀啊呢～~]+$/u, "");
  if (short.length <= 100) {
    const action = short.replace(
      /^(?:请|帮我|麻烦|你|打开|显示|看一下|看看|查看|列出|说说|给我|还有|我们|我){0,5}/u,
      "",
    );
    const query = pendingQuery(action);
    if (query) return query;
    if (
      /^(?:我|今天|这章|先|刚刚|已经|现在|就|暂时){0,4}(?:停笔了|收笔了|写完了|写到这|写到这里了|停笔检查|收笔检查|检查一遍|核对一下跟进事项|核对跟进事项|检查落实情况|检查一下落实情况|检查待办)(?:，?帮我检查一下|，?帮我看看|一下)?$/u.test(
        action,
      )
    )
      return { type: "inspect" };
    if (
      /^(?:关闭|取消|停止|关掉|别再|暂停)(?:停笔|自动|停笔自动)(?:检查|跟进|核对|提醒)(?:了)?$/u.test(
        action,
      )
    )
      return { type: "off" };
    if (
      /^(?:开启|打开|启用|开始)?(?:我|等我)?(?:停笔|收笔)(?:时|后|的时候|了)?(?:帮我|自动|，|,|再|就|要|给我){0,5}(?:检查|核对|跟进|看看|提醒)/u.test(
        action,
      )
    )
      return { type: "watch" };
    const mark = action.match(
      /^(?:把|将)?(.{1,70}?)(?:这件事|这条|这一项|那一项|这项|这条伏笔|这个事项|这条待办|的提醒)?(?:标成|标为|标记为|标记|算作|设为)(已完成|完成|已落实|已写完|已回收|已处理|搁置|暂缓|待跟进|未完成)$/u,
    );
    if (mark)
      return {
        type: "mark",
        fragment: mark[1],
        status: /暂缓|搁置/u.test(mark[2])
          ? "later"
          : /待跟进|未完成/u.test(mark[2])
            ? "open"
            : "done",
      };
  }
  if (
    !short ||
    q.length > 4000 ||
    (/(?:[?？]|吗|么|行不行|好不好|合适不合适|怎么样|会不会太早|好不好呢)[。！!]*$/u.test(
      q,
    ) &&
      !/^记住[，,:：]/u.test(q))
  )
    return;
  const finalRequest = q.match(
    /^([\s\S]+?)[，。,:：\s]+(?:这(?:条|件事|个|些)|请|麻烦|你|帮我|给我|也|先|以后){0,6}(?:记下来|记着|记住|记一下|记一笔|记下|提醒我|持续跟进|加到待办|加入跟进)(?:一下|吧|啊|哦)?[。！!]*$/u,
  );
  if (finalRequest && !persona.test(finalRequest[1])) {
    const items = normalizeList(finalRequest[1]);
    if (items.length) return { type: "remember", items, alsoWork: false };
  }
  if (reminder.test(q)) {
    const payload = q.replace(reminder, "");
    if (
      !payload ||
      persona.test(payload) ||
      /^(?:吗|么|了|了吗|是谁|什么|那些|刚才|这些|之前)/u.test(payload)
    )
      return;
    const items = normalizeList(payload);
    if (items.length) return { type: "remember", items, alsoWork: false };
  }
  if (
    q.length <= 500 &&
    (later.test(q) ||
      story.test(q) ||
      namedAddition.test(q) ||
      /^.{1,45}(?:这条|那条)?伏笔(?:以后|以后再|后面|后续|回头|下章)(?:再|要)?(?:收|交代|回收)/u.test(
        q,
      ))
  )
    return { type: "remember", items: normalizeList(q), alsoWork: false };
  if (mixed.test(q)) {
    const items = q
      .split(/[，,。；;\n]/u)
      .slice(1)
      .map((s) => s.trim())
      .filter((s) => reminder.test(s))
      .flatMap(normalizeList)
      .filter((s) => s && !persona.test(s));
    if (items.length) {
      const chapter = q.split(/[，,。；;\n]/u, 1)[0].match(chapterName)?.[0];
      return {
        type: "remember",
        items: chapter
          ? items.map((s) => (chapterName.test(s) ? s : chapter + " · " + s))
          : items,
        alsoWork: true,
      };
    }
  }
}

export function matchItem(items: FollowItem[], fragment: string) {
  const key = normal(fragment);
  if (!key) return;
  const exact = items.find((i) => normal(i.text) === key);
  if (exact) return exact;
  const matches = items.filter((i) => normal(i.text).includes(key));
  return matches.length === 1 ? matches[0] : undefined;
}

export type Timing = "now" | "future" | "earlier" | "unspecified";
export const when: Record<Timing, string> = {
  now: "本章安排",
  future: "还没到期",
  earlier: "前文安排",
  unspecified: "未限定章节",
};
// Relative chapter references are anchored to the chapter where the writer
// recorded the commitment. Moving on to another chapter changes what is due.
function numeral(raw: string) {
  const text = raw.normalize("NFKC");
  if (/^\d+$/u.test(text)) return Number(text);
  let value = 0,
    digit = 0;
  for (const glyph of text) {
    if (glyph === "十" || glyph === "百" || glyph === "千") {
      value += (digit || 1) * { 十: 10, 百: 100, 千: 1000 }[glyph];
      digit = 0;
    } else
      digit = "零一二三四五六七八九".indexOf(
        glyph.replace(/[〇]/u, "零").replace("两", "二"),
      );
  }
  return value + digit;
}
export function timing(
  item: FollowItem,
  ids: string[],
  chapter: string,
): Timing {
  const at = ids.indexOf(chapter);
  if (at === -1) return "unspecified";
  const { text } = item;
  const source = ids.indexOf(item.chapter);
  const explicit = text.match(
    /第([零〇一二两三四五六七八九十百千0-9０-９]{1,6})章/u,
  );
  const next = /下(?:一)?章|接下来一章/u.test(text);
  const here = /本章|这(?:一)?章/u.test(text);
  if (!explicit && ((!next && !here) || source < 0)) return "unspecified";
  const target = explicit ? numeral(explicit[1]) - 1 : source + (next ? 1 : 0);
  if (target < 0) return "unspecified";
  return target === at ? "now" : target > at ? "future" : "earlier";
}

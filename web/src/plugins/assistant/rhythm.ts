import {
  defaultRhythm,
  rhythmOptions,
  paceLabels,
  writingItems,
  pauseItems,
  type RhythmOptions,
  type PauseItem,
  type WritingItem,
} from "../../editor/rhythmOptions";

type Scope = "writing" | "pause";
export type RhythmChange = { before: RhythmOptions; after: RhythmOptions };
export type DisplayAction = { scope?: Scope } & (
  | { kind: "update"; options: RhythmOptions }
  | { kind: "undo" }
  | { kind: "help" }
  | { kind: "unknown" }
);
type Alias<K> = [RegExp, ...K[]];
const whileWriting: Alias<WritingItem>[] = [
  [/工具栏|工具条|顶部栏?|顶栏|菜单栏?|工具/u, "toolbar"],
  [/底部栏?|状态栏|底栏/u, "status"],
  [/章节目录|侧边栏|章节列表|目录/u, "sidebar"],
  [/AI助手|写作助手|小助手|小鹭|搭档|助手|桌宠|宠物|你自己/iu, "companion"],
  [/(?:本次|手写|实时|正文)?字数(?:统计)?/u, "words"],
  [/写作时间|写作时长|本次用时|计时器?|时钟|时长|用时|时间/u, "elapsed"],
];
const onPause: Alias<PauseItem>[] = [
  [/(?:正文|手写|新增|本次)?字数(?:统计)?/u, "words"],
  [/(?:思路|注释)(?:字数)?/u, "thoughts"],
  [/(?:删改|修改|修订|删除)(?:字数)?/u, "revised"],
  [
    /(?:总|本次|经过的?)(?:时长|用时|时间)|从(?:开始|动笔)到现在(?:的时间)?/u,
    "elapsed",
  ],
  [/(?:实际)?(?:写作|动笔|专注)(?:用时|时长|时间)/u, "duration"],
  [
    /(?:起止|开始和结束|落笔和停笔|动笔和停笔|开始|结束|落笔|停笔)(?:的?(?:时间|时刻))?/u,
    "time",
  ],
  [/(?:累计|总)(?:的)?休息(?:时间|时长|用时)?/u, "totalRest"],
  [
    /(?:这次|本次|当前)?(?:休息|歇息|歇笔)(?:计时|时间|时长|用时|多久)?/u,
    "rest",
  ],
  [
    /(?:出场|提到|出现|写到)(?:次数)?最多的(?:人(?:物)?|角色)|(?:高频|出场|热门|最多的)?(?:人物|角色|人名)(?:出场|出现|提及)?(?:次数|统计|排行(?:榜)?)?/u,
    "characters",
  ],
  [/(?:对白|对话|引语|台词)(?:比例|占比|统计|数量|次数)?/u, "dialogue"],
  [/最长的?一句|最长句|句子|问句|句长|句数/u, "sentences"],
  [/段落(?:数)?|段数/u, "paragraphs"],
  [/(?:今日|每日|当天)?目标(?:进度)?/u, "goal"],
  [/山水(?:画|动效)?|小船|风景|插画|画面|动画|动效/u, "scenery"],
  [
    /趣味(?:数据|统计|信息)|故事细节/u,
    "characters",
    "dialogue",
    "sentences",
    "paragraphs",
  ],
  [/计时器?|时间|用时|时长/u, "elapsed", "duration", "time", "rest"],
];
const writing =
  /(?:开始)?(?:动笔|打字|码字|写正文|写作|专注写作|输入|写)(?:的时候|的?过程中|期间|时(?!间|长)|中|起来后|起来|之后|后)|自动专注(?:模式)?/u;
const pause =
  /(?:停笔|歇笔|休息|收笔|停下来|停下|不写|停止写作|写完)(?:小结|统计|数据|页面|的时候|期间|的?时候|时(?!间|长)|以后|了以后|之后|后|了)|停笔(?!时间|时刻)|休息(?!时间|时长|计时)/u;
const prefix =
  /^(?:再帮我|请你|麻烦|给我|帮我|为我|替我|请|希望|以后|现在|之后|从现在起|我想要?|我|在|把|让|能不能|可不可以|你|也|再|先|还|就|顺便|然后|将|这次|能|可以){1,12}/u;
const only =
  /只(?:需要|要)?(?:看|显示|展示|留着|保留|留|看到|想看|想要|要)|换成|改成/u;
const add =
  /不要隐藏|别隐藏|别藏|不要藏|别收起|不要收起|不隐藏|保留|留着|留个?|显示|展示|看到|想看|看一下|增加|加上|添加|加个?|开启|打开|启用|恢复|带上|补上|要有|提供|统计一下|给我看|来个|看/u;
const remove =
  /不要再?(?:显示|展示|看到|保留|统计|出现|看|留)?|不想(?:再)?(?:看到|要|看)|不用(?:显示|看|留)?|不(?:显示|展示|保留|统计|看|要)|别(?:再)?(?:显示|展示|统计|出现|保留|看|留)?|拿掉|去掉|删掉|取消|关掉|关闭|停用|禁用|隐藏|移除|收起|藏起来|减去/u;
const cleanup =
  /一下|这项|这一项|这个|一项|一个|只要|选项|数据|信息|小结|里|中|的|和|及|与|还有|以及|跟|并且|并|把|都|再|也|给我|帮我|要|了|着|吧|啊|呀|[,，、:：]/gu;
const normalize = (s: string) => s.replace(prefix, "").replace(/^[,，]/u, "");
function subjects<K extends string>(remaining: string, aliases: Alias<K>[]) {
  const found = new Set<K>();
  while (remaining) {
    const match = aliases.find(([re]) => remaining.search(re) === 0);
    if (match) {
      const [re, ...keys] = match;
      keys.forEach((k) => found.add(k));
      remaining = remaining.replace(re, "");
    } else {
      const connectors = remaining.match(
        /^(?:给我|再来|还有|一个|一下|这个|这项|以及|的|里|中|和|与|跟|及|、|,|个|也|再|把|:)/u,
      );
      if (!connectors) break;
      remaining = remaining.slice(connectors[0].length);
    }
  }
  if (remaining.replace(cleanup, "")) return;
  return [...found];
}
function adjusted<K extends string>(
  current: K[],
  keys: K[],
  verb: "add" | "remove" | "only",
) {
  return verb === "only"
    ? keys
    : verb === "remove"
      ? current.filter((k) => !keys.includes(k))
      : [...new Set([...current, ...keys])];
}

// This grammar only reads a direct message to the coordinator. It has no
// access to model output, examples in the manuscript, or other preferences.
// Fail the whole edit on an unknown item rather than half applying a list.
export function displayAction(
  raw: string,
  prefs: RhythmOptions,
  context?: Scope,
): DisplayAction | undefined {
  if (
    !raw ||
    raw.length > 180 ||
    /[“”「」『』《》"\n]|检查|跟进|核对|提醒|改稿|记住|下一章|写进|写入|大纲|人设|设定|设计|举例|假如|如果|故事里|小说里/u.test(
      raw,
    )
  )
    return;
  const q = normalize(
    raw
      .normalize("NFKC")
      .replace(/\s+/gu, "")
      .replace(/[。!！啊呀吧～~]+$/u, ""),
  );
  if (
    /^(?:撤销|撤回|还原)(?:上次|刚才|刚刚|这次|上一条|上一步)?的?(?:动笔|停笔|写作|界面|显示)?(?:显示设置|偏好设置|设置|调整|偏好|修改)$/u.test(
      q,
    ) ||
    (context && /^(?:撤销|撤回|改回去|撤销刚才的)$/u.test(q))
  )
    return { kind: "undo", scope: context };
  if (
    /^(?:恢复|重置)(?:动笔和停笔|写作和休息|动笔|停笔|写作节奏|专注和停笔)(?:显示|偏好|设置|的)*(?:默认值|默认设置|设置)?$/u.test(
      q,
    )
  )
    return { kind: "update", options: defaultRhythm };
  if (
    /^(?:看看|查看|说说)?(?:写作偏好|动笔和停笔|写作和休息|停笔小结|自动专注|休息时|写作时|动笔时|停笔时)(?:的|现在|都|能|可以|会|要|支持|设置|显示|展示|调整|可以加|有哪些|什么|哪些|内容|了|呢|吗|\?)*$/u.test(
      q,
    )
  )
    return { kind: "help" };
  if (/[?？]|吗$|为什么|是不是|怎么样|如何|怎么|能否|好不好/u.test(q)) return;
  let scope = context;
  const options = rhythmOptions(prefs);
  const pieces = q
    .split(
      /[;。]|,(?!和|、)(?=(?:并且|然后|同时|还要|再|也|把|请|帮我|动笔|写作|码字|打字|写的|休息|停笔|歇笔|停止写作|只|去掉|移除|增加|取消|不要|不看|别|关闭|开启|保留|留|加上|显示))/u,
    )
    .filter(Boolean);
  let explicit = false;
  for (let i = 0; i < pieces.length; i++) {
    let part = normalize(pieces[i]).replace(/^(?:同时|还要|并且)/u, "");
    const timed = part.match(
      /^(?:停笔小结|停笔|休息|停笔延迟|停笔等待)(?:小结|时间|延迟|等待|等|改成|改为|设为|设成|调到|调成|在)*(5秒|五秒|30秒|三十秒|随行文|自然)(?:后|再|出现|显示|小结|停笔小结|就|算停笔)*$/u,
    );
    if (timed) {
      options.pauseDelay = /^5|五/u.test(timed[1])
        ? "short"
        : /^30|三十/u.test(timed[1])
          ? "long"
          : "natural";
      explicit = true;
      scope = "pause";
      continue;
    }
    const p = pause.exec(part),
      w = writing.exec(part);
    const marker = p && (!w || p.index < w.index) ? p : w;
    if (marker) {
      scope = marker === p ? "pause" : "writing";
      explicit = true;
      part = part.replace(marker[0], "").replace(/^(?:的|里|中|在|,)+/u, "");
    }
    if (!scope) return;
    const verb = only.test(part)
      ? "only"
      : /不要隐藏|别隐藏|别藏|不要藏|别收起|不要收起|不隐藏/u.test(part)
        ? "add"
        : remove.test(part)
          ? "remove"
          : add.test(part)
            ? "add"
            : undefined;
    if (!verb) return;
    const names = part
      .replace(verb === "only" ? only : verb === "remove" ? remove : add, "")
      .replace(/^(?:就|也|还|将|把|再|仅|帮我|给我|,|的|里|中|:)+/u, "");
    if (
      !names.replace(/自动专注|专注模式/u, "").replace(cleanup, "") &&
      marker &&
      /专注|小结|统计|数据|页/u.test(marker[0] + names)
    ) {
      if (scope === "writing") options.autoFocus = verb !== "remove";
      else {
        options.pauseStats = verb !== "remove";
        if (options.pauseStats && !options.pauseShow.length)
          options.pauseShow = defaultRhythm.pauseShow;
      }
      continue;
    }
    const unknown = (): DisplayAction | undefined =>
      explicit && (i > 0 || /显示|展示|隐藏|小结|专注|工具栏|统计/u.test(q))
        ? { kind: "unknown", scope }
        : undefined;
    if (scope === "writing") {
      const keys = subjects(names, whileWriting);
      if (!keys?.length) return unknown();
      options.autoFocus = true;
      options.writingKeep = adjusted(options.writingKeep, keys, verb);
    } else {
      const keys = subjects(names, onPause);
      if (!keys?.length) return unknown();
      options.pauseShow = adjusted(options.pauseShow, keys, verb);
      if (!options.pauseShow.length) options.pauseStats = false;
      else if (verb !== "remove") options.pauseStats = true;
    }
  }
  if (!pieces.length || (!explicit && !context)) return;
  return { kind: "update", scope, options: rhythmOptions(options) };
}
export type DisplayReply = {
  scope?: Scope;
  note: string;
  change?: RhythmChange;
  apply?: RhythmOptions;
  undone?: boolean;
};
const same = (a: RhythmOptions, b: RhythmOptions) =>
  JSON.stringify(rhythmOptions(a)) === JSON.stringify(rhythmOptions(b));
function describe(p: RhythmOptions, mode?: Scope) {
  const writing = p.autoFocus
    ? p.writingKeep.length
      ? "动笔时保留" + p.writingKeep.map((k) => writingItems[k]).join("、")
      : "动笔后只留稿纸"
    : "动笔时不再自动隐藏工具";
  const rest = p.pauseStats
    ? "停笔时显示" + p.pauseShow.map((k) => pauseItems[k]).join("、")
    : "停笔小结已关闭";
  const pace =
    p.pauseDelay === "natural"
      ? "句末等 8 秒，句中等 15 秒"
      : "停笔等待 " + paceLabels[p.pauseDelay];
  if (mode === "writing") return writing + "。";
  if (mode === "pause") return rest + "。" + pace + "。";
  return writing + "。\n" + rest + "。" + pace + "。";
}
export function displayReply(
  action: DisplayAction,
  prefs: RhythmOptions,
  previous?: RhythmChange,
  growth = true,
): DisplayReply {
  const before = rhythmOptions(prefs);
  const scope = action.scope;
  if (action.kind === "unknown")
    return {
      scope,
      note: "有些显示项我没认出来，这次没有改。可以说「写作时只留字数」「停笔时只看休息时间和人物」。",
    };
  if (action.kind === "help")
    return {
      scope,
      note:
        describe(before) +
        "\n可以说「写的时候别藏工具栏」「休息时只看人物和时间」，也能说「撤销刚才的设置」。",
    };
  if (action.kind === "undo") {
    if (!previous) return { scope, note: "这段对话里没有可撤销的显示调整。" };
    if (!same(before, previous.after))
      return { scope, note: "显示偏好后来又改过，我保留了最新设置。" };
    return {
      scope,
      note: "已撤销上次调整。\n" + describe(previous.before),
      apply: previous.before,
      undone: true,
    };
  }
  const after = rhythmOptions(action.options);
  const changed = !same(before, after);
  const focusChanged =
    before.autoFocus !== after.autoFocus ||
    before.writingKeep.join() !== after.writingKeep.join();
  const pauseChanged =
    before.pauseStats !== after.pauseStats ||
    before.pauseShow.join() !== after.pauseShow.join() ||
    before.pauseDelay !== after.pauseDelay;
  const group =
    focusChanged && pauseChanged
      ? undefined
      : focusChanged
        ? "writing"
        : pauseChanged
          ? "pause"
          : scope;
  const notice =
    !growth &&
    (after.pauseStats ||
      after.writingKeep.some((v) => v === "elapsed" || v === "words"))
      ? "\n成长记录已暂停，本次数据仍不会显示。"
      : "";
  const note =
    (changed ? "" : "已经是这样了。") + describe(after, group) + notice;
  return {
    scope,
    note,
    change: changed ? { before, after } : undefined,
    apply: changed ? after : undefined,
  };
}

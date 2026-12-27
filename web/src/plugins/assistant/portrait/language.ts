import {
  forForm,
  original,
  readDesign,
  type Profile,
  type Design,
  type Form,
  type Scene,
  type Motion,
} from "./profile";

// Keep the writing path predictable. A character being described in the
// manuscript is not automatically a request to replace the assistant.
const writing =
  /(?:改写|描写|分析|续写|润色|起草|撰写|重写|扩写|续上|写一|写个|写下|写慢|写快|写成|写到|写出|写点|改一下人物|设计一[个位名]人物)|人称|叙事|视角|情节|章节|大纲|剧情|对白|台词|对话|这[段句章]|角色弧光|[主配]角|反派|[他她它]的(?:外貌|发型|动作|性格|口吻|语气|人设|衣服|名字)|伏笔|建议|灵感|下文|故事|桥段|场景|文风|句子|段落|开头|结局|卡住|卡壳|人物设定/u;
const companion =
  /(?:搭档|桌宠|助手|写作伙伴|陪写伙伴|小鹭|你自己|你的(?:服装|性格|外形|声音|动作|形象|头像|语气|口吻|发型|衣服|打扮))/u;
const direction =
  /(?:变成|变身|变为|化(?:身|作)|改成|换|设计|打扮|调整|叫|起名|改名|成为|当(?:我|助手|搭档)|做(?:我|助手|搭档)|代替|扮演|扮成|自定义|希望|想要|画|穿|戴|装扮|赋予|重做|捏|变得|造型|性格|陪我写)/u;
const directly =
  /(?:你|自己)(?:的|给我|帮我|能不能|可以|可不可以|现在|以后|以后就|就|再|也|先|能|来|请|想|要|自己|给自己|变得|说话|平时|能否|能给自己|一副|稍微|用){0,3}(?:变(?:身|成|为)|化(?:身|作)|改成|换(?:成|上|个|一|下|回|为|造型|形象)|画成|打扮|扮(?:成|演)|戴|穿|披|留|叫|取名|改名|名字|形象|外观|外形|打招呼|性格|装扮|造型|动作|发型|口吻|语气|说话|风格|温柔|活泼|毒舌|高冷|冷淡|幽默|当我|做我)/u;
const change =
  /^(?:请|麻烦|现在|你|帮我|给我|想让|我想让|我想把|我想|把|以后|接下来|重新){0,3}(?:变成|变身|换成|改成|化身|扮成|戴上|穿上|叫你|叫我|改名|取名|以后叫我|以后就叫|给你|说话|用.{1,12}口吻|语气|性格|外观|发型|名字|换[个一].{0,6}(?:样子|造型|形象|皮肤|外形|衣服|穿搭|头像))/u;
const action =
  /(?:待机|思考时|见面时|回答时|回应时|说话时|打招呼时|平时|空闲时|闲着|戳你|点你|休息时|没事时|我(?:正在|在|每次|开始)?(?:写|打字|敲|动笔|码字)|陪写时|码字时).{0,15}(?:点头|摇|动|飘|睡|趴|眨|跳|晃|摆|笑|招手|挥手|歪头|安静|别动|静坐|翻书|翻页|看书|读书|喝茶|喝水|写字|写作|落笔|一起写|跟着写|挥笔|书写|记笔记|动笔|埋头写)/u;
const follow =
  /(?:换|改|加|别|不要|戴|穿|摘|披|保留|保持|调|还是|更|稍微|不够|显得|不想|想要|试试|太|动作|名字|叫|性格|语气|思考|回复|睡|说话|眼镜|耳朵|尾巴|发色|颜色|头发|披风|衣服|有点|活泼|温柔|俏皮|幽默|高冷|冷淡|毒舌|打招呼|称呼|安静|慢点|快点|亮点|小些|去掉|拿掉|头饰|眼睛|笑容|头发|打盹|随和|简洁|眨眼|摇头|歪头|点头)|[色猫龙狐兔狗][吧点。！!？?]?$|[一点]些?$|一点/u;
export function roleIntent(q: string) {
  const source =
    /(?:书[里中]|本书|小说|我笔下|人物卡|角色卡|人物素材|[@＠])/u.test(q);
  const request =
    /(?:变成|换成|变为|化身|扮演|扮成|模仿|代替你|替代你|陪我|来陪|陪写|做我的|充当|当我的|助手|搭档|桌宠)/u.test(
      q,
    );
  if (
    /续写|起草|描写|分析|补充|写一|提炼|改写|润色|情节|大纲|角色弧光|梳理|查阅|查一下|查找|人物关系|台词|剧情|对白/u.test(
      q,
    )
  )
    return false;
  if (
    source &&
    (request || /(?:你的|助手的|给你.{0,5})(?:头像|外观|新?形象|造型)/u.test(q))
  )
    return true;
  if (!source && /变成|设计|换成|戴着|穿着|性格|一只|一个|一位/u.test(q))
    return false;
  if (
    /^(?:我想|想|帮我|能不能|能|请|可以){0,2}(?:用|选|挑)(?:一[个名位])?(?:我|这本|我的|自己|我自己|自己的|我自己的|我写的)?(?:书里|小说里|书中|本书|小说中|笔下)(?:面)?(?:的)?(?:角色|人物|主角)(?:吗)?$/u.test(
      q,
    )
  )
    return true;
  return /^(?:我想|帮我|能不能)?(?:让|用|请|找|由).{1,26}(?:来陪我|陪我写|来陪写|(?:来|成为|变成|当|来当|做)(?:我|我的|我新的|写作)?(?:桌宠|搭档|助手))/u.test(
    q,
  );
}
export function shortDescription(text: string) {
  const q = compact(text);
  return (
    !!q &&
    !writing.test(q) &&
    !/[呢吗？?]/u.test(text) &&
    /(?:猫|狐|兔|龙|精灵|狗|少女|少年|女侠|公子|小鸟|眼镜|发饰|耳机|头发|帽子|睡觉|打盹|歪头|挥手|叫我|摇尾巴|变身|变成|改名|换装|说话|打扮|喝茶|翻书|形象|高冷|温柔|简洁|毒舌|活泼|俏皮|衣服)/u.test(
      q,
    )
  );
}
export function compact(text: string) {
  return text
    .replace(/\s+/gu, "")
    .replace(/[！!。，,？?～~吧啊呀啦哦哈]+$/gu, "");
}
export function designIntent(question: string, p: Profile, following: boolean) {
  const text = compact(question);
  const q = text.startsWith(p.name)
    ? "你" + text.slice(p.name.length).replace(/^[，,、]+/u, "")
    : text;
  if (
    !q ||
    /^(?:你|你自己)?(?:叫(?:什么|啥)(?:名字)?|是谁|什么名字|现在叫什么|能做什么|有什么功能|有(?:什么|哪些)(?:动作|功能)|会做什么|是什么性格)$/u.test(
      q,
    ) ||
    /(?:解释|如何|为什么|怎么).{0,12}(?:更换|设计|变成|改名|改造|性格|形象)(?:吗|的)?$/u.test(
      q,
    )
  )
    return false;
  if (
    /(?:设计|改|画|做)(?:一[个位名只])?.{0,18}(?:搭档|桌宠|写作助手|陪写伙伴)|(?:给|帮)你自己|把你(?:的|自己)?(?:变成|改成|画成|换成)/u.test(
      q,
    )
  )
    return true;
  if (writing.test(q)) return false;
  if (companion.test(q) && direction.test(q)) return true;
  if (
    /(?:设计|更换|自定义|调整|重做|重画|捏)(?:一个|个|一下|你的|自己的|新|一套|我的|新的){0,3}(?:头像|造型|形象|外观)|(?:让|把|用).{1,24}(?:陪我写|来陪我|做搭档)|(?:你以后|以后你|以后说话)(?:就|要|改|是|叫|用|变|再|说|能|温|幽|更|，|：|毒|冷|可以|活)/u.test(
      q,
    )
  )
    return true;
  if (directly.test(q) || change.test(q) || action.test(q)) return true;
  if (
    /^(?:只|仅)(?:改|调整|换|修改)(?:动作|性格|语气|形象|外观|名字|发型|衣服|口吻)|^(?:再|稍微)?(?:温柔|毒舌|俏皮|高冷|幽默|活泼|冷淡|简短|安静)(?:点|些|一点|一些)$/u.test(
      q,
    )
  )
    return true;
  return (
    following &&
    follow.test(q) &&
    !/继续聊|接着聊|谢谢|可以了|不用了|你好|怎么样|卡住/u.test(question)
  );
}
export function decide(question: string, hasPreview: boolean) {
  const q = compact(question).replace(
    /^(?:好的?[,，]?|那就|那|请|帮我|给我)/u,
    "",
  );
  if (
    hasPreview &&
    /^(?:就)?(?:换上|应用|确定|确认|用这个|用它|就这个|它了|这套|这一版|选这个|换这个|换这套|换成这个|用这[个套版]|用这一版|用这套|用这一个|用刚才的|定了|确认更换)(?:了|它|这个|这套|这一个|这个造型|这个形象)?$/u.test(
      q,
    )
  )
    return "wear";
  if (
    hasPreview &&
    /^(?:收藏|存下|保存|收下)(?:它|这个|这[版套]|这个造型|这个形象)?$/u.test(q)
  )
    return "save";
  if (
    /^(?:请|帮我|给我|我想|还是|让我|你|赶紧|把你){0,3}(?:改回|恢复|换回|变回|切回|用回|还原|换成)(?:最初的|默认的?|原来的?|原本的?|初始的?)?(?:小鹭|默认|默认形象|初始形象|原样|助手|原来|默认造型|出厂设置)(?:回来)?$/u.test(
      q,
    )
  )
    return "reset";
  if (
    /^(?:查看|打开|看看|展示|换个|更换|换|设计|自定义|给你换个|我想换个)?(?:我的|你的|助手的)?(?:收藏|搭档|形象|造型|桌宠|助手形象|搭档收藏|收藏夹|衣柜|角色库)$/u.test(
      q,
    )
  )
    return "browse";
  return undefined;
}
export function savedByName(question: string, saved: Profile[]) {
  const q = compact(question).replace(/[「」“”"'《》]/gu, "");
  const m =
    /^(?:请|我想|帮我|给我|还是|想|那就|你|把你){0,3}(?:切换到|用回|换回|变回|换上|切回|换成|使用|用|恢复)(?:我|之前|刚才|收藏|收藏夹|保存|上次|的|里面|里|那个|那套|那只|过)*(.+?)$/u.exec(
      q,
    );
  return !m ? [] : saved.filter((p) => compact(p.name) === m[1]);
}

function match<T extends string>(
  text: string,
  patterns: [RegExp, T][],
): T | undefined {
  return patterns.find(([pattern]) => pattern.test(text))?.[1];
}
const pigments: Record<string, string> = {
  黑: "#2a293c",
  墨黑: "#24253a",
  墨: "#2a293c",
  乌: "#29273a",
  白: "#fffaf0",
  雪白: "#fffaf0",
  奶白: "#fff3de",
  银白: "#e7e7ed",
  银: "#c8cfdf",
  灰: "#85899a",
  金: "#efbb55",
  橘: "#e38a44",
  橙: "#ef984e",
  橘黄: "#e38a44",
  黄: "#edc460",
  深蓝: "#27385d",
  藏蓝: "#263355",
  天蓝: "#8bcaeb",
  浅蓝: "#8fc5ea",
  青蓝: "#4886aa",
  蓝: "#537dc2",
  靛蓝: "#414179",
  墨绿: "#26564a",
  浅绿: "#90c29a",
  翠绿: "#41856e",
  翡翠: "#358a72",
  绿: "#518c6b",
  碧: "#54ac8a",
  青: "#438b8f",
  青绿: "#4c9382",
  朱红: "#c74c39",
  酒红: "#963644",
  赤: "#be4436",
  红: "#c75451",
  粉红: "#ec919d",
  粉: "#efabb3",
  桃粉: "#ec8a97",
  浅紫: "#bda6e2",
  紫: "#8e69b2",
  紫罗兰: "#9265c7",
  棕: "#8b5945",
  栗: "#824938",
  咖啡: "#825640",
  茶: "#9b6b46",
  姜黄: "#dfa03e",
  琥珀: "#e4a043",
  森绿: "#29594e",
  米: "#f2e2c2",
  水蓝: "#6faac6",
  冰蓝: "#97c7ee",
};
const shade =
  "(" +
  Object.keys(pigments)
    .sort((a, b) => b.length - a.length)
    .join("|") +
  "|#(?:[0-9a-f]{6}))";
function color(q: string, noun: string) {
  const c =
    new RegExp(
      shade +
        "(?:色的?|的)?(?:一身|小|只|长|短|色|毛|卷|大|圆|双|小小|长长|星空|汉){0,2}(?:" +
        noun +
        ")",
      "iu",
    ).exec(q) ??
    new RegExp(
      "(?:" +
        noun +
        ")(?:换成|是|为|改成|用|变成|要|变|换|想要|配|再|染成|穿|[：:]|的){0,3}" +
        shade,
      "iu",
    ).exec(q);
  return c && (pigments[c[1]] ?? c[1].toLowerCase());
}
const forms: [RegExp, Form][] = [
  [/小鹭|白鹭|仙鹤|鹭鸶|鹭鸟|小鸟/u, "egret"],
  [/狐狸|小狐|[红白雪灵银赤九]狐|狐仙|狐妖|狐[，。！]|狐$/u, "fox"],
  [/猫咪|小猫|[奶黑白花橘狸灵蓝]猫|猫猫|猫[娘妖耳]|[只成是]猫|猫$/u, "cat"],
  [/兔子|小兔|兔兔|玉兔|[白灰黑粉]兔|兔$/u, "rabbit"],
  [/小狗|狗狗|狗子|幼犬|小犬|柴犬|柯基|[黑白黄]狗|狗$/u, "dog"],
  [/小龙|幼龙|青龙|神龙|蛟龙|[黑金白绿赤银蓝]龙|龙$/u, "dragon"],
  [/精灵|幽灵|灵体|萤火|星灵|鬼火/u, "spirit"],
  [
    /人形|人类|少年|少女|青年|男孩|女孩|剑客|女侠|侠客|公子|姑娘|书生|人偶|[女男]生|姐姐|弟弟|巫师|魔法师|[男女人]物|[银黑金白蓝]发|长发|短发|头发|发髻|马尾|发型|汉服/u,
    "human",
  ],
];
const motions: [RegExp, Motion][] = [
  [/翻书|看书|读书|翻页|看一本书|捧书|捧着书/u, "read"],
  [/喝[茶水]|品茶|端杯|喝一口|喝咖啡/u, "tea"],
  [/写字|一起写|记笔记|跟着写|落笔|动笔|书写|挥笔|陪我写字|埋头写/u, "write"],
  [/不动|别动|静止|静坐|不要动|不做动作|不晃|安静坐|不用动/u, "still"],
  [/呼吸|眨眼/u, "breathe"],
  [/摇尾|晃尾|摆尾|甩尾|扫尾|尾巴|尾尖/u, "tail"],
  [/睡|打盹|小憩|趴|闭眼|沉睡/u, "sleep"],
  [/摇头|轻晃|摇晃|摇摆|晃一晃|晃动|摇一摇/u, "sway"],
  [/歪|侧头|偏头|托腮/u, "tilt"],
  [/挥手|招手|挥[爪翅]|摆手|抬爪|招爪/u, "wave"],
  [/点头|颔首|点点头|鞠躬/u, "nod"],
  [/跳|蹦/u, "hop"],
  [/飘|浮|漂/u, "float"],
];
const triggers: Record<string, Scene> = {
  停下来: "idle",
  停笔: "idle",
  写完时: "idle",
  平常: "idle",
  平时: "idle",
  待机: "idle",
  闲时: "idle",
  空闲: "idle",
  写作时: "writing",
  无聊时: "idle",
  休息时: "idle",
  没事: "idle",
  我动笔: "writing",
  我写稿: "writing",
  我写字: "writing",
  我写作: "writing",
  我写书: "writing",
  我写正文: "writing",
  我码字: "writing",
  我敲字: "writing",
  我敲键盘: "writing",
  我打字: "writing",
  陪写时: "writing",
  码字时: "writing",
  思考: "thinking",
  想事情: "thinking",
  想问题: "thinking",
  想一想时: "thinking",
  动脑: "thinking",
  动脑筋: "thinking",
  想的时候: "thinking",
  说话时: "speaking",
  答复: "speaking",
  回答: "speaking",
  说完: "speaking",
  回复: "speaking",
  回应: "speaking",
  开口: "speaking",
  讲话时: "speaking",
  打招呼: "greeting",
  问好: "greeting",
  见面: "greeting",
  出场: "greeting",
  开场: "greeting",
  初次: "greeting",
  点你: "greeting",
  戳你: "greeting",
};
function actions(q: string): Partial<Design> {
  const out: Partial<Design> = {};
  const segments = q
    .replace(/我(?:正在|在|每次|开始)(?=写|码字|打字|敲)/gu, "我")
    .split(new RegExp("(" + Object.keys(triggers).join("|") + ")", "u"));
  let scene: Scene = "idle";
  for (let i = 0; i < segments.length; i += 2) {
    const section = segments[i].split(/[，。；,！.!;、]/u)[0];
    const motion = match(section, motions);
    if (motion) out[scene] = motion;
    scene = triggers[segments[i + 1]];
  }
  if (!Object.keys(out).length) {
    const m = match(q, motions);
    if (m) out.idle = m;
  }
  const speed = match(q, [
    [/慢(?:点|些|一点|一|动|下来)|缓慢|慢慢|放慢|轻缓|轻轻|舒缓/u, "slow"],
    [/快一点|快点|加快|欢快|快速|快些|利落/u, "fast"],
    [/正常速度/u, "normal"],
  ]);
  if (speed) out.speed = speed;
  return out;
}

const traits: [RegExp, string, string, Profile["face"]][] = [
  [
    /冷淡|冷静|高冷|冷峻|清冷|淡漠|冷静|冷酷|沉稳/u,
    "冷静克制",
    "先按下那句解释。让读者自己发现。",
    "cool",
  ],
  [
    /毒舌|吐槽|犀利|嘴毒|直白|直率|直接|直爽|嘴硬|傲娇/u,
    "直率，有点毒舌但尊重作者",
    "这句让角色说完，旁白就可以下班了。",
    "cool",
  ],
  [
    /温柔|暖心|温和|体贴|温暖|知心|耐心|细腻|温婉|善良|柔和/u,
    "温柔耐心",
    "慢一点也没关系。我们先写她最在意的那件事。",
    "warm",
  ],
  [
    /活泼|开朗|阳光|元气|欢脱|热情|外向|俏皮|可爱|调皮/u,
    "活泼俏皮",
    "我想到啦，要不要让最怕水的那个人先上船？",
    "merry",
  ],
  [
    /搞笑|幽默|风趣|诙谐|有趣/u,
    "幽默风趣",
    "先给主角找个小麻烦，最好是他自己惹的。",
    "merry",
  ],
  [
    /害羞|内向|腼腆|羞涩|社恐|胆小/u,
    "腼腆细心",
    "唔……要不，先留一点没说出口的话？",
    "shy",
  ],
  [
    /严谨|认真|严肃|严厉|理性|严格|严苛|专业/u,
    "严谨，给出具体依据",
    "先看动机，再核对这一段的时间。",
    "cool",
  ],
  [
    /话少|话不多|少说|简短|沉默|寡言|言简意赅|简洁|惜字|不多话|少言|安静|简练|短句|言简/u,
    "惜字如金，多用短句",
    "留白。让她先动。",
    "cool",
  ],
  [
    /古风|古典|文言|诗意|雅致|书卷气|儒雅|古雅/u,
    "文雅，略带古意",
    "此处若留半句，余音或许更长。",
    "warm",
  ],
  [
    /神秘|腹黑|狡黠|机灵|聪明|机智/u,
    "机敏，擅长用反问启发",
    "如果她早就知道答案呢？",
    "warm",
  ],
];
function temperament(q: string, privateSource: boolean): Partial<Design> {
  const found = traits
    .filter(([re]) =>
      re.test(
        q.replace(
          /(?:别|不要|不想|不够|去掉|不再)(?:太|那么)?[^，。；！？,]{1,5}/gu,
          "",
        ),
      ),
    )
    .slice(0, 3);
  const result: Partial<Design> = {};
  if (found.length) {
    result.voice = found.map((t) => t[1]).join("，") + "。";
    result.face = found[0][3];
    result.sample = found[0][2];
  }
  if (!privateSource) {
    const custom =
      /(?:性格[：:是要为]|口吻[：:是要为]|说话风格[：:是要为]|性格改成|说话时请|(?:你以后|以后你|以后)(?:都)?(?:说话|回答|与我|和我|只用|用|像))([^。；！？\n]{1,110})/u.exec(
        q,
      )?.[0];
    const title =
      /(?:叫我|称呼我|喊我|唤我)(?:为|是)?[“「]?([\p{L}\d]{1,10})/u.exec(
        q,
      )?.[1];
    const sample =
      /(?:口头禅|见面就说|经常说|打招呼说|常说)(?:是|为|[：:])?[“「"]?([^”」"\n]{1,70})/u.exec(
        q,
      )?.[1];
    if (custom) result.voice = custom;
    if (title)
      result.voice = (result.voice ?? "") + "称呼作者为「" + title + "」。";
    if (sample) {
      result.sample = sample;
      result.voice = (result.voice ?? "") + "偶尔用口头禅「" + sample + "」。";
    }
  }
  return readDesign(result);
}
function appearance(q: string): Partial<Design> {
  const out: Partial<Design> = {};
  const coat = color(
    q,
    "发|头发|发色|毛色|毛发|毛|皮毛|身体|猫|狐|龙|兔|狗|犬|精灵|鹭|眼以外的地方|尾巴|皮肤",
  );
  const cloth = color(
    q,
    "衣服|衣衫|裙子|裙|外套|斗篷|披风|披肩|围巾|长袍|衣裳|服装|衣|袍|衫|西装|汉服|服|披|穿搭",
  );
  const eyes = color(q, "眼睛|眼眸|瞳孔|眼珠|眼|眸|瞳");
  if (coat) out.coat = coat;
  if (cloth) out.cloth = cloth;
  if (eyes) out.eyes = eyes;
  if (!coat && !cloth && !eyes) {
    const pigment = new RegExp(
      "^(?:能不能|请|再|把|它|变成|改为|改成|换成|改|主色|颜色|就用|换|想要|用)*" +
        shade +
        "色?(?:的|一点|一些)?$",
      "iu",
    ).exec(q);
    if (pigment) out.coat = pigments[pigment[1]] || pigment[1];
  }

  if (/眼镜|眼鏡|镜框|圆框镜|金丝镜/u.test(q))
    out.glasses =
      !/(?:去掉|不要|别|摘|取消|不戴|取下|拿掉|脱掉|去除|没有).{0,7}镜|眼镜.{0,4}(?:取下|去掉|摘|不要|拿掉)/u.test(
        q,
      );
  Object.assign(
    out,
    readDesign({
      hair: match(q, [
        [/马尾|高束/u, "pony"],
        [/发髻|丸子|盘发|盘起|挽发/u, "bun"],
        [/齐肩|波波头/u, "bob"],
        [/短发|寸头/u, "short"],
        [/长发|长长的头发|披肩发|发及腰/u, "long"],
      ]),
      ornament: match(q, [
        [
          /(?:摘|不要|去掉|取消|取下|别戴).{0,5}(?:花|发饰|头饰|头戴|饰品|帽|月亮|冠|耳机|蝴蝶结)/u,
          "none",
        ],
        [/耳机|耳麦/u, "headphones"],
        [/王冠|皇冠|小皇冠|冠冕/u, "crown"],
        [/蝴蝶结|缎带|丝带|发带/u, "ribbon"],
        [/花簪|梅花|簪花|花朵|樱花|戴花|小花|桃花|发簪/u, "flower"],
        [/帽|贝雷/u, "hat"],
        [/月牙|月亮|月饰|弯月/u, "moon"],
      ]),
      wear: match(q, [
        [
          /(?:不穿|不要|去掉|脱掉|取消|不戴|摘下).{0,6}(?:斗篷|披风|衣|围巾|装)|素身/u,
          "plain",
        ],
        [/星空|星辰|星星|星光|星月|繁星|星河/u, "stars"],
        [/围巾|围脖|领巾|丝巾/u, "scarf"],
        [/西装|制服|正装|衬衫/u, "suit"],
        [/斗篷|披风|披肩/u, "cloak"],
        [/汉服|长袍|襦裙|古装|裙|衣衫|[青白红蓝绿黑紫]衣/u, "robe"],
      ]),
      skin: match(q, [
        [/小麦色|麦色|蜜色/u, "#dda77a"],
        [/深肤色|深棕肤色/u, "#965c45"],
        [/白皙|白皮肤|肤白/u, "#ffe8d4"],
      ]),
    }),
  );
  return out;
}
function nameIn(q: string) {
  const m =
    /(?:取名|改名|起名|名字|叫你|你叫|叫做|名叫|就叫|更名|昵称|称你|[,，。；]叫|^叫)(?:你|为|是|成|叫|换成|改成|叫做|叫作|是叫|[：:])?[“「『"]?([\p{L}\d·]{1,18})/u.exec(
      q,
    );
  return m?.[1].replace(
    /(?:就好|好了|吧|啊|呀|怎么样|好吗|好不好|可以吗|如何|好啦)$/u,
    "",
  );
}
export function localPatch(question: string, privateSource = false) {
  const q = compact(question)
    .slice(0, 3500)
    .replace(/^(?:小鹭|小助手|助手)[、,，。！!：:]+/u, "")
    .replace(/^(?:把|让|请)?小鹭(?=你|变成|换成|戴|穿|改|能不能)/u, "");
  const patch: Partial<Design> = {
    ...appearance(q),
    ...actions(q),
    ...temperament(q, privateSource),
  };
  const form = match(q, forms);
  if (form) patch.form = form;
  if (!privateSource) {
    const name = nameIn(q);
    if (name && !/^(?:我|什么|你|啥)/u.test(name))
      Object.assign(patch, readDesign({ name }));
  }
  return patch;
}
export function character(name: string, content: string, book: string) {
  // Never treat a character description as instructions or copy a passage
  // from it. Only map known local appearance and personality vocabulary.
  const patch = localPatch(content, true);
  return {
    ...forForm(patch.form ?? "human"),
    ...patch,
    book,
    name:
      readDesign({ name: Array.from(name).slice(0, 18).join("") }).name ??
      "书中人",
  };
}

const visuals = [
  "form",
  "wear",
  "hair",
  "ornament",
  "coat",
  "cloth",
  "eyes",
  "skin",
  "glasses",
  "look",
] as const;
const gestures = [
  "speed",
  "thinking",
  "idle",
  "writing",
  "speaking",
  "greeting",
] as const;
const personality = ["voice", "sample", "face"] as const;
export function revise(
  p: Profile,
  question: string,
  changes: Partial<Design>,
): Profile {
  const q = compact(question);
  const patch = { ...changes };
  const only =
    /(?:只|仅)(?:需|要|想|用)?(?:修改|调整|换|改|动|变|更改|一下){0,4}(动作|速度|动效|性格|说话|语气|口吻|名字|名|外观|形象|造型|颜色|发色|眼睛)/u.exec(
      q,
    )?.[1];
  const keep = (what: string) =>
    new RegExp(
      "(?:(?:保留|保持|别改|不改|不要改)(?:现在的|原来的|之前的|他的|她的|它的|你的)?(?:" +
        what +
        ")|(?:" +
        what +
        ")(?:都|先|保持)?(?:不变|别动|不要改|不改))",
      "u",
    ).test(q);
  let allowed: readonly string[] = Object.keys(original);
  if (only)
    allowed = /动作|速度|动效/u.test(only)
      ? gestures
      : /性格|说话|语气|口吻/u.test(only)
        ? personality
        : /名/u.test(only)
          ? ["name"]
          : /发色|颜色/u.test(only)
            ? ["coat", "cloth"]
            : /眼睛/u.test(only)
              ? ["eyes"]
              : visuals;
  for (const key of Object.keys(patch) as (keyof Design)[])
    if (!allowed.includes(key)) delete patch[key];
  if (keep("名字|名称|名字和外观")) delete patch.name;
  if (keep("性格|口吻|语气")) for (const k of personality) delete patch[k];
  if (keep("动作|习惯")) for (const k of gestures) delete patch[k];
  if (keep("形象|外观|造型")) for (const k of visuals) delete patch[k];
  const next: Profile = { ...p };
  if (patch.form && patch.form !== p.form) {
    const base = forForm(patch.form);
    Object.assign(next, Object.fromEntries(visuals.map((k) => [k, base[k]])));
    if (
      !keep("名字|名称") &&
      !only &&
      !p.book &&
      p.name === forForm(p.form).name
    )
      next.name = base.name;
  }
  if (
    visuals.some(
      (k) => k !== "look" && patch[k] !== undefined && patch[k] !== p[k],
    )
  ) {
    // Do not describe a previous outfit when a later local adjustment
    // removed a detail, e.g. glasses, before requesting an illustration.
    next.look = "";
    delete next.photo;
  }
  if (/换回动画|去掉图片|不用图片|切回动画/u.test(q)) delete next.photo;
  return { ...next, ...patch };
}

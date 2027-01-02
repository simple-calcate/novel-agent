# 模块、接口与界面

## 启动阶段

[Keel](../framework/README.md) 是独立 Rust 库，默认只依赖 `semver`。砚舟启用可选的 `rpc` 功能。[写作模块](../crates/engine/src/modules.rs)分四组注册作品和正文、记录和发布、全文检索、小鹭助手。[应用注册器](../crates/engine/src/registry.rs)负责读取受限的扩展文件、检查素材和模板、给跨语句读取提供一致的 SQLite 快照。

[依赖图](../framework/src/graph.rs)首先检查标识、API、语义化版本、授权、选择的实现、依赖与环。多个模块同时可用时选择标识字典序靠前者。遇到环会给出实际路径。整张图通过后才按序执行安装函数，按提供方和 Rust 类型注入服务，检测接口和贡献项冲突。[接口层](../framework/src/rpc.rs)按类型复用 Schema，生成确定顺序的装配指纹。指纹覆盖清单、导出名、贡献内容、接口结构及当前选择的实现，用于比较计划，无法证明实现代码的来源或可信性。

[引擎](../crates/engine/src/lib.rs)持有可替换的只读计划。原生调用方可用 `Engine::bind::<I, O>` 预先绑定，随后直接传递 Rust 类型，整个批次借用引擎。HTTP 请求按名称查找处理函数，从 JSON 字节直接解码为入参。Tauri 使用已解码的 JSON 值。两种传输共用 `Host::dispatch`，业务结果直接编码进响应缓冲区。输入格式、作品版本和权限仍逐次核对。详见[实测方法与限制](keel.md)。

[原生宿主](../crates/desktop/src/lib.rs)在创建窗口之前注册引擎状态和更新任务。第一次访问书房时，由工作线程完成装配和数据库初始化。`OnceLock` 让并发到达的首批请求共享同一个宿主，避免 WebView 加载得快时向尚未注册的状态发送命令。

采用进程内模块化架构，Windows、Linux 和安卓通过 Tauri IPC 调 Rust，应用本身不启动 HTTP 服务。可选的网页宿主只监听回环地址。正文输入由 CodeMirror 处理，React 订阅界面状态和统计量，Rust 处理增量编辑、事务、索引、回放与导出。相同的起始稿和有序操作可重复还原文稿。用户输入、时钟、磁盘和并发顺序仍在运行时产生。

## 增加模块

1. 先执行 `npm run serve -- check examples/extensions` 检查[伏笔示例](../examples/extensions/foreshadow.json)。该命令只检查清单并打印报告。
2. 将示例文件复制到书房目录的 `extensions/` 下。在当前源码构建的应用里打开「设置 → 模块与接口」，点「重新加载扩展」，可见「伏笔与回收」。在稿纸上输入 `+伏笔提纲` 并按 Tab，可插入四行注释。素材面板中也会出现「伏笔」类别。
3. 外部格式为普通 JSON 文件，单个文件最大 256 KiB，模块标识以 `ext.` 开头。允许的能力是 `cards.contribute` 和 `snippets.contribute`。撤下文件后，已有的卡片仍可读取。
4. 可执行模块走可信 Rust 源码和重新构建流程。运行 `cargo run --locked -p yanzhou-engine --example reading_time`，查看[反序注册服务和消费者的例子](../crates/engine/examples/reading_time.rs)。在 `builtins()` 注册自有模块后，执行 `npm run generate` 同步前端类型。注册器校验声明与授权，可信原生代码拥有进程本身的权限。

## 运行中切换模块

在桌面「设置 → 模块与接口」或安卓「设置 → 模块」展开「全文检索」，选择「自适应」或「逐章扫描」。默认的自适应策略在长篇查询满足条件时预筛候选章节。逐章扫描省去候选集合。书房的 `library.search` 和小鹭的 `assistant.search` 在装配时选定同一策略。两者各自的结果数量、排序和随文思路授权规则保持不变。

也可以手工将[模块配置](../examples/modules.json)放在书房目录下，与 `studio.sqlite3` 同级，点「重新加载扩展」。`{"search":"scan"}` 选择逐章扫描。空对象或没有配置文件时使用默认实现。未知实现、重复键、符号链接、非普通文件和超出 256 KiB 的配置都会被拒绝。运行 `npm run serve -- check examples/extensions examples/modules.json` 可以离线检查组合。

[替换过程](../crates/engine/src/assembly.rs)分为以下几步。

1. 发起切换的窗口先完成输入法组合并保存当前稿件。宿主取得计划快照及对应的代际凭据。构建新依赖图、读取文件、准备配置临时文件和比较接口结构时不占用引擎互斥锁。
2. 切换预编译实现时，调用方必须给出看到的计划指纹。宿主验证该模块的可选项、磁盘配置及扩展是否已改变，避免把其他修改一起保存。写入仅针对本书房的 `modules.json`。在独占引擎访问期间，再核对代际和磁盘状态，加非阻塞文件锁并替换配置。外部编辑器不受应用间的协作锁约束。
3. 在两次完整请求之间发布新计划并替换派生的素材分类。旧版、异书房的候选和改变请求或响应结构的候选均不能生效。任何前置校验失败都保留运行中的旧计划。用户撤下扩展后，原有卡片仍可读。
4. [界面宿主](../web/src/host/studio.ts)更新模板和分类，保留编辑器实例、光标与撤销历史。支持 BroadcastChannel 的同源窗口收到通知后，向自己的宿主重新读取计划。消息中没有文稿或可执行内容。

如果外部配置在冷启动时就有错误，修复后可点「重新检查」，也可明确选择「仅本次使用内置模块」。这会保留原文件，在同一个书房中继续写作。修复后点「重新加载扩展」结束临时模式。数据库错误无法使用这一入口绕过。

## 小鹭的本书插件

[Keel 插件模块](../framework/src/plugins.rs)提供受限 Rust 的解析、测试和执行。[砚舟宿主](../crates/engine/src/plugins.rs)负责作品、连接、权限、数量与持久化。[对话适配器](../web/src/plugins/assistant/plugins/session.ts)只向已授权的单个任务开放制作工具。更新要先读回当前版本，同一条模型回复中的并列调用不能互相授权。

- `assistant.pluginTest` 通过 `Binder::task` 在事务内捕获基线，释放宿主锁后再编译运行。只测试时无票据。普通测试成功后暂存已验证对象，最多 4 个，凭据 5 分钟失效。停用、删除、切换组装计划和退出均会阻止旧候选覆盖新版本。
- `assistant.pluginPublish` 只接受本次实例签发的一次性凭据，提交时在立即事务内再次核对作品、连接和修订号。删除时还会更新作品的删除标记，阻止其他窗口的旧新建请求重新创建已经删掉的工具。回退走相同的复测和提交步骤。
- `assistant.pluginRun` 先核对当前修订、启用状态与调用方，再释放宿主锁运行。每个工作区最多预热 8 个版本，并发构建上限为 2。[迁移 8](../crates/engine/src/migration_8.sql)只持久化规则和元数据。进程重启后首次调用会重新验证，永不从数据库加载可执行文件。
- [模型传输层](../crates/assistant/src/transport.rs)在普通和流式响应里都核对允许的工具名。模型只持有 `keel_<id>` 等工具参数，不能指定宿主的书号、连接、版本或停笔权限。模型可见的计算结果也受当前文稿授权约束。

## 替换界面

[镜湖](../web/src/views/lake/manifest.ts)、[山水书房](../web/src/views/studio/manifest.ts)和[素笺](../web/src/views/folio/manifest.ts)是三个独立注册的前端。[镜湖书房](../web/src/views/lake/LakeView.tsx)负责封面、环绕入口、最近作品和导航，[镜湖稿纸](../web/src/views/lake/LakeWriter.tsx)负责写作工具与正文的布局。三者复用宿主的保存队列、编辑状态、助手和数据接口。可以在[实操录像](images/lake-demo.mp4)里看到写作中使用的入口如何变化。

**新增整套界面。** 在 `web/src/views/<标识>/manifest.ts` 默认导出一个 [Presentation](../web/src/host/views.ts)。例如，先建立 `web/src/views/shore/manifest.ts`，把下面的 `load` 指向同目录中的 `Shore.tsx`。

```ts
import { writingMethods, type Presentation } from "../../host/views";

export default {
  id: "shore",
  priority: 20,
  catalog: "sidebar",
  timeline: "list",
  name: "水岸",
  description: "自定义写作界面",
  api: 1,
  requires: writingMethods,
  load: () => import("./Shore"),
} satisfies Presentation;
```

在同一目录创建 `Shore.tsx`。下面的例子用自定义的极简书房替换首页，稿纸和其他页面复用山水书房。可以继续将它们替换成自己的实现。

```tsx
import { type Props, useStudio } from "../../host/studio";
import StudioView from "../studio/StudioView";

export default function Shore({ studio }: Props) {
  const { page } = useStudio(studio);
  if (page !== "library") return <StudioView studio={studio} />;
  const book = studio.deskBook();
  const write = () => book ? studio.open(book.id) : studio.blank();
  return (
    <main style={{ height: "100%", display: "grid", placeContent: "center", gap: 22 }}>
      <h1>{book?.details.title ?? "未命名"}</h1>
      <button className="btn primary" onClick={() => void write()}>接着写</button>
      <button className="link" onClick={() => studio.switchView()}>切回上一套界面</button>
    </main>
  );
}
```

重新构建后，在「设置 → 界面方案」选「水岸」。自定义界面的「接着写」会打开当前作品。「切回上一套界面」会恢复之前的布局。

- [发现清单](../web/src/host/discovery.ts)在构建时打包上述目录。启动时校验唯一标识、协议、依赖接口、加载函数和可选的设置组件。校验后并行加载各个实现，按清单顺序校验入口、浮层、助手和按键处理器。不同的加载速度不会改变选择和错误报告顺序。运行 `npm run build` 可验证类型和打包。桌面程序需要重新构建才能带上新增的前端。清单引用的程序代码应当可信。
- 新书房按 `priority` 从高到低选择，默认值为 0，并列时按标识升序。已有偏好优先。内置的镜湖、山水书房、素笺分别为 100、50、10。`catalog` 可选 `sidebar` 或 `drawer`，窄屏统一使用抽屉。`timeline` 用 `list` 或 `split` 选择轨迹列表和宽屏分栏。
- 复用内置写作流程的界面可以直接声明 `writingMethods`。只读入口可按需声明，宿主至少需要 `book.list`。宿主按接口判断成长统计和默认助手是否可用，助手的接口可由不同名称的模块提供。缺少助手接口时，用户仍能打开作品和保存稿件。
- [统一命令入口](../web/src/host/actions.ts)接受 `execute(studio, "catalog")` 等调用。触控操作传入第三个参数 `"touch"`，输入法组词期间会提示先选定文字。自动专注模式通过 `data-writing` 识别可隐藏的 `toolbar`、`sidebar`、`status`、`companion` 和 `hint`。自定义界面不必复用镜湖的类名。
- **自定义入口和浮层。** 清单可带 `Options` 组件，接收同一份 `{studio}`。只有当前界面的设置会显示。[镜湖的实现](../web/src/views/lake/Options.tsx)把已注册的素材类别、轨迹、发布映射到四个位置，选择重复项目时交换旧位置。偏好中的类别不存在时回退到可用项。渲染模块还可导出 `Overlay`、`Companion` 和 `shortcut` 接管浮层、助手外观与快捷键。
- **控制切换。** 用 `useStudio(studio)` 订阅状态，调用 `studio.switchView("shore")` 指定目标，或用 `studio.switchView()` 在最近两套界面之间往返。可在根元素读取 `data-interface` 区分各套样式。挂载 [TextSurface](../web/src/editor/Writer.tsx) 或调用 `studio.buffer.attach(element)`，卸载时执行其清理函数。切换时宿主收尾输入法组合并分隔撤销历史，已装配界面能直接使用同一个编辑器状态。

### 从镜湖进入稿纸

鼠标移入「写正文」或按钮获得焦点时，镜湖预先加载编辑器代码。原生端和触屏还会在书房入场结束后利用浏览器空闲时间准备。这个过程不读取章节、不建立编辑器或保存队列，也不生成创作记录。

点「写正文」或按 Enter 时，[转场控制](../web/src/views/lake/useOpening.ts)保留当前封面和菜单。读章成功后，真实编辑器在下层接收焦点，原来的书房退出键盘导航和辅助功能树。两侧通过固定的弧形遮罩和位移展开，[宽屏](images/lake-opening.mp4)约 620 毫秒，[手机竖屏](images/lake-opening-mobile.mp4)约 535 毫秒。标有 `data-book-anchor` 的助手在起点、终点各测量一次，跟随书页移动到稿纸旁。

触屏上，软键盘弹出会缩短 WebView。转场期间的书房沿用点击时的高度，封面、弧线和菜单按书房容器排版。稿纸独立适应键盘上方的可用空间，平板上也能保持原来的展开方向。[安卓窗口](../crates/desktop/android/MainActivity.kt)跟随系统输入法动画更新内边距，结束时重新核对最终尺寸。启动和系统栏只需知道上次的明暗模式，进入工作区后以该工作区的实际偏好为准。

输入、滚动、点按、转屏、调整桌面窗口或切到后台会收起两层书房。系统选择减少动态效果时跳过动画，读章失败会留在原来的作品上。自动续写、从搜索结果跳转和换界面不会触发书房转场。[浏览器回归](../tests/opening.spec.ts)检查弧线遮罩、实际位移、焦点和编辑器实例，覆盖短横屏、竖屏、软键盘弹出、输入中断和失败重试。

## 请求接口

执行 `npm run serve -- schema` 打印 35 个模块方法的接口定义，也可从「设置 → 模块与接口」导出。前端[业务类型](../web/src/host/protocol.ts)由 Rust 生成。[宿主系统接口](../web/src/host/bridge.ts)另行声明。除了 `system.select`，其他系统接口只接收空对象。网页服务运行时可以在本机调用。

```sh
curl -fsS -H 'Content-Type: application/json' -H 'x-yanzhou: 1' \
  -d '{}' http://127.0.0.1:4318/api/v1/system.boot
```

| 分组 | 方法 |
| --- | --- |
| 系统 | system.boot、system.schema、system.reload、system.select、system.recover |
| 作品 | book.list、book.desk、book.create、book.open、book.snapshot、book.restore、book.trash、book.erase |
| 内容 | chapter.read、manuscript.commit、manuscript.notes、card.list、library.search |
| 轨迹 | history.record、history.clear、history.list、history.replay、history.inspect、history.passage、history.export |
| 交稿 | publication.prepare、publication.list、publication.mark |
| 成长 | growth.summary、growth.day、growth.configure |
| 助手 | assistant.tools、assistant.search、assistant.followups、assistant.remember、assistant.topics、assistant.recall、assistant.lookup、assistant.checkpoint |
| 训练 | training.preview |

`system.select` 接收 `{"fingerprint":"当前装配指纹","module":"search","variant":"scan"}`，显式传 `"variant":null` 恢复默认。选择、重载和临时恢复都返回与 `system.boot` 相同的书房和计划。临时模式另含 `builtinOnly: true`。选择失败若返回 `stale`，请先重新加载扩展以核对变化。

网页宿主供本机开发与集成使用。同机程序可以调用它，请保持回环绑定。文件导出单独使用 `POST /api/v1/files/export`，请求包括 `id`、`revision`、`format`、`includeCards`，提取样本还可提供 `options`。`activities` 导出按段和工具整理的轨迹，`jsonl` 导出离线工具需要的原始事件。两者的 `includeCards` 同时控制随文思路和素材。格式支持 `txt`、`md`、`json`、`activities`、`jsonl` 和 `samples`。桌面端使用系统文件对话框。安卓通过[系统文件选择器](https://developer.android.com/training/data-storage/shared/documents-files)获取指定文件的写入许可，在私有目录生成完整的临时稿，再写入选定的内容 URI。三者共用[同一份导出器](../crates/engine/src/output.rs)，在一次读取事务里核对版本并生成文件。

### 原生窗口和键盘

[原生入口](../crates/desktop/src/lib.rs)只向主稿纸提供文稿和模型命令。桌面端额外注册悬浮伴侣，安卓端仅在应用内显示助手。[安卓窗口](../crates/desktop/android/MainActivity.kt)合并系统栏、刘海与软键盘占用的空间。横竖屏切换后，将光标所在行滚入可视区域。系统返回键按当前层级关闭菜单、对话、侧栏或回到书房。

[编辑器](../web/src/editor/buffer.ts)同时适配普通输入事件和 Android WebView 的 EditContext。拼音组词期间暂停小结和自动核对，组词结束后合并为一次上屏操作。实时编辑器和通读界面都使用宿主注入的样式随机值加载 CodeMirror 样式。

## 从打开软件到一次提交

1. 启动时先检查本机待确认的草稿，未保存正文优先恢复。新书房进入镜湖，已有偏好按原设置启动。开启「启动时接着写」或主动进入稿纸时，若没有可续写的作品，只在内存里准备空白稿纸。第一次提交携带 `firstPage`，在同一事务内建立作品、可选的轨迹起点和第一批操作。仅仅打开、聚焦或离开空白稿纸不会产生作品。
2. [编辑器](../web/src/editor/buffer.ts)按段更新字数和[注释索引](../web/src/editor/notation.ts)。打开作品时异步读取 `manuscript.notes`，当前章始终以编辑器内容为准。[引用](../web/src/editor/references.ts)在可见区域匹配名称。人物、大纲、世界观和时间线可以直接声明在思路中，[跨章索引](../web/src/editor/referenceIndex.ts)将本章实时内容和其他章节、素材分开处理，同名时优先本章，名称重叠时优先最长匹配。目录的大纲数量随本章增减更新。
3. 编辑器把差异写入本机[待确认队列](../web/src/host/queue.ts)。通常每 420 ms 左右合批一次。SQLite 的事务同时写入受影响章节、版本、已开启的轨迹和重试回执。当前章输入无需等待这一轮请求。修改冲突时保留未同步稿件供恢复。
4. 界面按需挂载可见目录行，纯正文预览使用独立的只读编辑器。预览中的每一段保留原稿起始位置。双击一句话能回到原稿对应字符，普通退出则保留原有选区。界面切换时沿用宿主的编辑器与保存队列。

[切章逻辑](../web/src/host/manuscript.ts)在确认 `visit` 回执后沿用原目录，按回执版本只读目标章。在同一 SQLite 读取事务中核对作品、版本和章节归属。目录增删、移动和结构变更仍从引擎读取最新目录。回执丢失时用同一请求编号重试，读章前发生并发修改时提示重新打开。

[搜索](../crates/engine/src/search.rs)先按作品、素材和作者的章节顺序收集结果。书房最多 60 条，助手限当前作品的指定版本，最多 12 段。长篇的稀疏查询先筛选候选章节编号，再按目录顺序核对正文。未允许助手读取思路时，隐藏行及行尾批注不能进入结果，也不占助手的名额。批量建书和单章新增共用标题、正文校验与字数统计，整本导入时直接使用原文字符串。

[搜索窗口](../web/src/shared/SearchDialog.tsx)等输入法选定文字后再查。连续输入时等待 140 毫秒，按回车可立即查询或等待正在执行的同一次查询。关键词改变或关闭窗口会使旧结果和跳转失效。[回归测试](../tests/search.spec.ts)覆盖乱序应答、失败重试、输入法和横屏键盘。

## 发布和版本核对

[交稿模块](../crates/engine/src/publication.rs)通过 `publication.prepare` 核对版本，生成过滤随文思路的标题、正文、字数和内容摘要。预览、复制与单章 TXT 使用相同数据。摘要由带长度的章名及正文计算，能区分同章不同排版。排版变化时，界面只允许复制最新核对完成的一份。

`publication.list` 读取作品的本机记录。`publication.mark` 在立即事务中检查既有记录的令牌，写入时还会重新生成交稿正文并核对版本和摘要。版本 4 的[记录表](../crates/engine/src/migration_4.sql)通过外键绑定章节，按平台分别更新。网页端使用隔离的新标签页，桌面端只接受来自主窗口的 `open_portal`，校验 HTTPS 地址后交给系统浏览器。两端均不代用户提交书稿。详见[交稿说明](publishing.md)。

## 写作过程、成长与模型

[操作索引](../crates/engine/src/activity.rs)在提交事件的同一事务中生成。相邻编辑仅在作品、记录段、会话、章节、段号和工具一致时合并。打开素材并立即阅读某条大纲可以合成一次查阅。`history.list` 的 `flow`、`writing`、`thinking`、`research`、`assistance` 过滤器走索引，逐次校对走原事件。`first` 保持分组身份，`seq` 指向可回放的终点。列表打开后继续写同一段，旧链接会解析到这段最新的终点。数据库升级到第 3 版时从原始记录重建索引，原文、旧事件和版本保持不变。镜湖的宽屏轨迹通过 `history.passage` 读取当时的上下文。每次返回至多 5 段正文与对应的素材片段，每段至多 520 个字符。完整历史稿需要另行打开。

[成长计数](../crates/engine/src/growth.rs)按本地日期和作品记总量，可在关闭轨迹时独立工作。保存回执到达后延迟刷新摘要，历史日期点开时才查分书明细。`book.desk` 只取近期操作、已保存素材和当前章的末尾片段，避免为填充书房展示区而传输整部作品。书房由[宿主](../web/src/host/studio.ts)挑选两部近作，记住位置关闭时按作品更新时间回退。

[小鹭插件](../crates/assistant/src/lib.rs)提供可枚举工具。`assistant.tools` 和 `assistant.search` 通过装配器注册，模型传输走独立异步命令，等待模型时不占用写作引擎锁。桌面端调用 `assistant_chat`、`assistant_stream`、`assistant_portrait` 和 `assistant_cancel`，网页宿主通过 `POST /api/v1/assistant/chat`、`POST /api/v1/assistant/stream`、`POST /api/v1/assistant/portrait` 和 `POST /api/v1/assistant/cancel` 提供同样的能力。工具在本轮允许的列表中才可用，前端再次按书稿和分享范围核对。读操作沿用原有书稿接口，提议先进入草稿，作者采纳后才走既有编辑队列。模型返回结果不会因装配计划相同而确定，实际采纳的编辑仍可回放。参见[接入与权限](assistant.md)。

[主对话](../web/src/plugins/assistant/agents/coordinator.ts)管理提问、规划、子对话和汇总。优先用[本机规则](../web/src/plugins/assistant/agents/plan.ts)分工，可请求模型给出至多三项的受限计划。协调与子任务各有执行名额。每个子任务有独立的查阅结果、提案和取消信号。引导会使旧的执行失效，串行任务只交接前一步的公开结果。可选的[流式传输](../crates/assistant/src/transport/stream.rs)在 Rust 端限长解析 SSE，桌面走通道，网页走逐行 JSON，工具参数在完整校验前不会执行。

[上下文和检索](assistant-context.md)说明了主对话与子任务怎样交接、如何按主模型和子模型各自的 token 窗口、消息与字节边界整理旧问答、素材版本如何核对，以及怎样在不扩大发送范围的前提下选择停笔证据。

[话题状态](../web/src/plugins/assistant/topics/book.ts)由每本书自己的实例管理。[版本 6](../crates/engine/src/migration_6.sql)保存本书的话题、问答、摘要、待办分工和版本号。[版本 7](../crates/engine/src/migration_7.sql)为作者摘记增加倒排索引。引擎注册 `assistant.topics`、`assistant.recall`、`assistant.lookup` 和 `assistant.checkpoint`，由最后一项在单个事务内提交话题、轮次、检索词和当前指针。同一请求丢失回执时可安全重试。`assistant_measure` 在独立线程池本机计数，`assistant_limits` 只在用户主动查询时连接已配置的模型服务。网页对应 `POST /api/v1/assistant/measure` 和 `POST /api/v1/assistant/limits`。

[跟进清单](../crates/engine/src/followups.rs)通过 `assistant.followups` 和 `assistant.remember` 读取与提交。数据库[版本 5](../crates/engine/src/migration_5.sql)按作品保存清单，用独立的版本号检测并发冲突，永久删除随作品级联清理。清单不进入稿件编辑队列，也不暴露为模型可调用的工具。

[写作节奏](../web/src/editor/rhythm.ts)从同一个编辑器接收已提交的变更。只在状态切换时通知界面，每秒走动的数字由局部组件刷新。宿主在根节点提供 `data-quiet` 和 `data-keep`，内置前端只改透明度，避免重排稿纸。[段落统计](../web/src/editor/passage.ts)用 CodeMirror 变更映射维护手写区间，停笔时才分析本次正文。离开一章只留区间和计数，离开作品清空。[助手显示指令](../web/src/plugins/assistant/rhythm.ts)只在主对话解析作者直接提交的消息，匹配白名单后调用同一套偏好设置。

[停笔检查](../web/src/plugins/assistant/follow/pause.ts)在本次对话单独授权，接收编辑器的写入通知。空闲后才比较前后可见正文，等待保存、可见性和可用的子任务名额。检查只发一轮无工具的独立请求。[结果验证](../web/src/plugins/assistant/follow/review.ts)将事项编号映射回本机记录，校验引文和冲突依据。新线索只写入待确认的标题和来源信息。作者继续输入时丢弃旧结果。

[搭档设计](../web/src/plugins/assistant/portrait/designer.ts)在对话入口区分写作、试装和本机操作。形象设计复用文字模型，单独发出没有工具、写作历史或读稿权限的请求。模型只提供[造型字段](../web/src/plugins/assistant/portrait/profile.ts)，前端校验枚举值、颜色与文字长度，用预先实现的矢量部件组合动作。绘图使用同一服务的独立接口，仅读取返回的 `b64_json` 并生成本机缩略图，不跟随图片链接。书中人通过当前作品的人物卡和随文定义提取，作品标识由本机指定。收藏与当前搭档按书房存放，书中人的造型另按作品区分。试装、收藏和换上不进入编辑队列。

[桌面悬浮窗](../crates/desktop/src/companion.rs)使用单独的 `egret.html` 入口，按需创建。普通命令限定在 `main` 窗口。悬浮窗通过 `companion_control` 控制自己的展开、收起、拖动和关闭，也可请求提问、停止、换上或回到稿纸。[主窗口](../web/src/plugins/assistant/Desktop.ts)向小窗推送书名、模型名、授权摘要、当前搭档与动作、本次对话、正在处理的任务、造型预览和建议数量。窗口接入时[同步完整问答](../web/src/plugins/assistant/transcript.ts)，随后只发送有变化的条目。会话和序号用于拒绝迟到的旧消息，更新不连续时小窗请求完整同步。它检查会话、分享范围和界面状态后才受理提问。换上或追改旧造型时，小窗只能指定本次对话里已有的预览编号，主窗口核对后取回对应造型。密钥、未提交的建议修改、编辑队列和采纳操作都留在主窗口。改变授权时，小窗的旧操作失效，阅读位置与输入保留。切换作品、重设模型或新建对话会更新对话标识，同时清空小窗旧消息与输入。

在独立 Linux 测试桌面上设置 `YANZHOU_TEST_FLOAT=1` 运行 [原生测试](../scripts/native-smoke.mjs)，会启动本机模拟服务，核对主窗口最小化时的问答、悬浮窗访问限制、追改旧造型、生成插画、两窗同步、返回时的原草稿和退出行为。另设 `YANZHOU_TEST_CLIPBOARD=1` 可以测试系统剪贴板。

## 性能复测

```sh
YZ_BATCHES=6000 cargo run --release --locked -p yanzhou-engine --example workload
YZ_BATCHES=6000 YZ_MIXED=1 cargo run --release --locked -p yanzhou-engine --example workload
npm run bench:ui -- 10000
```

[引擎测试](../crates/engine/examples/workload.rs)在项目所在磁盘创建临时数据库，100 章共 100 万字基础正文。将 24,000 次输入集中在一个长段内，分 6,000 批逐批落盘。混合稿还在每章加入正文引句、人物、大纲和普通思路，提取时打开思路选项。下面是本机各运行一次的结果，计时不含 WebView、渲染和前端合批等待。

| 测试稿件 | 每批中位耗时 | P95 | P99 | 回放并生成全稿 | 按段预览 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 纯正文 | 2.06 ms | 4.61 ms | 5.83 ms | 16 ms | 401 ms |
| 混合稿 | 2.11 ms | 4.44 ms | 5.32 ms | 17 ms | 670 ms |

两次回放结果均与当前快照逐项相等。按段预览从起始稿重新核对每次输入，只生成一条含 24,000 次修改的候选。混合稿的测试还核对了原稿第 4 段对应正文第 2 段，人物注释没有进入正文上下文。实际耗时随稿件结构、硬件和磁盘负载而变化。

[前端测试](../scripts/bench-ui.mjs)需要 Playwright Chromium。运行 `npm run bench:ui -- 10000` 会启动 release 网页宿主，在临时书房创建 10,000 章、100 万字基础正文，每章另有一行人物注释和一句收尾。用同一台机器、同一份脚本分别跑三次，测试时启用减少动态效果。下表取三轮结果的中位数。

| 操作 | 改动前 | 改动后 |
| --- | ---: | ---: |
| 浏览器导航、打开镜湖、点写正文至编辑器可见 | 387 ms | 309 ms |
| 返回书房后再次打开作品 | 63 ms | 65 ms |
| 在最后两章来回切换 6 次的耗时中位数 | 47.2 ms | 15.05 ms |
| 切章时 API 返回的解码后总字节数 | 939,678 | 445 |
| 连续输入 30 字的单次输入命令中位数 | 1.76 ms | 1.83 ms |
| 输入命令的第 95 百分位数 | 3.84 ms | 4.17 ms |
| 首次按下交稿快捷键至预览正文可见 | 324.4 ms | 43.4 ms |

服务已启动后开始计时。切章和交稿在页面内从点击或最后一个按键的事件时间戳计到目标元素出现并完成布局，未包含屏幕绘制。单次输入命令包含浏览器自动化开销。重开和输入的数值有波动，改进主要在切章和首次交稿。脚本核对纯正文并回到书房读回末章全文，确保 30 字全部保存。稿纸和长篇交稿共用[按需渲染的章节目录](../web/src/shared/ChapterWindow.tsx)，本次各挂载 24 行和 20 行。硬件、负载和稿件会影响结果。

追加 `--history` 参数可以检查长对话，例如 `npm run bench:ui -- 5000 --history`。浏览器在本机模拟回复，不使用真实模型。在 5、50、155 轮对话后各模拟 40 次输入，记录从触发输入到读取布局的耗时，不含屏幕绘制。收起再点头像后，脚本核对全部提问的内容和顺序、回答数量与未发出的文字，并输出重开耗时。

运行 `npm run bench:ui -- --history-memory` 可检查跨章聊天的内存占用。脚本生成 32 章共 3,696,748 个 UTF-16 单元，每章问一次「只聊聊」，不选文或授权读稿。第 2、10、20、32 轮及开启新对话后各让 Chromium 回收两次垃圾，采集 JavaScript 堆用量。开始新对话前先验证仍能查看全部 32 条回答。

[markPlace](../web/src/plugins/assistant/context.ts) 以弱引用表标识原稿版本，保留书、章、位置与必要的选区，避免每次提问都长久持有整章编辑器文档。用同一台机器交替对比前后版本三次，第 2 到第 32 轮的堆用量增幅中位数从 9.91 MiB 降至 3.36 MiB。这个约 66% 的降幅只描述这段操作带来的额外脚本内存。完整进程、已授权的长选区和真实模型回复另有开销。

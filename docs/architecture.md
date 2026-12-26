# 模块、接口与界面

## 启动阶段

[注册器](../crates/engine/src/registry.rs) 先收集所有清单，检查 API 主版本、语义化版本依赖、标识、授权和环。拓扑排序在多个模块均可用时选择标识字典序靠前者。图验证通过后才按序执行安装函数。此时解析带类型的服务，检测接口和贡献项冲突，生成 JSON Schema 和装配指纹。校验失败时不会启用半套模块。修复清单后可在错误页重新检查。

[运行时](../crates/engine/src/lib.rs) 对外只读地暴露已装配计划。每次请求仍要查找绑定的处理函数、校验输入和当前版本。指纹覆盖清单、贡献内容和接口结构，用于比较两次装配。它无法证明实现代码的来源或可信性。

采用进程内模块化架构，桌面端通过 Tauri IPC 调 Rust，不监听 TCP。可选的网页宿主只监听回环地址。正文输入由 CodeMirror 处理，React 订阅界面状态和统计量，Rust 处理增量编辑、事务、索引、回放与导出。相同的起始稿和有序操作可重复还原文稿。用户输入、时钟、磁盘和并发顺序仍在运行时产生。

## 增加模块

1. 先执行 `npm run serve -- check examples/extensions` 检查[伏笔示例](../examples/extensions/foreshadow.json)。该命令只检查清单并打印报告。
2. 将示例文件复制到书房目录的 `extensions/` 下，重启程序。打开「设置 → 模块与接口」可见「伏笔与回收」。在稿纸上输入 `+伏笔提纲` 并按 Tab，可插入四行注释。素材面板中也会出现「伏笔」类别。
3. 外部格式为普通 JSON 文件，单个文件最大 256 KiB，模块标识以 `ext.` 开头。允许的能力是 `cards.contribute` 和 `snippets.contribute`。撤下文件后，已有的卡片仍可读取。
4. 可执行模块走可信 Rust 源码和重新构建流程。运行 `cargo run --locked -p yanzhou-engine --example reading_time`，查看[反序注册服务和消费者的例子](../crates/engine/examples/reading_time.rs)。在 `builtins()` 注册自有模块后，执行 `npm run generate` 同步前端类型。注册器校验声明与授权，可信原生代码拥有进程本身的权限。

## 替换界面

在 `web/src/views/<标识>/manifest.ts` 提供一个 [Presentation](../web/src/host/views.ts)。参考[山水书房](../web/src/views/studio/manifest.ts)和[素笺](../web/src/views/folio/manifest.ts)。清单声明唯一 id、名称、描述、api、所需方法名和 load。前端启动时先检查清单，再以稳定次序加载实现。每个实现默认导出接收 `{studio}` 的 React 根组件，可另导出 `Overlay`、`Companion` 和 `shortcut` 接管浮层、助手外观与快捷键。两套内置界面共用助手，切换时保留对话。

通过 `useStudio(studio)` 订阅状态，使用 `studio.switchView(id)` 切换。挂载 [TextSurface](../web/src/editor/Writer.tsx) 或调用 `studio.buffer.attach(element)`，卸载时执行返回的清理函数。切换过程中沿用宿主持有的编辑器和队列。新增渲染器需构建，已装配的界面可以在写作中即时切换。

## 请求接口

执行 `npm run serve -- schema` 打印 25 个模块方法的接口定义，也可从「本地就绪」导出。前端[类型声明](../web/src/host/protocol.ts)由 Rust 生成。另有两个只接收空对象的系统方法。网页服务运行时可以在本机调用，例如下列命令。

```sh
curl -fsS -H 'Content-Type: application/json' -H 'x-yanzhou: 1' \
  -d '{}' http://127.0.0.1:4318/api/v1/system.boot
```

| 分组 | 方法 |
| --- | --- |
| 系统 | system.boot、system.schema |
| 作品 | book.list、book.desk、book.create、book.open、book.snapshot、book.restore、book.trash、book.erase |
| 内容 | chapter.read、manuscript.commit、manuscript.notes、card.list、library.search |
| 轨迹 | history.record、history.clear、history.list、history.replay、history.inspect、history.export |
| 成长 | growth.summary、growth.day、growth.configure |
| 助手 | assistant.tools、assistant.search |
| 训练 | training.preview |

网页宿主供本机开发与集成使用。同机程序可以调用它，请保持回环绑定。文件导出单独使用 `POST /api/v1/files/export`，请求包括 `id`、`revision`、`format`、`includeCards`，提取样本还可提供 `options`。`activities` 导出按段和工具整理的轨迹，`jsonl` 导出离线工具需要的原始事件。两者的 `includeCards` 同时控制随文思路和素材。格式支持 `txt`、`md`、`json`、`activities`、`jsonl` 和 `samples`。桌面端使用系统文件对话框。两条路径共用[同一份导出器](../crates/engine/src/output.rs)，在一次读取事务里核对版本并生成文件。

## 从打开软件到一次提交

1. 启动时先检查本机待确认的草稿，再按偏好恢复上次的作品。未保存正文需要优先恢复。没有可续写的作品时，只在内存里准备空白稿纸。第一次提交携带 `firstPage`，在同一事务内建立作品、可选的轨迹起点和第一批操作。仅仅打开、聚焦或离开空白稿纸不会产生作品。
2. [编辑器](../web/src/editor/buffer.ts)按段更新字数和[注释索引](../web/src/editor/notation.ts)。打开作品时异步读取 `manuscript.notes`，当前章始终以编辑器内容为准。[引用](../web/src/editor/references.ts)在可见区域匹配名称。人物、大纲、世界观和时间线可以直接声明在思路中，索引只保存指向原文的位置。
3. 编辑器把差异写入本机[待确认队列](../web/src/host/queue.ts)。通常每 420 ms 左右合批一次。SQLite 的事务同时写入受影响章节、版本、已开启的轨迹和重试回执。当前章输入无需等待这一轮请求。修改冲突时保留未同步稿件供恢复。
4. 界面按需挂载可见目录行，纯正文预览使用独立的只读编辑器。预览中的每一段保留原稿起始位置。双击一句话能回到原稿对应字符，普通退出则保留原有选区。界面切换时沿用宿主的编辑器与保存队列。

## 写作过程、成长与模型

[操作索引](../crates/engine/src/activity.rs)在提交事件的同一事务中生成。相邻编辑仅在作品、记录段、会话、章节、段号和工具一致时合并。打开素材并立即阅读某条大纲可以合成一次查阅。`history.list` 的 `flow`、`writing`、`thinking`、`research`、`assistance` 过滤器走索引，逐次校对走原事件。`first` 保持分组身份，`seq` 指向可回放的终点。列表打开后继续写同一段，旧链接会解析到这段最新的终点。数据库升级到第 3 版时从原始记录重建索引，原文、旧事件和版本保持不变。

[成长计数](../crates/engine/src/growth.rs)按本地日期和作品记总量，可在关闭轨迹时独立工作。保存回执到达后延迟刷新摘要，历史日期点开时才查分书明细。`book.desk` 只取近期操作、已保存素材和当前章的末尾片段，避免为填充书房展示区而传输整部作品。书房由[宿主](../web/src/host/studio.ts)挑选两部近作，记住位置关闭时按作品更新时间回退。

[小鹭插件](../crates/assistant/src/lib.rs)提供可枚举工具。`assistant.tools` 和 `assistant.search` 通过装配器注册，模型传输走独立异步命令，等待模型时不占用写作引擎锁。桌面端调用 `assistant_chat` 和 `assistant_cancel`，网页宿主通过 `POST /api/v1/assistant/chat` 和 `POST /api/v1/assistant/cancel` 提供同样的能力。工具在本轮允许的列表中才可用，前端再次按书稿和分享范围核对。读操作沿用原有书稿接口，提议先进入草稿，作者采纳后才走既有编辑队列。模型返回结果不会因装配计划相同而确定，实际采纳的编辑仍可回放。参见[接入与权限](assistant.md)。

[桌面悬浮窗](../crates/desktop/src/companion.rs)使用单独的 `egret.html` 入口，按需创建。普通命令限定在 `main` 窗口。悬浮窗通过 `companion_control` 控制自己的展开、收起、拖动和关闭，也可请求提问、停止或回到稿纸。[主窗口](../web/src/plugins/assistant/Desktop.ts)只向小窗推送书名、模型名、授权摘要、最近五轮对话和建议数量等展示数据。它检查会话、分享范围和界面状态后才受理提问。密钥、未提交的建议修改、编辑队列和采纳操作都留在主窗口。切换作品、重新配置服务和改变授权会更新会话标记。

在独立 Linux 测试桌面上设置 `YANZHOU_TEST_FLOAT=1` 运行 [原生测试](../scripts/native-smoke.mjs)，会启动本机模拟服务，核对主窗口最小化时的问答、悬浮窗访问限制、返回时的原草稿和退出行为。另设 `YANZHOU_TEST_CLIPBOARD=1` 可以测试系统剪贴板。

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

[前端测试](../scripts/bench-ui.mjs)需要 Playwright Chromium。它使用 release 网页宿主和临时书房，创建 10,000 章、100 万字基础正文，每章另有一行人物注释和一句收尾。一次实测从导航到编辑器可见为 285 ms，书房再次打开作品为 106 ms，目录渲染 25 行。连续输入 30 字，输入命令的中位耗时 1.92 ms，P95 为 2.93 ms。返回书房后读回末章全文核对一致。该计时从本地服务已启动后开始，输入命令耗时也不代表屏幕完成绘制所需的时间。不同硬件和稿件会有差异。

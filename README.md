# 砚舟

给中文长篇作者的本地写作软件。打开书房，按回车从上次落笔处接着写。随手记下的思路跟着原段走，通读和交稿时只看故事。

![镜湖书房，左侧是当前作品和湖上月色，右侧的写正文居中](docs/images/library.png)

[看 39 秒实操](docs/images/lake-demo.mp4) · [自定义书房](docs/images/switch.png) · [写完一章准备发布](docs/publishing.md)

## 开始写

[下载砚舟 Beta 3](https://github.com/simple-calcate/novel-agent/releases/tag/v0.1.2-beta.3) · [所有版本](https://github.com/simple-calcate/novel-agent/releases)

在发布页按设备选择下面的文件，可用同页的 `SHA256SUMS.txt` 核对下载。自行打包的文件和对应的 `.sha256` 在 `target/release/`。

| 设备 | 打开方式 | 预览 |
| --- | --- | --- |
| [Windows x64](docs/windows.md) | 运行 `yanzhou-windows-x64-setup.exe`，或完整解压 `yanzhou-windows-x64.zip` 后打开 `yanzhou.exe` | [停笔后的稿纸](docs/images/windows.png) |
| [Android 14+ · ARM64](docs/android.md) | 将 `yanzhou-android.apk` 传到手机并安装，常用动作在「设置 → 触控」更换 | [手机上的停笔小结](docs/images/android-pause.png) |
| [Linux x86_64](docs/linux.md) | 解压 `yanzhou-linux-x86_64.tar.gz` 后运行 `./yanzhou`。本项目内可直接运行 `./target/release/yanzhou` | [动笔和停笔实录](docs/images/rhythm.mp4) |

**Beta 3 的安卓包仅支持 ARM64。** 只支持 x86_64 的设备请保留 [Beta 2](https://github.com/simple-calcate/novel-agent/releases/tag/v0.1.1-beta.2)，先导出作品再换机。

Windows 预览版未做发行签名，安装向导会在缺少 WebView2 时引导联网安装。安卓使用本地预览签名。换设备时可通过「导出 → JSON 作品备份」和「导入文稿」另存原稿、思路与素材。两端不会自动同步。

**检查新版**　从 Beta 1 升级需手动安装一次，安卓请保留原应用，直接覆盖安装。自 Beta 2 起，客户端默认每天向 GitHub 检查一次，在[「设置 → 关于」](docs/images/android-about.png)提示。后台下载需要单独开启，安装前由作者确认。详见[更新、校验和备份](docs/updates.md)。

新书房默认打开[「镜湖」](docs/images/opening.png)。**按 Enter 或点「写正文」**，有近作时回到上次的章和光标，没有作品时打开空白稿纸。直接输入，书名和章名可以以后再改。没落笔就离开，不会留下空书。

[宽屏实录](docs/images/lake-opening.mp4)里，封面沿金色弧线向左移，右边的入口向右展开，露出上次停笔的那一段。[手机竖屏实录](docs/images/lake-opening-mobile.mp4)展示了上下展开的效果。稿纸出现就能打字，输入、点按和滚动都会让转场立即结束。系统开启「减少动态效果」时直接进入稿纸。

左侧展示当前作品。点书名改书名和简介，没填简介时会尝试显示最近章节的正文片段。左下角能换到另一部近作，其他作品和示例收在「全部作品」。想直接进稿纸，在「设置 → 写作偏好」打开「启动时接着写」。

### 换成自己的书房

- **换整套界面**　升级会保留已有偏好。在「山水书房」点左下角「切换界面」可直接进入「镜湖」。也可以在「设置 → 界面方案」指定「镜湖」「山水书房」或「素笺」。之后点双层图标，在最近两套界面间往返。宽屏写作时也能切，保留当前选区、未保存的文字和撤销历史。
- **换常用入口**　在「镜湖」右上角打开[设置](docs/images/switch.png)，试着将「左下」改成「章节发布」。四个方向可以自由选用已装配的素材类别、轨迹和发布，重复选择会交换两个位置。正中始终留给「写正文」。
- **换题图**　点封面底部的图片按钮，选择本机的 JPG、PNG 或 WebP 图片，最大 8 MiB、3,200 万像素。每部作品单独设置，可随时恢复。题图存放在当前设备的浏览器或 WebView 数据中。
- **自己开发前端**　参考[界面注册与切换](docs/architecture.md#替换界面)。新界面需要构建后才能出现在列表中。

## 一边写，一边想

![随文写下人物、大纲与时间线](docs/images/writing.png)

1. 先写「码头上的钟停在五点十七分」，在段尾按 **Enter**，下一段自动是思路。用左侧一条细线和墨绿色区分，无需手敲前缀。
2. 写「先别让她拆信」。按 **Enter** 可以继续想，写「@林芷：在外地修钟，听得出秒针漏走的那一拍」。
3. 按 **Shift + Enter** 写下一段正文。若当前思路还是空的，原地切回正文。段中按回车可拆开原句，后半句保留原来类型。
4. 想一口气写正文，在「设置 → 写作偏好 → 回车换段」选「接着写」。用 **Ctrl + J** 在本段下补思路，点底栏「正文／思路」或按 **Ctrl + /** 转换现有段落。

手机上，点键盘上方的「续正文」相当于 Shift + Enter。切到「接着写」后，同一位置会变成「写思路」。

在「设置 → 快捷键」点要修改的键位，直接按新组合。退格清除，Esc 取消，冲突时会提示正在使用它的功能。

| 想做的事 | 默认按键 |
| --- | --- |
| 引用人物、大纲、世界观、时间线、素材与模板 | Alt + 1、2、3、4、5 |
| 看素材、看轨迹、回到查阅前的落笔处 | Alt + M、Alt + H、Alt + ← |
| 找小鹭讨论 | Alt + A |
| 通读纯正文、专注写作、退出 | Ctrl + Shift + P、Ctrl + Shift + F、Esc |
| 写下一章、自定新章标题、另取空白稿纸 | Ctrl + Enter、Ctrl + Alt + N、Ctrl + Shift + N |
| 搜索书房、查找与替换本章、切换目录 | Ctrl + K、Ctrl + F、Alt + C |
| 准备发布、立即保存 | Ctrl + Alt + P、Ctrl + S |

- **在原段旁补充设定**　选中正文里的「林芷」，按 Alt + 1，在下方直接补「@林芷：…」。原句不动。也可以在思路中用 `#` 记大纲，`&` 记设定，`~` 记时间线，`+` 调出素材和模板。带名字的思路用冒号隔开名字和说明。
- **随手查阅**　输入标识或用快捷键[查找候选](docs/images/lookup.png)。Tab 接受第一项，用方向键选中后也可按回车。光标停在带虚线的名字上看资料，Ctrl 点击看出处。侧栏会自动汇总[随文思路](docs/images/notes.png)和[故事时间线](docs/images/events.png)。时间线按章节和段落排列。
- **找回某一句**　按 Ctrl + K 搜索书房。输入关键词，按回车直接打开首条结果，也可以用 ↑↓ 选择。中文输入法选词时不会打开书。换词、继续组词或关闭搜索都会取消上一次的跳转。
- **选词查出处**　选中「林芷」按 Alt + M，[素材搜索](docs/images/keyboard.png)会带入选词。也可以直接输入关键词。此时按 Alt + 1 到 4 筛选人物、大纲、世界观、时间线，Alt + 5 查看全部。用 ↑↓ 选中，Enter 查看，Esc 收起。跳到注释后按 Alt + ← 回原句继续写，选区也会还原。这些按键跟随个人设置。
- **通读**　在纯正文上双击想改的句子，回到原稿相应位置。普通编辑模式下复制会带上选中的思路文字。交稿时用「发布」中的「复制正文」或下载本章 TXT。
- **撤销与重做**　同一作品内缓存最近六章的编辑状态，合计最多一百万个 UTF-16 代码单元。离开作品或重启会清空撤销历史。

## 动笔与停笔

[看一段实际写作](docs/images/rhythm.mp4) · [停笔时的稿纸](docs/images/rhythm.png)

动笔后，工具栏和助手会淡出。移动鼠标、轻点稿纸或按 Esc 就能找回来。句末、换段后歇 8 秒，句中歇 15 秒，稿纸的留白里会出现一叶小船。长章写满一页时，小结收进栏位。点小结查看落笔、停笔和累计休息的时间。再敲一个字就回到写作。

在「设置 → 写作偏好」选择动笔和停笔时显示的内容。也可以按 Alt + A 说「写的时候只留字数，休息时只看人物和时间」「再加上对白」「撤销刚才的设置」。这些指令在本机处理，详见[写作助手](docs/assistant.md#调整稿纸上的信息)。

## 回到那次创作

[创作轨迹](docs/images/flow.png)把同一段的连续输入合并。写完一段去查「渡口重逢」，随后回到原句，会看到「写正文」「查阅大纲 · 渡口重逢」「回到落笔处」。在镜湖宽屏界面，点一条轨迹或按上下键，右边会突出显示当时的原段和附近几行。点「回到这段」继续修改，或[查看完整版本](docs/images/replay.png)并另存为新章。需要逐次校对时再选「原始编辑差异」。

在书房点「成长」打开[成长记录](docs/images/growth.png)，可设每天的字数目标。点近 7 天或 30 天的曲线和月历，查看那天写过的作品和各自的字数，点作品回到稿纸。按本地日期累计输入的非空白正文字符，含标点，删除不倒扣。思路、粘贴、模板、助手直接插入和示例不计入。手动逐字重写会再次累计。可独立暂停或清除统计。

## 小鹭写作助手

[看 40 秒实操，分工、记伏笔和停笔核对](docs/images/assistant-follow.mp4) · [写作助手使用说明](docs/assistant.md) · [每次能看到什么，哪些设定会保留](docs/assistant-context.md)

按 **Alt + A**，说「分别梳理人物和时间线」。小鹭会把工作分给子对话。可以一边写一边补充「人物这边，信先别拆」，也能问「现在做到哪了」。从开始到采纳，稿纸始终留给你。

**让小鹭自己做工具。** 在已保存的作品里，连接支持工具调用的模型，说「帮我写个插件，统计“仿佛”出现的次数，标记重复出现的行号」。小鹭编写 Rust 规则并测试，启用后同一轮就能调用。只想先看结果，就在要求里加上「只测试」。在[创作跟进 → 本书插件](docs/assistant.md#本书插件)里可以试用、回退或开启停笔时在本机运行。

收起小鹭，再点头像或按 Alt + A，[接着上次的位置读](docs/assistant.md#收起后接着聊)。[看 25 秒收起和重开实录](docs/images/assistant-history.mp4)。主窗口和桌面小窗都能翻看本次完整问答。

**说回一条旧线索。** [看 29 秒实录，铜铃和账本分开聊](docs/images/assistant-topic-return.mp4)。 先聊「沈霜在青桐渡失踪」，再问北城的税案，之后说「回到青桐渡，铜铃是谁留下的？」小鹭会从本书未结束的话题里找回对应的讨论。点头像旁的话题名可以切换、看原文、结束或删除话题。重启后，等你说「继续」才会接着做没完成的分工。

本书的写作问答、摘记和未完成分工默认保存在本机。可在「设置 → 写作助手 → 话题记忆与上下文窗口」关闭。这里也能填入或读取主模型和子模型各自的窗口。接近上限时，本机整理旧问答，为最近的原话和回复留出空间。详见[话题、用量和隐私](docs/assistant-context.md)。

在作品里说「记住，下一章让阿禾在渡口出场」。这件事跟着书走，重开仍在，到了下一章就能看到提醒。只记事可以离线使用。连接模型后，点对话顶栏的 **创作跟进 → 停笔检查**，核对本次会分享的内容，选择检查一次或开启本次对话的自动检查。小鹭会在停笔后核对情节、约定和设定。点建议中的原句能回到原文，是否落实由你确认。

[看 46 秒实操，黑猫阿墨和书中人林芷来陪写](docs/images/companion-demo.mp4)

按 **Alt + A**，直接说「变成一只戴眼镜的黑猫，叫你阿墨。我打字时你也跟着写，思考时翻书，平时喝茶」。在回复里试动作，继续说「只改性格，温柔一点」，最后回复「就用这个」。点头像可看收藏、导入自己的画稿，或说「请书里的林芷来陪写」。[形象预览与使用说明](docs/assistant.md#从一句话开始)

[小鹭](docs/images/assistant.png)停在应用窗口里，能拖动。专注和通读时会收起。选中正文点击「问小鹭」，或在大纲、人物等页开始讨论。入口只预填问题，可以先改再发。

写到一半想留下建议，点「写在段下」即可把大纲、人物或设定放进[原段下的思路](docs/images/adopted.png)里，原句和选区不变。普通答复也可用「使用这段文字 → 随文思路」，改好再落笔。直接采纳的内容在轨迹里标明来自助手，整次操作可以一次撤销。

在桌面版，点对话顶栏的图钉，把[小鹭放到桌面](docs/images/desktop-pet.png)。主窗口最小化后也可以继续问。点「回稿纸查看建议」就能回到对应草稿，改了一半的内容也会保留。退出砚舟时桌宠一起关闭。

在「设置 → 写作助手」填写兼容 Chat Completions 的服务地址、模型名及所需的密钥。本地服务可用回环 HTTP 地址，远程服务需 HTTPS。没有内置模型。密钥只在当前窗口内存里使用，重开后需重新填写。模型不支持工具时可关闭「工具调用」。

默认发送问题、同一话题的相关记录及搭档的名字、口吻和示例。分享选文、查阅素材、读章节、包含随文思路和参考关联跟进各自授权。更改范围后，旧话题须手动接回才能再次使用。服务方可以看到发给它的内容。草稿由你确认后才写入。详见[接入方式、权限和写入规则](docs/assistant.md)。

## 发到起点、番茄或其他网站

写完一章按 **Ctrl + Alt + P**，或点稿纸右上角「发布」。在[交稿预览](docs/images/publish.png)里选章节，核对排版、字数与章名。长篇可筛选本平台的待发章节。复制章名和纯正文，打开作家后台完成发布，再回砚舟记录进度。砚舟按作品、章节和平台分别记录进度，输出有变动会提醒复核。不会替作者登录、上传或定时发送。见[发布流程与平台说明](docs/publishing.md)。

## 导出和备份

从写作页右上角「更多写作选项」进入「导出」。重要稿件请在其他位置另做备份。

| 文件 | 保留的内容 |
| --- | --- |
| TXT、Markdown | 书名、章名和正文，自动排除随文思路 |
| JSON 作品备份 | 原稿、思路和素材。重新导入时另存为新作 |
| JSONL 创作轨迹 | 按段和工具整理的活动。默认排除思路、查阅、助手活动和摘录 |
| JSONL 原始编辑记录 | 回放和 `yz-data` 的输入。含起始稿、增量修改与操作，默认隐去当时属于思路和素材的内容 |
| JSONL 训练候选 | 在本机[预览](docs/images/training.png)同一段的合并改稿，也可选逐次编辑。附带思路、查阅资料名称和位置都需主动选择。无法用于恢复整部作品 |

原创新稿默认记录轨迹，可在写作偏好中关闭。已有作品在底栏单独暂停。示例与导入稿默认关闭。**旧稿和已删除的文字仍可能在记录里。** 本地书房和导出文件均为明文。见[数据边界与离线工具](docs/data.md)。

## 数据位置

Linux 默认使用 `$XDG_DATA_HOME/studio.yanzhou.writer`，未设置时为 `~/.local/share/studio.yanzhou.writer`。Windows 使用 `%APPDATA%\studio.yanzhou.writer`。网页开发版默认使用项目内的 `.local/web`。以上环境可在启动前用 `YANZHOU_HOME` 指定书房目录。数据库名为 `studio.sqlite3`。完整备份书房时先退出所有使用它的进程，再复制整个目录。

安卓书房保存在应用私有目录。卸载、清除应用数据或换机前，请[先导出再读回核对](docs/android.md#从手机带到电脑)。作品备份不含创作轨迹、跟进事项、发布进度、成长记录和本机偏好。

编辑过程中，WebView 或浏览器会在本机暂存待确认的操作，确认后清除。若出现保存冲突，请先导出当前章草稿和未同步操作。不要同时在多个窗口修改同一部作品。

**升级前请先备份。** 桌面端请退出使用同一书房的所有窗口，复制整个书房目录留底。安卓请先[导出作品并核对](docs/android.md#从手机带到电脑)，保留原应用并覆盖安装。Beta 3 首次打开旧书房时会在事务中将数据库升级到版本 8，新增按作品保存的本书插件。旧版无法打开升级后的书房。

## 从源码运行

需要 Rust 1.91 或以上版本、兼容 Vite 8 的 Node.js 和 npm。建议 Node.js 22.12+。桌面端还需要 Tauri 的系统依赖，Linux 使用 GTK 3、WebKitGTK 4.1、图形会话和文件选择器。

```sh
npm ci
npm run desktop
```

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 同时运行 Rust 本地服务与前端开发服务器 |
| `npm run build && npm run serve` | 本机网页，默认 http://127.0.0.1:4318 |
| `npm run package` | 构建桌面可执行文件，资源嵌入二进制 |
| `npm run package:linux` | 打包本机架构的桌面程序、离线工具、扩展示例与[简明用法](docs/linux.md)，输出到 `target/release/` |
| `npm run package:windows` | 生成 Windows x64 简体中文安装程序、解压版和校验文件。加 `-- --zip-only` 只打解压版 |
| `npm run package:android` | 初始化 Android 工程并生成[本地签名的 ARM64 APK](docs/android.md#从源码打包) |
| `npm run contributors` | 用 GitHub CLI 刷新贡献者名单、本地头像和本文末尾的贡献者区 |
| `npm run release:prepare` 和 `npm run release:verify` | [在本地生成和验证更新清单](docs/updates.md#准备发布)，不会自动上传 |
| `cargo build --release --locked -p yanzhou-engine --bin yz-data` | 构建离线数据工具 |
| `npm run check` | 检查接口生成结果、类型、构建、格式、单元测试、Rust 工作区测试和 Clippy |
| `npx playwright install chromium` 然后 `npm run test:e2e` | 在隔离临时书房中测试真实操作 |
| `npm run test:native` | Linux 桌面构建后，在具备 WebKitWebDriver 的测试显示器上测试原生进程 |
| `YANZHOU_TEST_FLOAT=1 YANZHOU_TEST_CLIPBOARD=1 npm run test:native` | 在独立 Linux 测试桌面上额外验证两个窗口、最小化、退出和系统剪贴板，会改动该桌面的剪贴板 |
| `YANZHOU_TEST_IDLE=1 npm run test:native` | 另用原生时钟实测 30 秒停笔，检查建议、焦点和原稿，可同时开启上面的两个选项 |
| `npm run check:framework` | 分别检查独立框架的默认功能与可选 RPC 功能 |
| `npm run package:framework` | [在工作区外验证 Keel](docs/keel.md#把框架带到另一个项目)，生成可直接引用的源码 ZIP、Cargo 包和校验文件 |
| `npm run bench:game` | 对比直接调用、预编译规则与自定义参数，复核不同帧间隔下的完整模拟结果 |
| `npm run bench:runtime` | 测量装配、打开千章作品和读章，可通过 `-- 旧版可执行文件路径` 交替对比 |
| `npm run bench:ui -- 5000` | 用 Chromium 与临时书房测试 5,000 章的启动、切章、连续输入与交稿预览，读回保存结果 |
| `npm run bench:ui -- 5000 --history` | 追加 155 轮模拟问答，测输入耗时和重开速度，逐条核对问题并检查回答数量和未发草稿 |

Windows 上打包需安装 [Tauri 的 Windows 构建依赖](https://v2.tauri.app/start/prerequisites/)、MSVC x64 Rust 目标和 PowerShell。也可在 Linux 上交叉打包，需 `x86_64-pc-windows-gnu` Rust 目标、MinGW-w64、7-Zip 和带插件的 NSIS。首次安装程序构建会获取打包依赖，详见 [Tauri 的 Windows 安装程序说明](https://v2.tauri.app/distribute/windows-installer/)。

## 继续开发

- [Keel 原生模块框架](framework/README.md) · [游戏循环示例](framework/examples/arena.rs) · [性能验证](docs/keel.md)
- [模块、接口和整套界面替换](docs/architecture.md)
- [从写作轨迹得到可审核的训练候选数据](docs/data.md)
- [界面插画、字体与生成提示词](docs/artwork.md)
- [可直接试用的 JSON 扩展](examples/extensions/foreshadow.json) 与 [可运行的 Rust 模块](crates/engine/examples/reading_time.rs)

界面截图来自临时书房，使用演示稿件、字数和本机模拟模型。软件没有训练或捆绑大语言模型。Linux 在 X11 和 Wayland 下验证。Windows x64 在隔离的 Wine 环境中使用 WebView2 和测试专用的软件渲染参数验证。当前安卓源码仅打包 ARM64，在 Android 16 的 16 KiB 内存页模拟器上通过 ARM 转译试写。仍需在原生 Windows、首次安装 WebView2 的环境和 ARM64 手机复测。

## 项目贡献者

<!-- contributors:start -->
<a href="https://github.com/simple-calcate"><img src="web/public/contributors/149368323.jpg" width="116" alt="simple-calcate · 1 次提交" title="simple-calcate · 1 次提交"></a>

感谢每一位参与砚舟开发的人。头像按 [GitHub 个人账号的提交次数](https://github.com/simple-calcate/novel-agent/graphs/contributors) 缩放，已排除常见自动化账号。应用内可在「设置 → 关于」离线查看。
<!-- contributors:end -->

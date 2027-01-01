# 砚舟 · Windows x64 试用版

## 第一次打开

1. **安装版**请双击 `yanzhou-windows-x64-setup.exe`，按简体中文向导安装到当前用户。电脑缺少 WebView2 时，向导会打开微软安装程序，需要联网。此预览版未使用 Windows 发行证书签名。
2. **解压版**请完整解压 `yanzhou-windows-x64.zip`，双击里面的 `yanzhou.exe`。同目录如有 `WebView2Loader.dll`，请一起保留。加载器仍需要[系统运行时](https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution)。遇到缺少运行时的提示时，打开包内的 `Microsoft WebView2.url` 或前往[微软官方下载页](https://developer.microsoft.com/microsoft-edge/webview2/#download-section)，安装 Evergreen WebView2 Runtime 后再启动砚舟。
3. 点「写正文」或按 Enter。第一句落笔后才会创建新作品。以后想直接回到上次的光标，在「设置 → 写作偏好」打开「启动时接着写」。

## 更新

Beta 1 需要手动升级一次。此后可在「设置 → 关于」自动检查新版本、下载并校验。保存稿件并确认安装后，安装版打开原有安装向导，解压版在原目录替换运行文件并重启。解压版请放在可写目录中，并关掉其他使用本书房的窗口。应用内验签与 Windows 发行证书分开，Windows 仍可能显示未知发布者。

## 稿纸和小鹭

- 段尾按 Enter 转入思路，继续按仍是思路。按 Shift + Enter 回到正文。点底栏「正文／思路」可以转换当前段落。习惯连续写正文时，可把「回车换段」改为「接着写」。
- 动笔时工具会渐隐。移动鼠标或按 Esc 即可唤回。停笔稍候，点小结可以看本次休息、写作时长和成长记录。也可以对小鹭说「写的时候只留字数和计时，休息时只看人物和时间」。这些设置在本机生效。
- 点减号或按 Alt + A 收起小鹭，再打开会接着上次阅读的位置。桌面小窗也可以翻看本次完整问答。点向下箭头回到最新消息。离开作品、另开新对话、重新保存模型设置或退出应用前，请先保存想留下的草稿。
- 需要模型协助时，在「设置 → 写作助手」连接自己的服务。若希望停笔时自动核对设定和待办，先确认允许分享的范围并单独开启。助手只给建议，正文由作者决定。
- 稿纸右上角「发布」可复制纯正文，或保存本章 TXT。思路会从交稿版中剔除。前往起点、番茄等作家后台后，由作者核对并提交。

## 保存和换设备

默认书房在 `%APPDATA%\studio.yanzhou.writer`，数据库名为 `studio.sqlite3`。解压目录和书房分开存放。升级前请完全退出使用同一书房的程序，然后备份整个书房。可用环境变量 `YANZHOU_HOME` 指定其他目录。

在「更多写作选项 → 导出」保存 JSON 作品备份，换设备后通过「导入文稿」打开。备份用于转移当前作品和素材，成长历史、发布进度和本机偏好不会跟随迁移。设备之间没有自动同步。书房和导出文件使用明文，请妥善保管。

包内的 `yz-data.exe` 是离线数据工具。在程序目录打开 PowerShell，运行以下命令可核对从砚舟导出的原始编辑记录。输出请使用尚未占用的文件名。

```powershell
.\yz-data.exe check .\记录.jsonl
.\yz-data.exe replay .\记录.jsonl .\回放.json
.\yz-data.exe samples .\记录.jsonl .\候选.jsonl --by-paragraph
```

将 `examples\foreshadow.json` 复制到书房的 `extensions` 子目录，重启后即可在思路中用 `+伏笔提纲` 调用示例模板。

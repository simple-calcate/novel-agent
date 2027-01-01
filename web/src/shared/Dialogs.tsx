import { AssistantSettings } from "../plugins/assistant/Settings";
import { assistantMethods, unavailable } from "../plugins/assistant/entry";
import { RhythmPreferences } from "../editor/RhythmPreferences";
import { About } from "./About";
import { GrowthDialog } from "./Growth";
import { TouchPreferences } from "../editor/TouchTools";
import { ShortcutEditor } from "./ShortcutEditor";
import { useState } from "react";
import { Publication } from "../plugins/publish/entry";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  Download,
  History,
  SlidersHorizontal,
  Keyboard,
  Lightbulb,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { type Props, useStudio } from "../host/studio";
import {
  type ModuleChoice,
  call,
  explain,
  native,
  android,
  saveText,
  touchInput,
} from "../host/bridge";
import { SearchDialog } from "./SearchDialog";
import { Dialog, Footer, IconButton, SwitchControl } from "./ui";
import { BookForm, CardForm, ExportForm, TitleForm } from "./Forms";
import { ReplayDialog } from "./Notebook";
import "./dialogs.css";

function implementationName(id: string, variant: string | null) {
  if (id === "search") {
    if (variant === "scan") return "逐章扫描";
    if (!variant) return "自适应";
  }
  return variant ?? "默认";
}

function SystemPanel({ studio }: Props) {
  const { plan } = studio.boot;
  const { busy } = useStudio(studio);
  const [note, setNote] = useState<{
    message: string;
    error?: boolean;
    module?: string;
  }>();
  const reload = (choice?: ModuleChoice) =>
    studio.guard(async () => {
      const module = choice?.module;
      setNote({ module, message: choice ? "正在切换…" : "正在检查本地扩展…" });
      try {
        const changed = await studio.reloadExtensions(choice);
        setNote({
          module,
          message: choice
            ? "已切换，下次启动时仍会使用。"
            : changed
              ? "已应用最新扩展"
              : "扩展已是最新",
        });
      } catch (error) {
        setNote({ module, error: true, message: explain(error) });
      }
    });
  const methods = plan.modules.flatMap((m) => m.methods);
  return (
    <>
      <div className="plan-summary">
        <span className="dot" />
        <strong>
          {studio.boot.builtinOnly ? "仅使用内置模块" : "启动检查通过"}
        </strong>
        <span className="spacer" />
        {plan.modules.length} 个模块 · {methods.length} 个接口
      </div>
      <p className="tip">
        文稿保存在本地 SQLite。
        {android ? "安卓应用" : native ? "桌面进程" : "本机服务"}
        按下列顺序装配模块，耗时{" "}
        <span style={{ whiteSpace: "nowrap" }}>
          {(plan.micros / 1000).toFixed(2)} ms。
        </span>
      </p>
      <div className="setting-row extension-refresh">
        <p
          className="tip"
          role={note?.error && !note.module ? "alert" : "status"}
        >
          {note && !note.module
            ? note.message
            : "展开模块可查看详情或切换实现。"}
        </p>
        <button className="link" onClick={() => void reload()} disabled={busy}>
          <RefreshCw size={14} />
          重新加载扩展
        </button>
      </div>
      <div className="module-list">
        {plan.modules.map((m, i) => (
          <details
            key={m.id}
            onToggle={(event) => {
              const details = event.currentTarget;
              if (details.open && m.variants?.length)
                details.scrollIntoView({ block: "nearest" });
            }}
          >
            <summary>
              <span>{String(i + 1).padStart(2, "0")}</span>
              <b>
                {m.name}
                {m.variant && " · " + implementationName(m.id, m.variant)}
              </b>
              <small>v{m.version}</small>
              <span className="spacer" />
              <Check size={15} />
              <ChevronRight size={13} />
            </summary>
            <div>
              {m.variants?.length ? (
                <section className="module-choice">
                  <div
                    className="chips"
                    role="group"
                    aria-label={m.name + "实现"}
                  >
                    {[null, ...m.variants].map((variant) => {
                      const active = (m.variant ?? null) === variant;
                      return (
                        <button
                          key={variant ?? ""}
                          data-variant={variant ?? ""}
                          aria-pressed={active}
                          disabled={busy}
                          onClick={() => {
                            if (!active) void reload({ module: m.id, variant });
                          }}
                        >
                          {implementationName(m.id, variant)}
                        </button>
                      );
                    })}
                  </div>
                  {m.id === "search" && (
                    <p>
                      自适应会先筛选长篇中的候选章节。逐章扫描省去这份临时列表。书房和小鹭共用此设置。
                    </p>
                  )}
                  {note?.module === m.id && (
                    <p role={note.error ? "alert" : "status"}>{note.message}</p>
                  )}
                </section>
              ) : null}
              <p>
                标识　{m.id}
                {m.variant ? " / " + m.variant : ""}
              </p>
              <p>依赖　{Object.keys(m.requires).join("、") || "无"}</p>
              <p>能力　{m.capabilities.join(" · ") || "无"}</p>
              <p>接口　{m.methods.join(" · ") || "无"}</p>
              <p>装配　{m.micros} μs</p>
            </div>
          </details>
        ))}
      </div>
      <div className="setting-row">
        <small title={plan.fingerprint}>
          砚舟 {plan.version}　装配指纹 {plan.fingerprint.slice(0, 12)}
        </small>
        <button
          className="link"
          onClick={() =>
            void studio.guard(async () => {
              const schema = await call("system.schema", {});
              await saveText(
                "yanzhou-api-v1.json",
                [JSON.stringify(schema, null, 2)],
                "application/json",
              );
            })
          }
        >
          <Download size={14} />
          接口定义
        </button>
      </div>
    </>
  );
}
function SettingsDialog({
  studio,
  tab = "writing",
}: Props & {
  tab?: "writing" | "interface" | "system" | "keys" | "assistant" | "about";
}) {
  const { prefs } = useStudio(studio);
  const [panel, choose] = useState(tab);
  const Options = studio.currentView.Options;
  return (
    <Dialog studio={studio} title="设置" className="settings-dialog">
      <div className="tabs" data-touch={touchInput || undefined}>
        {(
          [
            "writing",
            "keys",
            "assistant",
            "interface",
            "system",
            "about",
          ] as const
        ).map((v, i) => (
          <button
            aria-pressed={panel === v}
            data-section={v}
            key={v}
            onClick={(e) => {
              choose(v);
              e.currentTarget.closest("dialog")?.scrollTo(0, 0);
            }}
          >
            {
              (touchInput
                ? ["写作", "触控", "助手", "界面", "模块", "关于"]
                : [
                    "写作偏好",
                    "快捷键",
                    "写作助手",
                    "界面方案",
                    "模块与接口",
                    "关于",
                  ])[i]
            }
          </button>
        ))}
      </div>
      <div className="dialog-body">
        {panel === "about" ? (
          <About studio={studio} />
        ) : panel === "writing" ? (
          <>
            <div className="setting-row">
              <div>
                <strong>{touchInput ? "换段后写什么" : "回车换段"}</strong>
                <p className="tip">
                  {prefs.paragraphMode === "think"
                    ? "正文、思路写完都接着写思路。" +
                      (studio.keyLabel("prose") || "点底栏「续正文」") +
                      " 回到正文。"
                    : "换段默认写正文。" +
                      (studio.keyLabel("thought") || "点底栏「写思路」") +
                      " 写思路。"}
                </p>
              </div>
              <div className="chips">
                <button
                  aria-pressed={prefs.paragraphMode === "think"}
                  onClick={() => studio.preferences({ paragraphMode: "think" })}
                >
                  接着想
                </button>
                <button
                  aria-pressed={prefs.paragraphMode === "write"}
                  onClick={() => studio.preferences({ paragraphMode: "write" })}
                >
                  接着写
                </button>
              </div>
            </div>
            <RhythmPreferences studio={studio} />
            <div className="setting-row">
              <strong>正文字体</strong>
              <div className="chips">
                <button
                  aria-pressed={prefs.font === "serif"}
                  onClick={() => studio.preferences({ font: "serif" })}
                >
                  宋体
                </button>
                <button
                  aria-pressed={prefs.font === "sans"}
                  onClick={() => studio.preferences({ font: "sans" })}
                >
                  黑体
                </button>
              </div>
            </div>
            <label className="setting-row">
              <strong>字号</strong>
              <input
                type="range"
                min={14}
                max={30}
                value={prefs.size}
                onChange={(e) =>
                  studio.preferences({ size: Number(e.target.value) })
                }
              />
              <span>{prefs.size} px</span>
            </label>
            <label className="setting-row">
              <strong>行距</strong>
              <input
                type="range"
                min={1.4}
                max={2.8}
                step={0.05}
                value={prefs.spacing}
                onChange={(e) =>
                  studio.preferences({ spacing: Number(e.target.value) })
                }
              />
              <span>{prefs.spacing.toFixed(2)} 倍</span>
            </label>
            <div className="setting-row">
              <strong>首行缩进两字</strong>
              <SwitchControl
                label="首行缩进两字"
                on={prefs.indent}
                onChange={() => studio.preferences({ indent: !prefs.indent })}
              />
            </div>
            <div className="setting-row">
              <div>
                <strong>记住光标位置</strong>
                <p className="tip">
                  保留光标、最近读写的两本书和查阅前的位置。关闭后清除本机书签，近作按编辑时间排序。
                </p>
              </div>
              <SwitchControl
                label="记住光标位置"
                on={prefs.rememberPosition}
                onChange={() =>
                  studio.preferences({
                    rememberPosition: !prefs.rememberPosition,
                  })
                }
              />
            </div>
            <div className="setting-row">
              <div>
                <strong>启动时接着写</strong>
                <p className="tip">回到上次写作的作品。关闭后从书房开始。</p>
              </div>
              <SwitchControl
                label="启动时接着写"
                on={prefs.continueWriting}
                onChange={() =>
                  studio.preferences({
                    continueWriting: !prefs.continueWriting,
                  })
                }
              />
            </div>
            <div className="setting-row">
              <div>
                <strong>新稿默认记录创作轨迹</strong>
                <p className="tip">
                  仅影响新作和还没落笔的空白稿纸。导入稿默认关闭。关闭后仍自动保存正文和注释。
                </p>
              </div>
              <SwitchControl
                label="新稿默认记录创作轨迹"
                on={prefs.recordNewBooks}
                onChange={() =>
                  studio.preferences({
                    recordNewBooks: !prefs.recordNewBooks,
                  })
                }
              />
            </div>
            {!touchInput && (
              <div className="setting-row">
                <div>
                  <strong>行文提示</strong>
                  <p className="tip">在底栏提示注释和引用，用过后自动收起。</p>
                </div>
                <SwitchControl
                  label="行文提示"
                  on={prefs.writingHint}
                  onChange={() =>
                    studio.preferences({ writingHint: !prefs.writingHint })
                  }
                />
              </div>
            )}
            <p className="settings-sample">
              江南的春天来得很慢。第一阵暖风掠过桥头时，渡口的柳树才刚刚醒来。
            </p>
            <div className="setting-row">
              <button className="link" onClick={() => choose("keys")}>
                {touchInput ? (
                  <>
                    <SlidersHorizontal size={16} />
                    自定义底栏
                  </>
                ) : (
                  <>
                    <Keyboard size={16} />
                    快捷键
                  </>
                )}
              </button>
              {!studio.get().project && (
                <button
                  className="link"
                  onClick={() => void studio.guard(() => studio.checkDrafts())}
                >
                  检查未保存草稿
                </button>
              )}
              <button
                className="link"
                onClick={() =>
                  studio.preferences({
                    font: "serif",
                    size: 18,
                    spacing: 2.05,
                    indent: true,
                  })
                }
              >
                恢复默认排版
              </button>
            </div>
          </>
        ) : panel === "assistant" ? (
          studio.supports(...assistantMethods) ? (
            <AssistantSettings studio={studio} />
          ) : (
            <p className="tip">{unavailable}</p>
          )
        ) : panel === "keys" ? (
          touchInput ? (
            <TouchPreferences studio={studio} />
          ) : (
            <ShortcutEditor studio={studio} />
          )
        ) : panel === "interface" ? (
          <>
            <p className="tip">
              选择后立即切换整套工作界面，当前作品和编辑进度会保留。
            </p>
            {studio.views.map((v) => (
              <button
                key={v.id}
                className="interface-option"
                aria-pressed={prefs.view === v.id}
                onClick={() => studio.switchView(v.id)}
              >
                <span className={"view-preview " + v.id}>
                  <i />
                  <i />
                  <i />
                </span>
                <div>
                  <strong>{v.name}</strong>
                  <p>{v.description}</p>
                </div>
                {prefs.view === v.id && <Check size={17} />}
              </button>
            ))}
            {Options && <Options studio={studio} />}
            <div className="setting-row">
              <strong>夜间模式</strong>
              <SwitchControl
                label="夜间模式"
                on={prefs.theme === "night"}
                onChange={() => studio.toggleTheme()}
              />
            </div>
          </>
        ) : (
          <SystemPanel studio={studio} />
        )}
      </div>
    </Dialog>
  );
}
function Guide({ studio }: Props) {
  const [i, set] = useState(0);
  const steps = [
    [
      "有一句话，就从这一句开始",
      "点「写正文」可以直接动笔，书名和章名都能稍后再定。下次从书房继续，会回到上次的光标处。想一启动就回到稿纸，可在写作偏好里开启「启动时接着写」。",
      BookOpen,
    ],
    [
      "把想法写在故事旁",
      touchInput
        ? "换段后接着写思路。选中人名，点底栏的「写作工具 → 引用人物」，在原段下补设定。轻点「续正文」回到故事。"
        : "默认回车接着写思路。试试在思路里写「@沈砚：不识水性」，以后输入 @ 就能查人物。点底栏可随时切回正文。",
      Lightbulb,
    ],
    [
      "读一遍，再交稿",
      "用「只看正文」通读，点「发布」核对章名和纯正文。复制到作家后台后，在网站确认提交。私密思路不会出现在交稿预览里。",
      History,
    ],
  ] as const;
  const [title, info, Icon] = steps[i];
  return (
    <Dialog studio={studio} title="认识砚舟" className="guide-dialog">
      <div className="dialog-body">
        <div className="guide-art">
          <Icon size={32} />
        </div>
        <h3>{title}</h3>
        <p>{info}</p>
      </div>
      <footer className="dialog-footer">
        <div className="step-index">
          {steps.map((_, j) => (
            <button
              key={j}
              aria-label={"第 " + (j + 1) + " 步"}
              aria-pressed={i === j}
              onClick={() => set(j)}
            />
          ))}
        </div>
        <span className="spacer" />
        {i > 0 && (
          <button className="btn ghost" onClick={() => set(i - 1)}>
            上一步
          </button>
        )}
        <button
          className="btn primary"
          onClick={() => {
            if (i < 2) set(i + 1);
            else {
              studio.preferences({ guideDone: true });
              studio.close();
            }
          }}
        >
          {i < 2 ? "下一步" : "知道了"}
          <ArrowRight size={15} />
        </button>
      </footer>
    </Dialog>
  );
}
function Recovery({ studio }: Props) {
  const { status, project } = useStudio(studio);
  const drafts = studio.recoveries();
  return (
    <Dialog studio={studio} title="草稿与保存">
      <div className="dialog-body">
        {project && (
          <>
            <p className="info-box">
              <AlertTriangle size={17} />
              {status.message || "本地缓存空间不足，请先保存或导出当前章。"}
            </p>
            <div className="recovery-actions">
              <button
                className="btn"
                onClick={() => void studio.guard(() => studio.rescue())}
              >
                导出当前章草稿
              </button>
              {studio.dirty && (
                <button
                  className="btn"
                  onClick={() =>
                    void studio.guard(() => studio.backupPending())
                  }
                >
                  备份未同步操作
                </button>
              )}
              <button
                className="btn primary"
                onClick={() =>
                  void studio.guard(async () => {
                    await studio.flush();
                    studio.close();
                    studio.toast("保存成功");
                  })
                }
              >
                {status.code === "refresh" ? "刷新作品" : "重试保存"}
              </button>
            </div>
            {status.code === "refresh" ? (
              <button
                className="link"
                onClick={() => void studio.go("library")}
              >
                返回书房
              </button>
            ) : (
              status.state === "error" && (
                <button
                  className="link danger"
                  onClick={() => studio.discardPrompt()}
                >
                  放弃未保存的改动并返回书房
                </button>
              )
            )}
          </>
        )}
        {drafts.length > 0 && (
          <p>
            发现未确认保存的改动。如果还有其他窗口在编辑，请先在原窗口完成保存。
          </p>
        )}
        {drafts.map(({ key, value }) => (
          <div key={key} className="recovery-row">
            <span>
              {studio.get().books.find((b) => b.id === value.id)?.details
                .title || "未同步草稿"}{" "}
              · {(value.sending?.steps.length ?? 0) + value.steps.length} 步
            </span>
            <IconButton
              icon={Download}
              label="备份未保存的操作"
              onClick={() =>
                void studio.guard(async () => {
                  await saveText(
                    "未同步改动.json",
                    [JSON.stringify(value, null, 2)],
                    "application/json",
                  );
                })
              }
            />
            <IconButton
              icon={Trash2}
              label="放弃草稿"
              onClick={() =>
                studio.show({
                  type: "confirm",
                  title: "放弃这批未同步的改动？",
                  info: "将删除本机此批待保存的草稿，已有的文稿不受影响。",
                  danger: true,
                  button: "放弃草稿",
                  action: () => studio.forgetDraft(key, value),
                })
              }
            />
            <button
              className="btn small primary"
              onClick={() =>
                void studio.guard(() => studio.recover(key, value))
              }
            >
              尝试恢复
            </button>
          </div>
        ))}
        {!drafts.length && !project && <p>没有待恢复的改动。</p>}
      </div>
    </Dialog>
  );
}
export function Dialogs({ studio }: Props) {
  const { modal } = useStudio(studio);
  if (!modal) return null;
  switch (modal.type) {
    case "create":
      return <BookForm studio={studio} imported={modal.imported} />;
    case "details":
      return <BookForm studio={studio} book={modal.book} />;
    case "card":
      return <CardForm studio={studio} {...modal} />;
    case "checkpoint":
      return <TitleForm marker studio={studio} />;
    case "chapter":
      return <TitleForm studio={studio} chapter={modal.chapter} />;
    case "export":
      return <ExportForm studio={studio} {...modal} />;
    case "replay":
      return <ReplayDialog key={modal.seq} studio={studio} {...modal} />;
    case "settings":
      return <SettingsDialog studio={studio} tab={modal.tab} />;
    case "guide":
      return <Guide studio={studio} />;
    case "recovery":
      return <Recovery studio={studio} />;
    case "search":
      return <SearchDialog studio={studio} />;
    case "confirm":
      return (
        <Dialog studio={studio} title={modal.title} className="small-dialog">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void studio.guard(async () => {
                await modal.action();
                studio.close();
              });
            }}
          >
            <div className="dialog-body">
              <p>{modal.info}</p>
            </div>
            <Footer text={modal.button} danger={modal.danger} studio={studio} />
          </form>
        </Dialog>
      );
    case "publish":
      return (
        <Dialog studio={studio} title="准备发布" className="publish-dialog">
          <Publication studio={studio} fromEditor />
        </Dialog>
      );
    case "growth":
      return <GrowthDialog studio={studio} />;
    case "help":
      return (
        <Dialog
          studio={studio}
          title={touchInput ? "自定义底栏" : "键盘快捷键"}
          className="settings-dialog"
        >
          <div className="dialog-body">
            {touchInput ? (
              <TouchPreferences studio={studio} />
            ) : (
              <ShortcutEditor studio={studio} />
            )}
          </div>
        </Dialog>
      );
  }
}

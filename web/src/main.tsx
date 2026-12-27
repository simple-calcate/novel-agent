import { lazy, Suspense, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { call, explain } from "./host/bridge";
import { chord, matchCommand } from "./host/shortcuts";
import { Studio, useStudio, type Props } from "./host/studio";
import { discover } from "./host/discovery";
import { loadViews, registerViews, type Renderer } from "./host/views";
import { RhythmLayer } from "./editor/RhythmLayer";
import { Dialogs } from "./shared/Dialogs";
import { Logo, Notice } from "./shared/ui";
import "./style.css";

const Assistant = lazy(() => import("./plugins/assistant/Assistant"));
const screen = document.getElementById("boot-screen")!;
const root = createRoot(document.getElementById("root")!);
function ready() {
  screen.classList.add("ready");
  window.setTimeout(() => screen.remove(), 400);
}
function DefaultOverlay({ studio }: Props) {
  return (
    <>
      <Dialogs studio={studio} />
      <Notice studio={studio} />
    </>
  );
}
function App({
  studio,
  views,
}: Props & { views: ReadonlyMap<string, Renderer> }) {
  const { prefs, modal, busy, project, page } = useStudio(studio);
  const {
    default: View,
    Overlay = DefaultOverlay,
    Companion = Assistant,
  } = views.get(prefs.view)!;
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      const { project, modal, focus, panel, busy, reading, assistantOpen } =
        studio.get();
      if (
        busy ||
        modal ||
        e.isComposing ||
        e.keyCode === 229 ||
        e.defaultPrevented
      )
        return;
      const custom = views.get(studio.get().prefs.view)?.shortcut;
      if (custom) {
        if (custom(e, studio)) e.preventDefault();
        return;
      }
      if (e.key !== "Escape") return;
      if (assistantOpen) studio.assistant(false);
      else if (reading) studio.read();
      else if (focus) studio.toggleFocus();
      else if (project && panel !== "none") studio.panel("none");
    };
    const reserved = (e: KeyboardEvent) => {
      const { project, modal, busy, reading, returnTo, prefs } = studio.get();
      if (
        busy &&
        !modal &&
        !e.defaultPrevented &&
        !views.get(prefs.view)?.shortcut &&
        studio.queueLibraryCommand(matchCommand(prefs.shortcuts, chord(e)))
      ) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (
        busy ||
        modal ||
        e.defaultPrevented ||
        views.get(prefs.view)?.shortcut
      )
        return;
      const id = matchCommand(prefs.shortcuts, chord(e));
      if (!id) return;
      const target = e.target instanceof Element ? e.target : null;
      if (
        target?.closest(
          "input,select,textarea,[contenteditable=true]:not(.cm-content)",
        ) &&
        id !== "assistant"
      )
        return;
      if (id === "assistant") studio.assistant();
      else if (id === "preview" && project) studio.read();
      else if (id === "publish" && project) studio.show({ type: "publish" });
      else if (reading) return;
      else if (id === "search") studio.show({ type: "search" });
      else if (id === "blank") void studio.blank();
      else if (id === "create")
        studio.show({ type: project ? "chapter" : "create" });
      else if (!project) return;
      else if (id === "save") void studio.save();
      else if (id === "back" && returnTo) void studio.back();
      else if (id === "next") studio.nextChapter();
      else if (id === "thought") studio.comment();
      else if (id === "prose") studio.buffer.paragraph(true);
      else if (id === "convert") studio.buffer.toggleComment();
      else if (["person", "outline", "world", "time", "extra"].includes(id)) {
        if (!studio.buffer.mention(id as import("./editor/notation").Kind))
          studio.toast("在正文里选一个短名称，就能在原段下方补充说明。");
      } else if (id === "focus") studio.toggleFocus();
      else if (id === "find") studio.buffer.find();
      else if (id === "materials") studio.lookupMaterials();
      else if (id === "history") studio.togglePanel("history");
      else if (id === "catalog") {
        if (
          prefs.view === "folio" ||
          window.matchMedia("(max-width: 830px)").matches
        )
          studio.togglePanel("chapters");
        else studio.preferences({ sidebar: !prefs.sidebar });
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", reserved, true);
    window.addEventListener("keydown", keys);
    void studio.protectClose().catch((e) => studio.toast(explain(e), true));
    ready();
    return () => {
      window.removeEventListener("keydown", keys);
      window.removeEventListener("keydown", reserved, true);
    };
  }, [studio, views]);
  return (
    <>
      <div
        className="app-host"
        style={{ height: "100%" }}
        inert={busy && !modal}
      >
        <View studio={studio} />
      </div>
      {project && page === "write" && (
        <RhythmLayer key={project.doc.id} studio={studio} />
      )}
      {studio.boot.plan.modules.some((m) => m.id === "assistant") && (
        <Suspense fallback={null}>
          <Companion studio={studio} />
        </Suspense>
      )}
      <Overlay studio={studio} />
    </>
  );
}
async function main() {
  try {
    const boot = await call("system.boot", {});
    const modules = registerViews(boot.plan, discover());
    screen.querySelector("span")!.textContent =
      boot.plan.modules.length + " 个写作模块已就绪";
    const [books, views] = await Promise.all([
      call("book.list", {}),
      loadViews(modules),
    ]);
    const studio = new Studio(boot, modules, books);
    await studio.initDrafts();
    await studio.start();
    root.render(<App studio={studio} views={views} />);
  } catch (e) {
    ready();
    root.render(
      <main className="boot-error">
        <Logo />
        <h1>书房暂时无法打开</h1>
        <p>{explain(e)}</p>
        <p>
          若刚刚修改了扩展，请修正或移出有问题的清单，再重新检查。原有稿件仍保存在本机。
        </p>
        <button className="btn primary" onClick={() => location.reload()}>
          重新检查
        </button>
      </main>,
    );
  }
}
void main();

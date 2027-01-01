import { Suspense, useEffect } from "react";
import { Assistant } from "./plugins/assistant/entry";
import { createRoot } from "react-dom/client";
import { call, explain, native, setPaperTheme } from "./host/bridge";
import { bindKeyboard } from "./host/actions";
import { Studio, useStudio, type Props } from "./host/studio";
import { discover } from "./host/discovery";
import { loadViews, registerViews, type Renderer } from "./host/views";
import { RhythmLayer } from "./editor/RhythmLayer";
import { Dialogs } from "./shared/Dialogs";
import { Logo, Notice } from "./shared/ui";
import "./style.css";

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
    setPaperTheme(prefs.theme === "night");
  }, [prefs.theme]);
  useEffect(() => {
    if (!native) return;
    const badge = () =>
      document.documentElement.toggleAttribute(
        "data-update",
        !!studio.updates.get().available,
      );
    const detach = studio.updates.subscribe(badge);
    const unmount = studio.updates.mount();
    return () => {
      detach();
      unmount();
      document.documentElement.removeAttribute("data-update");
    };
  }, [studio]);
  useEffect(() => {
    const detach = bindKeyboard(studio, views);
    void studio.protectClose().catch((e) => studio.toast(explain(e), true));
    ready();
    return detach;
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
      <Suspense fallback={null}>
        <Companion studio={studio} />
      </Suspense>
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

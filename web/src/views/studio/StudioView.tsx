import {
  CircleHelp,
  CalendarDays,
  History,
  Layers,
  LibraryBig,
  Lightbulb,
  PanelLeft,
  PanelLeftClose,
  Settings,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { type Page, type Props, useStudio } from "../../host/studio";
import {
  IconButton,
  Logo,
  Ready,
  SearchControl,
  ThemeButton,
} from "../../shared/ui";
import { Library } from "../../shared/Library";
import { AllCards, HistoryPage } from "../../shared/Notebook";
import { Writer } from "../../editor/Writer";
import "./studio.css";
const links = [
  { name: "我的书房", id: "library", icon: LibraryBig },
  { name: "作品素材", id: "cards", icon: Lightbulb },
  { name: "创作轨迹", id: "history", icon: History },
] as const;
export function WorkspacePage({
  studio,
  compact,
}: Props & { compact?: boolean }) {
  const { page } = useStudio(studio);
  if (page === "cards") return <AllCards studio={studio} />;
  if (page === "history") return <HistoryPage studio={studio} />;
  return <Library studio={studio} compact={compact} />;
}
export default function StudioView({ studio }: Props) {
  const { page, prefs, project } = useStudio(studio);
  const [mobile, setMobile] = useState(false);
  if (page === "write" && project) return <Writer studio={studio} />;
  const toggle = () =>
    window.matchMedia("(max-width: 760px)").matches
      ? setMobile(!mobile)
      : studio.preferences({ rail: !prefs.rail });
  const visit = (p: Exclude<Page, "write">) => {
    setMobile(false);
    void studio.go(p);
  };
  return (
    <div
      className={
        "desk-shell" +
        (prefs.rail ? "" : " folded") +
        (mobile ? " mobile-shown" : "")
      }
    >
      {mobile && (
        <button
          className="scrim"
          aria-label="关闭导航"
          onClick={() => setMobile(false)}
        />
      )}
      <aside className="library-nav">
        <div className="nav-top">
          <button
            className="brand-btn"
            onClick={() => visit("library")}
            aria-label="砚舟书房"
          >
            <Logo />
          </button>
        </div>
        <nav aria-label="书房导航">
          {links.map(({ id, name, icon: Icon }) => (
            <button
              key={id}
              className="nav-link"
              title={name}
              aria-current={page === id ? "page" : undefined}
              onClick={() => visit(id)}
            >
              <Icon size={19} />
              <span>{name}</span>
            </button>
          ))}
          <button
            className="nav-link"
            title="成长记录"
            onClick={() => {
              setMobile(false);
              studio.show({ type: "growth" });
            }}
          >
            <CalendarDays size={18} />
            <span>成长记录</span>
          </button>
          <button
            className="nav-link"
            title="回收站"
            aria-current={page === "trash" ? "page" : undefined}
            onClick={() => visit("trash")}
          >
            <Trash2 size={18} />
            <span>回收站</span>
          </button>
        </nav>
        <div className="spacer" />
        <div className="nav-bottom">
          <button
            className="nav-link"
            title="切换界面"
            onClick={() => studio.switchView()}
          >
            <Layers size={18} />
            <span>切换界面</span>
          </button>
          <button
            className="nav-link"
            title="新手指南"
            onClick={() => studio.show({ type: "guide" })}
          >
            <CircleHelp size={18} />
            <span>
              新手指南{!prefs.guideDone && <i className="guide-dot" />}
            </span>
          </button>
          <button
            className="nav-link"
            title="设置"
            onClick={() => studio.show({ type: "settings" })}
          >
            <Settings size={18} />
            <span>设置</span>
          </button>
        </div>
      </aside>
      <div className="desk-main">
        <header className="desk-header">
          <IconButton
            icon={prefs.rail ? PanelLeftClose : PanelLeft}
            label="切换导航栏"
            onClick={toggle}
          />
          <div className="crumb">
            <span className="divider" />
            {links.find((v) => v.id === page)?.name ?? "回收站"}
          </div>
          <span className="spacer" />
          <SearchControl studio={studio} />
          <ThemeButton studio={studio} />
          <span className="divider" />
          <Ready studio={studio} />
        </header>
        <main key={page} className="desk-scroll">
          <div className="desk-content">
            <WorkspacePage studio={studio} />
          </div>
        </main>
      </div>
    </div>
  );
}

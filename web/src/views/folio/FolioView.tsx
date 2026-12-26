import {
  ArrowLeft,
  BookOpen,
  CircleHelp,
  History,
  Layers,
  Lightbulb,
  Maximize2,
  Menu as ListIcon,
  Settings,
} from "lucide-react";
import { type Props, useStudio } from "../../host/studio";
import { IconButton, Logo, SearchControl, ThemeButton } from "../../shared/ui";
import { AllCards, HistoryPage } from "../../shared/Notebook";
import { Library } from "../../shared/Library";
import {
  EditingTools,
  ReadingHeader,
  LeaveFocus,
  MoreTools,
  SideTools,
  TextSurface,
  WriterStatus,
} from "../../editor/Writer";
import "./folio.css";

// No dependency on the studio renderer. The same host can mount a second application.
export default function FolioView({ studio }: Props) {
  const { page, project, focus, reading } = useStudio(studio);
  if (page === "write" && project) {
    return (
      <div className={"folio-paper" + (focus ? " focusing" : "")}>
        {reading ? (
          <ReadingHeader studio={studio} />
        ) : (
          !focus && (
            <header className="folio-header">
              <button
                className="to-library"
                onClick={() => void studio.go("library")}
              >
                <ArrowLeft size={16} />
                作品
              </button>
              <span className="divider" />
              <button
                className="folio-chapters"
                onClick={() => studio.togglePanel("chapters")}
              >
                <ListIcon size={18} />
                <span>{project.doc.details.title}</span>
              </button>
              <span className="spacer" />
              <IconButton
                icon={Layers}
                label="切换界面"
                onClick={() => studio.switchView()}
              />
              <IconButton
                icon={Maximize2}
                label="专注写作"
                onClick={() => studio.toggleFocus()}
              />
              <ThemeButton studio={studio} />
              <MoreTools studio={studio} />
            </header>
          )
        )}
        <main className="manuscript">
          <TextSurface studio={studio} />
        </main>
        {reading ? null : focus ? (
          <LeaveFocus studio={studio} />
        ) : (
          <>
            <SideTools studio={studio} drawer />
            <div className="folio-bar">
              <EditingTools studio={studio} />
              <span className="divider" />
              <IconButton
                icon={BookOpen}
                label="章节目录"
                onClick={() => studio.togglePanel("chapters")}
              />
              <IconButton
                icon={Lightbulb}
                label="作品素材"
                onClick={() => studio.togglePanel("cards")}
              />
              <IconButton
                icon={History}
                label="创作轨迹"
                onClick={() => studio.togglePanel("history")}
              />
            </div>
            <WriterStatus studio={studio} />
          </>
        )}
      </div>
    );
  }
  return (
    <div className="folio-home">
      <header className="folio-header">
        <Logo small />
        <span className="folio-name">素笺</span>
        <span className="spacer" />
        <SearchControl studio={studio} />
        <IconButton
          icon={Layers}
          label="切换界面"
          onClick={() => studio.switchView()}
        />
        <ThemeButton studio={studio} />
        <IconButton
          icon={CircleHelp}
          label="新手指南"
          onClick={() => studio.show({ type: "guide" })}
        />
        <IconButton
          icon={Settings}
          label="设置"
          onClick={() => studio.show({ type: "settings" })}
        />
      </header>
      <main className="folio-main">
        <nav>
          {(["library", "cards", "history", "trash"] as const).map((v, i) => (
            <button
              key={v}
              aria-current={page === v ? "page" : undefined}
              onClick={() => void studio.go(v)}
            >
              {["作品", "素材", "轨迹", "回收站"][i]}
            </button>
          ))}
          <button onClick={() => studio.show({ type: "growth" })}>成长</button>
        </nav>
        {page === "history" ? (
          <HistoryPage studio={studio} />
        ) : page === "cards" ? (
          <AllCards studio={studio} />
        ) : (
          <Library studio={studio} compact />
        )}
      </main>
    </div>
  );
}

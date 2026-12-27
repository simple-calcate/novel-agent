import { ArrowLeft, BookOpen, Eye, Focus, Layers, Search } from "lucide-react";
import { type Props, useStudio } from "../../host/studio";
import { IconButton } from "../../shared/ui";
import {
  MoreTools,
  PublishButton,
  ReadingHeader,
  TitleEdit,
  WritingArea,
} from "../../editor/Writer";
import { Sign } from "./Ink";

function MarginTools({ studio }: Props) {
  const { prefs, panel } = useStudio(studio);
  const catalog = () =>
    matchMedia("(max-width: 830px)").matches
      ? studio.togglePanel("chapters")
      : studio.preferences({ sidebar: !prefs.sidebar });
  return (
    <nav className="lake-margin" aria-label="写作工具">
      <button
        aria-label="切换目录"
        className="lake-catalog"
        aria-pressed={
          panel === "chapters" ||
          (prefs.sidebar && matchMedia("(min-width:831px)").matches)
        }
        title={studio.commandTitle("切换目录", "catalog")}
        onClick={catalog}
      >
        <BookOpen size={19} />
        <span>目录</span>
      </button>
      <button
        aria-label="作品素材"
        title={studio.commandTitle("作品素材", "materials")}
        aria-pressed={panel === "cards"}
        onClick={() => {
          if (panel === "cards") studio.panel("none");
          else studio.lookupMaterials();
        }}
      >
        <Sign name="outline" />
        <span>素材</span>
      </button>
      <button
        aria-label="创作轨迹"
        title={studio.commandTitle("创作轨迹", "history")}
        aria-pressed={panel === "history"}
        onClick={() => studio.togglePanel("history")}
      >
        <Sign name="history" />
        <span>轨迹</span>
      </button>
      <i />
      <IconButton
        label={studio.commandTitle("全局搜索", "search")}
        icon={Search}
        onClick={() => studio.show({ type: "search" })}
      />
      <IconButton
        label={studio.commandTitle("专注写作", "focus")}
        icon={Focus}
        onClick={() => studio.toggleFocus()}
      />
    </nav>
  );
}

export function LakeWriter({ studio }: Props) {
  const { project, reading, focus } = useStudio(studio);
  if (!project) return null;
  const { doc } = project;
  const chapter = doc.chapters.find((c) => c.id === doc.active);
  return (
    <div className={"writer lake-writer" + (focus ? " focusing" : "")}>
      {reading ? (
        <ReadingHeader studio={studio} />
      ) : (
        !focus && (
          <header className="writer-top">
            <button
              className="to-library"
              title="返回书房"
              aria-label="返回书房"
              onClick={() => void studio.go("library")}
            >
              <ArrowLeft size={17} />
              <span>书房</span>
            </button>
            <span className="divider" />
            <TitleEdit studio={studio} key={doc.id} title={doc.details.title} />
            {doc.origin === "sample" && <span className="sample">示例</span>}
            <button
              className="chapter-path"
              title={"回到章首 · " + chapter?.title}
              onClick={() => void studio.jump(doc.active, 0)}
            >
              <span>{chapter?.title}</span>
            </button>
            <span className="spacer" />
            <MarginTools studio={studio} />
            <button
              className="lake-preview"
              aria-label={studio.commandTitle("只看正文", "preview")}
              title={studio.commandTitle("只看正文", "preview")}
              onClick={() => studio.read()}
            >
              <Eye size={17} />
              <span>通读</span>
            </button>
            <PublishButton studio={studio} />
            <span className="divider" />
            <IconButton
              label="切换界面"
              className="writer-switch"
              title={"切换至" + studio.alternateView().name}
              icon={Layers}
              onClick={() => studio.switchView()}
            />
            <MoreTools studio={studio} />
          </header>
        )
      )}
      <WritingArea studio={studio} />
    </div>
  );
}

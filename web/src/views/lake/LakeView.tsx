import { native, touchInput } from "../../host/bridge";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleHelp,
  ImagePlus,
  Layers,
  LibraryBig,
  Moon,
  MoreHorizontal,
  PencilLine,
  Plus,
  Search,
  Settings,
  Sun,
  Trash2,
  Undo2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { clearArt, readArt, setArt } from "../../host/artwork";
import type { Desk, Summary } from "../../host/protocol";
import { type Props, useStudio } from "../../host/studio";
import { useOpening } from "./useOpening";
import { LakeWriter } from "./LakeWriter";
import { BookMenu, useDesk } from "../../shared/Library";
import {
  IconButton,
  ImportButton,
  Logo,
  Menu,
  MenuItem,
} from "../../shared/ui";
import { destinations, WorkspacePage } from "../../shared/Workspace";
import { Orbit, Ripples, Sign, Star } from "./Ink";
import { actions, positions } from "./Options";
import "./lake.css";

function Masthead({ studio }: Props) {
  const { page, prefs } = useStudio(studio);
  const night = prefs.theme === "night";
  return (
    <header className="lake-head">
      <button
        className="lake-brand"
        aria-label="砚舟书房"
        onClick={() => void studio.go("library")}
      >
        <Logo />
      </button>
      <nav aria-label="书房导航">
        {destinations.map(({ id, short, name }) => (
          <button
            key={id}
            aria-label={name}
            title={name}
            aria-current={
              page === id ||
              ((page === "shelf" || page === "write") && id === "library")
                ? "page"
                : undefined
            }
            onClick={() => void studio.go(id)}
          >
            {short}
          </button>
        ))}
      </nav>
      <div className="lake-tools">
        <IconButton
          icon={Search}
          label="全局搜索"
          title={studio.commandTitle("全局搜索", "search")}
          onClick={() => studio.show({ type: "search" })}
        />
        <IconButton
          icon={Layers}
          label="切换界面"
          title={"切换至" + studio.alternateView().name}
          onClick={() => studio.switchView()}
        />
        <IconButton
          icon={Settings}
          label="设置"
          onClick={() => studio.show({ type: "settings", tab: "interface" })}
        />
        <Menu label="更多选项" trigger={<MoreHorizontal size={19} />}>
          <MenuItem
            icon={night ? Sun : Moon}
            onClick={() => studio.toggleTheme()}
          >
            {night ? "切换到日间模式" : "切换到夜间模式"}
          </MenuItem>
          <MenuItem icon={LibraryBig} onClick={() => void studio.go("shelf")}>
            全部作品
          </MenuItem>
          <MenuItem icon={Trash2} onClick={() => void studio.go("trash")}>
            回收站
          </MenuItem>
          <hr />
          <MenuItem
            icon={CircleHelp}
            onClick={() => studio.show({ type: "guide" })}
          >
            新手指南
          </MenuItem>
          <MenuItem
            icon={Check}
            onClick={() => studio.show({ type: "settings", tab: "system" })}
          >
            启动检查
          </MenuItem>
        </Menu>
      </div>
    </header>
  );
}

type Leaf = Props & { book?: Summary; desk?: Desk };
function CoverLeaf({ studio, book, desk }: Leaf) {
  const file = useRef<HTMLInputElement>(null);
  const artKey = studio.boot.workspace + ":" + book?.id;
  const [url, image] = useState("");
  const [version, reload] = useState(0);
  useEffect(() => {
    if (!book) return;
    let active = true,
      objectUrl = "";
    void readArt(artKey)
      .then((blob) => {
        if (!active) return;
        if (blob) objectUrl = URL.createObjectURL(blob);
        image(objectUrl);
      })
      .catch(() => {
        if (active) studio.toast("无法读取这部作品的本机题图。", true);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [artKey, version, studio, !!book]);
  const title = book?.details.title ?? "未命名";
  const length = Array.from(title).length;
  const intro = book?.details.synopsis.trim() || desk?.excerpt;
  const details = () =>
    studio.show(book ? { type: "details", book } : { type: "create" });
  return (
    <>
      <div className={"lake-picture" + (url ? " personal" : "")}>
        <img alt="" src={url || "/art/moonlake.webp"} />
      </div>
      <div className="lake-cover-copy">
        <div className="lake-genre">
          <i />
          <Star size={9} />
          {book
            ? book.details.genre === "其他"
              ? "近作"
              : book.details.genre
            : "空白稿纸"}
        </div>
        <h1 className={length > 10 ? "very-long" : length > 5 ? "long" : ""}>
          <button
            title={book ? "编辑《" + title + "》" : "为新作取名"}
            onClick={details}
          >
            <span>{title}</span>
            <PencilLine size={17} />
          </button>
        </h1>
        <button
          className="lake-synopsis"
          title={book ? "编辑书名与简介" : "新建作品"}
          onClick={details}
        >
          {book ? intro || "添一段简介…" : "可以直接落笔，想好书名再回来。"}
        </button>
      </div>
      {book && (
        <div className="lake-art-tools">
          <input
            hidden
            type="file"
            ref={file}
            accept="image/png,image/jpeg,image/webp"
            aria-label="选择本机题图"
            onChange={(e) => {
              const selected = e.target.files?.[0];
              e.target.value = "";
              if (!selected) return;
              void studio.guard(async () => {
                await setArt(artKey, selected);
                reload((n) => n + 1);
                studio.toast("已更换这部作品的书房题图");
              });
            }}
          />
          {url && (
            <IconButton
              icon={Undo2}
              label="恢复默认题图"
              onClick={() =>
                void studio.guard(async () => {
                  await clearArt(artKey);
                  reload((n) => n + 1);
                })
              }
            />
          )}
          <IconButton
            icon={ImagePlus}
            label="更换书房题图"
            title="更换这部作品的书房题图 · 仅存于本机"
            onClick={() => file.current?.click()}
          />
          <BookMenu studio={studio} book={book} />
        </div>
      )}
    </>
  );
}

type Write = { write: () => void };
function Compass({ studio, book, desk, write }: Leaf & Write) {
  const { slots, names } = actions(studio);
  const primary = useRef<HTMLButtonElement>(null);
  async function visit(kind: string) {
    if (kind === "page:publish") return studio.go("publish");
    if (kind === "page:history") return studio.go("history", book?.id);
    if (book) return studio.work(book.id, kind, desk?.materials[kind]);
    await studio.blank();
    if (studio.get().project) studio.materials(kind);
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const s = studio.get();
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.altKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.metaKey ||
        s.page !== "library" ||
        s.modal ||
        s.busy ||
        s.assistantOpen ||
        e.target !== document.body
      )
        return;
      if (e.key === "Enter" && !e.repeat) {
        e.preventDefault();
        primary.current?.click();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [studio]);
  const chapter = book?.lastChapter || "第一章";
  return (
    <nav
      className="lake-compass"
      aria-label="继续创作"
      onAnimationEnd={(event) => {
        // On touch there is no hover lead time. Let the entrance finish
        // before using idle time to prepare the editor on the device.
        if ((native || touchInput) && event.animationName === "place-orbit")
          window.requestIdleCallback?.(() => {
            if (primary.current) studio.prepareWriting();
          });
      }}
    >
      <Orbit />
      <button
        className="lake-write"
        ref={primary}
        aria-label="写正文"
        aria-keyshortcuts={touchInput ? undefined : "Enter"}
        title={"写正文 · " + chapter + (touchInput ? "" : " (Enter)")}
        onPointerEnter={studio.prepareWriting}
        onFocus={studio.prepareWriting}
        onClick={write}
      >
        <Sign name="write" />
        <b>写正文</b>
        <span>{chapter}</span>
      </button>
      {slots.map((kind, i) => {
        const label = names.get(kind)!;
        const symbol =
          kind === "page:history"
            ? "history"
            : kind === "page:publish"
              ? "publish"
              : kind === "person" ||
                  kind === "time" ||
                  kind === "outline" ||
                  kind === "idea" ||
                  kind === "world"
                ? kind
                : "other";
        const hint =
          kind === "page:history"
            ? book?.recording === false
              ? "记录已关闭"
              : desk?.lastAction
            : kind === "page:publish"
              ? book?.lastChapter
              : desk?.materials[kind];
        return (
          <button
            key={kind}
            className={"lake-destination at-" + positions[i][0]}
            aria-label={label}
            title={hint ? label + " · " + hint : label}
            onClick={() => void visit(kind)}
          >
            <i>
              <Sign name={symbol} />
            </i>
            <b>{label}</b>
            {hint && <small>{hint}</small>}
          </button>
        );
      })}
    </nav>
  );
}

function Home({
  studio,
  book,
  write,
  parting,
}: Leaf & Write & { parting: boolean }) {
  const desk = useDesk(studio, parting ? undefined : book);
  const recent = studio.recentBooks();
  const other = recent.find((item) => item.id !== book?.id);
  return (
    <main className="lake-home">
      <div className="lake-actions">
        <div className="lake-action-leaf" aria-hidden="true">
          <Ripples />
        </div>
        <Compass studio={studio} book={book} desk={desk} write={write} />
      </div>
      <div className="lake-cover-leaf">
        <div className="lake-rim" aria-hidden="true" />
        <CoverLeaf studio={studio} book={book} desk={desk} />
        <div className="lake-bottom">
          <button
            className="shelf-toggle"
            onClick={() => void studio.go("shelf")}
          >
            <LibraryBig size={17} />
            全部作品
          </button>
          {other ? (
            <button
              className="lake-other"
              title={"切换至《" + other.details.title + "》"}
              onClick={() => studio.update({ deskId: other.id })}
            >
              <span>{other.details.title}</span> <ArrowRight size={16} />
            </button>
          ) : (
            <ImportButton studio={studio} className="lake-import" />
          )}
          <IconButton
            icon={Plus}
            label="新建作品"
            onClick={() => studio.show({ type: "create" })}
          />
        </div>
      </div>
    </main>
  );
}

export default function LakeView({ studio }: Props) {
  const {
    page,
    book,
    home,
    writing,
    parting,
    openingHeight,
    waiting,
    write,
    finish,
  } = useOpening(studio);
  return (
    <>
      {(home || parting) && (
        <div
          className="lake-shell on-lake"
          style={parting ? { height: openingHeight } : undefined}
          inert={parting}
          aria-hidden={parting || undefined}
          aria-busy={waiting || undefined}
          data-entry={parting ? "parting" : waiting ? "waiting" : undefined}
          onAnimationEnd={(e) => {
            if (
              parting &&
              e.animationName === "lake-open-actions" &&
              e.target instanceof Element &&
              e.target.classList.contains("lake-actions")
            )
              finish();
          }}
        >
          <Masthead studio={studio} />
          <Home
            studio={studio}
            key={book?.id}
            book={book}
            write={write}
            parting={parting}
          />
        </div>
      )}
      {writing && <LakeWriter studio={studio} />}
      {!home && !writing && (
        <div className="lake-shell">
          <Masthead studio={studio} />
          <main key={page} className="lake-page">
            <div className="lake-content">
              {page === "trash" && (
                <button
                  className="btn small"
                  onClick={() => void studio.go("shelf")}
                >
                  <ArrowLeft size={15} />
                  全部作品
                </button>
              )}
              <WorkspacePage studio={studio} />
            </div>
          </main>
        </div>
      )}
    </>
  );
}

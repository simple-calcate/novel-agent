import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type ButtonHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  CircleAlert,
  CloudOff,
  Ellipsis,
  FileUp,
  LoaderCircle,
  Moon,
  Search,
  Sun,
  X,
  type LucideIcon,
} from "lucide-react";
import { type Props, useStudio } from "../host/studio";
import type { Details } from "../host/protocol";
import { explain, touchInput } from "../host/bridge";
import { parseBackup, splitChapters } from "../host/text";

export function IconButton({
  icon: Icon,
  label,
  size = 18,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: LucideIcon;
  label: string;
  size?: number;
}) {
  return (
    <button
      type="button"
      className={"icon-btn " + className}
      title={label}
      aria-label={label}
      {...props}
    >
      <Icon size={size} />
    </button>
  );
}
export function Logo({ small = false }: { small?: boolean }) {
  return (
    <span className={"brand" + (small ? " small" : "")}>
      <img src="/mark.svg" alt="" />
      <strong>砚舟</strong>
    </span>
  );
}
export function Empty({
  icon: Icon,
  title,
  info,
  children,
}: {
  icon: LucideIcon;
  title: string;
  info?: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <Icon size={30} strokeWidth={1.45} />
      <strong>{title}</strong>
      {info && <p>{info}</p>}
      {children}
    </div>
  );
}
export function MenuItem({
  icon: Icon,
  children,
  onClick,
  danger,
  active,
  disabled,
}: {
  icon?: LucideIcon;
  children: ReactNode;
  onClick: () => void;
  danger?: boolean;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      className={
        "menu-item" + (danger ? " danger" : "") + (active ? " chosen" : "")
      }
      onClick={onClick}
    >
      {Icon && <Icon size={16} />}
      <span>{children}</span>
      {active && <Check size={15} />}
    </button>
  );
}
export function Menu({
  label,
  trigger,
  children,
  align = "right",
  className = "",
  menuClass = "",
}: {
  label: string;
  trigger?: ReactNode;
  children: ReactNode;
  align?: "left" | "right";
  className?: string;
  menuClass?: string;
}) {
  const [open, set] = useState(false);
  const button = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    if (!open || !button.current || !menu.current) return;
    const anchor = button.current,
      m = menu.current;
    const position = () => {
      const b = anchor.getBoundingClientRect();
      const w = m.offsetWidth,
        h = m.offsetHeight;
      m.style.left =
        Math.min(
          window.innerWidth - w - 10,
          Math.max(10, align === "right" ? b.right - w : b.left),
        ) + "px";
      m.style.top =
        Math.max(
          8,
          b.bottom + 6 + h <= window.innerHeight ? b.bottom + 6 : b.top - h - 6,
        ) + "px";
    };
    position();
    const resize = () => (touchInput ? position() : set(false));
    const hide = (e: Event) => {
      if (
        !button.current?.contains(e.target as Node) &&
        !m.contains(e.target as Node)
      )
        set(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        set(false);
        button.current?.focus();
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const list = Array.from(
          m.querySelectorAll<HTMLButtonElement>("button:not([disabled])"),
        );
        const index = list.indexOf(document.activeElement as HTMLButtonElement);
        list[
          (list.length + index + (e.key === "ArrowUp" ? -1 : 1)) % list.length
        ]?.focus();
      }
    };
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("focusin", hide, true);
    document.addEventListener("keydown", key, true);
    window.addEventListener("resize", resize);
    if (!touchInput) document.addEventListener("scroll", hide, true);
    return () => {
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("focusin", hide, true);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", resize);
      document.removeEventListener("scroll", hide, true);
    };
  }, [open, align]);
  return (
    <>
      <button
        type="button"
        ref={button}
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        className={className || "icon-btn"}
        onClick={() => set((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") set(true);
        }}
      >
        {trigger ?? <Ellipsis size={18} />}
      </button>
      {open &&
        createPortal(
          <div
            className={"popup " + menuClass}
            role="menu"
            id={id}
            ref={menu}
            aria-label={label}
            onClick={(e) => {
              if ((e.target as HTMLElement).closest(".menu-item")) set(false);
            }}
          >
            {children}
          </div>,
          document.body,
        )}
    </>
  );
}
export function Dialog({
  studio,
  title,
  sub,
  children,
  className = "",
}: Props & {
  title: string;
  sub?: string;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { busy, toast, modal } = useStudio(studio);
  const uid = useId();
  useLayoutEffect(() => {
    const d = ref.current!;
    d.showModal();
    d.querySelector<HTMLElement>("[data-first]")?.focus();
    return () => {
      d.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={"dialog " + className}
      aria-labelledby={uid}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) studio.close();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current && !busy) {
          const r = ref.current!.getBoundingClientRect();
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            studio.close();
        }
      }}
    >
      <header>
        <div>
          <h2 id={uid}>{title}</h2>
          {sub && <p>{sub}</p>}
        </div>
        {modal?.type === "publish" && toast && !toast.error && (
          <span className="publish-notice" role="status">
            <Check size={15} />
            {toast.message}
          </span>
        )}
        <IconButton
          icon={X}
          label="关闭"
          onClick={() => studio.close()}
          disabled={busy}
        />
      </header>
      {children}
      {toast?.error && (
        <div className="dialog-alert" role="alert">
          <CircleAlert size={16} />
          {toast.message}
        </div>
      )}
    </dialog>
  );
}
export function Footer({
  studio,
  text,
  disabled = false,
  danger = false,
  children,
}: Props & {
  text: string;
  disabled?: boolean;
  danger?: boolean;
  children?: ReactNode;
}) {
  const { busy } = useStudio(studio);
  return (
    <footer className="dialog-footer">
      {children}
      <span className="spacer" />
      <button
        disabled={busy}
        className="btn"
        type="button"
        onClick={() => studio.close()}
      >
        取消
      </button>
      <button
        disabled={disabled || busy}
        className={"btn " + (danger ? "destructive" : "primary")}
        type="submit"
      >
        {busy && <LoaderCircle className="spin" size={16} />}
        {text}
      </button>
    </footer>
  );
}
export function SwitchControl({
  disabled,
  on,
  onChange,
  label,
}: {
  disabled?: boolean;
  on: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      className="switch"
      disabled={disabled}
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onChange}
    >
      <span />
    </button>
  );
}
export function Notice({ studio }: Props) {
  const { toast, modal } = useStudio(studio);
  return toast && !modal ? (
    <div
      className={"toast" + (toast.error ? " toast-error" : "")}
      role={toast.error ? "alert" : "status"}
    >
      {toast.error ? <CircleAlert size={17} /> : <Check size={17} />}
      <span>{toast.message}</span>
      <button
        aria-label="关闭提示"
        onClick={() => studio.update({ toast: null })}
      >
        <X size={14} />
      </button>
    </div>
  ) : null;
}
export const covers = [
  { id: "jade", name: "青山" },
  { id: "tide", name: "潮汐" },
  { id: "citrus", name: "橘夏" },
  { id: "ink", name: "松墨" },
  { id: "linen", name: "素绢" },
  { id: "rose", name: "赭石" },
  { id: "lake", name: "湖蓝" },
];
export function Cover({
  details,
  mini = false,
}: {
  details: Pick<Details, "cover" | "title">;
  mini?: boolean;
}) {
  const { title, cover } = details;
  const count = Array.from(title).length;
  const display =
    count > 18 ? Array.from(title).slice(0, 17).join("") + "…" : title;
  const style = {
    "--title-ratio":
      (count <= 4 ? 17 : count <= 5 ? 14 : count <= 8 ? 10 : 8) + "cqw",
  } as CSSProperties;
  return (
    <div
      aria-hidden
      className={
        "cover cover-" +
        cover +
        (mini ? " miniature" : "") +
        (count > 8 ? " long-title" : "")
      }
      style={style}
    >
      <div className="cover-art" />
      {!mini && (
        <div className="cover-type">
          <strong>{display}</strong>
          <i />
        </div>
      )}
    </div>
  );
}
export function ImportButton({
  studio,
  className = "btn",
}: Props & { className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept=".txt,.md,.markdown,.json,text/plain,text/markdown,application/json"
        aria-label="选择 TXT、Markdown 文稿或 JSON 作品备份"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          e.target.value = "";
          try {
            if (file.size > 48 * 1024 * 1024)
              throw Error("请拆分为小于 48 MiB 的文稿。");
            let text;
            const bytes = await file.arrayBuffer();
            try {
              text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
            } catch {
              text = new TextDecoder("gb18030", { fatal: true }).decode(bytes);
            }
            if (/\.json$/i.test(file.name)) {
              const backup = parseBackup(text);
              studio.show({
                type: "create",
                imported: {
                  title: backup.snapshot.doc.details.title,
                  chapters: [],
                  backup,
                },
              });
              return;
            }
            const imported = {
              title: Array.from(file.name.replace(/\.(txt|md|markdown)$/i, ""))
                .slice(0, 100)
                .join(""),
              chapters: splitChapters(text, /\.m(d|arkdown)$/i.test(file.name)),
            };
            studio.show({ type: "create", imported });
          } catch (err) {
            studio.toast(explain(err), true);
          }
        }}
      />
      <button
        className={className}
        onClick={() => input.current?.click()}
        title="从 TXT、Markdown 或 JSON 作品备份导入"
      >
        <FileUp size={17} />
        导入文稿
      </button>
    </>
  );
}
export function ThemeButton({ studio }: Props) {
  const { prefs } = useStudio(studio);
  return (
    <IconButton
      icon={prefs.theme === "night" ? Sun : Moon}
      label={prefs.theme === "night" ? "切换到日间模式" : "切换到夜间模式"}
      onClick={() => studio.toggleTheme()}
    />
  );
}
export function SearchControl({ studio }: Props) {
  return (
    <button
      className="search-control"
      aria-label="全局搜索"
      onClick={() => studio.show({ type: "search" })}
    >
      <Search size={16} />
      <span>搜索作品、正文或素材</span>
      {studio.keyLabel("search") && <kbd>{studio.keyLabel("search")}</kbd>}
    </button>
  );
}
export function Ready({ studio }: Props) {
  return (
    <button
      className="ready"
      onClick={() => studio.show({ type: "settings", tab: "system" })}
      title={
        studio.boot.plan.modules.length +
        " 个模块已通过启动检查，查看装配计划与接口"
      }
    >
      <i />
      本地就绪
      <ChevronDown size={14} />
    </button>
  );
}
export function SaveStatus({ studio }: Props) {
  const { status, project } = useStudio(studio);
  if (project?.revision === 0 && status.state === "saved")
    return <span className="save-indicator">落笔后自动保存</span>;
  const error = status.state === "error";
  if (error || !status.durable)
    return (
      <button
        className="save-indicator failure"
        onClick={() => studio.show({ type: "recovery" })}
      >
        <CloudOff size={15} />
        {error ? "保存失败" : "暂存空间不足"}
      </button>
    );
  return (
    <span className="save-indicator">
      {status.state === "saving" ? (
        <LoaderCircle className="spin" size={14} />
      ) : (
        <Check size={15} />
      )}
      <span>{status.state === "saving" ? "正在保存" : "已保存到本机"}</span>
    </span>
  );
}

import type { Studio } from "./studio";
import type { Renderer } from "./views";
import { chord, matchCommand, type Command } from "./shortcuts";

type Action = Command | "undo" | "redo";
type Source = "keyboard" | "touch" | "view";

// Views can trigger an action by intent. The keyboard and touch adapters
// translate their own controls, and never need to synthesize input events.
export function execute(
  studio: Studio,
  id: Action,
  source: Source = "view",
): boolean {
  const { project, busy, modal, reading, returnTo } = studio.get();
  if (busy || modal) return false;
  if (source === "touch" && project && studio.buffer.view?.composing) {
    studio.toast("请先选定正在输入的字。");
    return false;
  }
  if (id === "assistant") studio.assistant();
  else if (id === "preview" || id === "publish") {
    if (!project) return false;
    if (id === "preview") studio.read();
    else studio.show({ type: "publish" });
  } else if (reading) return false;
  else if (id === "search") studio.show({ type: "search" });
  else if (id === "blank") void studio.blank();
  else if (id === "create")
    studio.show({ type: project ? "chapter" : "create" });
  else {
    if (!project) return false;
    switch (id) {
      case "save":
        void studio.save();
        break;
      case "back":
        if (!returnTo) return false;
        void studio.back();
        break;
      case "next":
        studio.nextChapter();
        break;
      case "thought":
        studio.comment();
        break;
      case "prose":
        studio.buffer.paragraph(true);
        break;
      case "convert":
        studio.buffer.toggleComment();
        break;
      case "undo":
        studio.buffer.undo();
        break;
      case "redo":
        studio.buffer.redo();
        break;
      case "person":
      case "outline":
      case "world":
      case "time":
      case "extra":
        if (!studio.buffer.mention(id))
          studio.toast(
            source === "touch"
              ? "请在一段正文中选一个短名称，或轻点放置光标。"
              : "在正文里选一个短名称，就能在原段下方补充说明。",
          );
        break;
      case "focus":
        studio.toggleFocus();
        break;
      case "find":
        studio.buffer.find();
        break;
      case "materials":
        studio.lookupMaterials();
        break;
      case "history":
        studio.togglePanel("history");
        break;
      case "catalog":
        studio.toggleCatalog();
        break;
      default:
        id satisfies never;
        return false;
    }
  }
  return true;
}

export function bindKeyboard(
  studio: Studio,
  views: ReadonlyMap<string, Renderer>,
) {
  const keys = (e: KeyboardEvent) => {
    const {
      project,
      modal,
      focus,
      panel,
      busy,
      reading,
      assistantOpen,
      prefs,
    } = studio.get();
    if (
      busy ||
      modal ||
      e.isComposing ||
      e.keyCode === 229 ||
      e.defaultPrevented
    )
      return;
    const custom = views.get(prefs.view)?.shortcut;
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
    const { modal, busy, prefs } = studio.get();
    if (
      modal ||
      e.defaultPrevented ||
      e.isComposing ||
      e.keyCode === 229 ||
      views.get(prefs.view)?.shortcut
    )
      return;
    const id = matchCommand(prefs.shortcuts, chord(e));
    if (!id) return;
    if (busy) {
      if (!studio.queueLibraryCommand(id)) return;
    } else {
      if (
        id !== "assistant" &&
        e.target instanceof Element &&
        e.target.closest(
          "input,select,textarea,[contenteditable=true]:not(.cm-content)",
        )
      )
        return;
      if (!execute(studio, id, "keyboard")) return;
    }
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener("keydown", reserved, true);
  window.addEventListener("keydown", keys);
  return () => {
    window.removeEventListener("keydown", keys);
    window.removeEventListener("keydown", reserved, true);
  };
}

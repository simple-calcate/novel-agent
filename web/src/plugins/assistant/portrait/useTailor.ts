import { useLayoutEffect, useState } from "react";
import { explain } from "../../../host/bridge";
import type { Studio } from "../../../host/studio";
import { shortDescription } from "./language";
import type { Model } from "../connection";
import { original, same, type Profile } from "./profile";
import {
  active,
  favorites,
  useCloset,
  wardrobe,
  type Wardrobe,
} from "./wardrobe";
import {
  castRequest,
  animatedVersion,
  byName,
  design,
  requestFor,
  type LocalDesignTurn,
} from "./designer";

export function useTailor(
  studio: Studio,
  model: Model,
  latest: LocalDesignTurn | undefined,
) {
  const closet = useCloset(studio);
  const book = studio.get().project?.doc.id;
  const live = active(closet, book);
  const saved = favorites(closet, book);
  // If the author tries several versions and puts on an earlier one,
  // a short follow-up should refer to that choice, not the newest preview.
  const [selectedAt, select] = useState<LocalDesignTurn>();
  const last =
    latest && selectedAt === latest
      ? live
      : (latest?.offer?.p ?? latest?.continuing);
  const [prior, remember] = useState<ReturnType<Wardrobe["wear"]>>();
  const [shelf, open] = useState(false);
  const [manual, setMode] = useState<Profile | "writing">();
  useLayoutEffect(() => {
    if (studio.get().assistantName !== live.name)
      studio.update({ assistantName: live.name });
  }, [live.name, studio]);
  const reset = () => {
    open(false);
    setMode(undefined);
    remember(undefined);
    select(undefined);
  };
  const wear = (p: Profile) => {
    try {
      if (!same(live, p)) remember(wardrobe(studio).wear(p, book));
      select(latest);
      setMode(undefined);
      return true;
    } catch (e) {
      studio.toast(explain(e), true);
      return false;
    }
  };
  const undo =
    prior?.current === closet.current
      ? () => {
          try {
            prior.undo();
            select(latest);
            setMode(undefined);
            remember(undefined);
          } catch (e) {
            studio.toast(explain(e), true);
          }
        }
      : undefined;
  const isSaved = (p: Profile) => saved.some((f) => same(f, p));
  const save = (p: Profile) => {
    try {
      wardrobe(studio).favorite(p);
      return true;
    } catch (e) {
      studio.toast(explain(e), true);
      return false;
    }
  };
  const route = (text: string, desktop = false, editing?: Profile) => {
    if (!desktop && manual === "writing") return;
    const request = requestFor(
      text,
      live,
      last,
      saved,
      desktop ? editing : !manual || manual === "writing" ? undefined : manual,
    );
    if (
      !model.endpoint &&
      !request &&
      shortDescription(text) &&
      (desktop || !manual)
    ) {
      return { type: "design" as const, base: last ?? live };
    }
    return request;
  };
  const respond = async (
    request: NonNullable<ReturnType<typeof route>>,
    question: string,
    signal: AbortSignal,
  ): Promise<LocalDesignTurn> => {
    switch (request.type) {
      case "wear":
      case "reset": {
        const p = request.type === "reset" ? original : request.base;
        const applied = wear(p);
        return {
          continuing: applied && request.type === "wear" ? p : undefined,
          note: applied
            ? "换好了。我是" + p.name + "，接着写吧。"
            : "未能更换，原来的搭档还在。",
        };
      }
      case "save":
        return {
          continuing: request.base,
          note:
            isSaved(request.base) || save(request.base)
              ? "已收藏「" + request.base.name + "」。点头像就能找到。"
              : "暂时无法收藏。",
        };
      case "saved":
        return { offer: { p: request.base, source: "我的收藏" } };
      case "animate":
        return { offer: animatedVersion(request.base) };
      case "browse":
        return {
          note: "点头像就能选收藏、导入画稿，也可以直接告诉我想怎么改。",
          choose: "shelf",
        };
      case "cast":
        return castRequest(studio, question);
      case "design":
        return (
          byName(studio, question) ??
          design(request.base, question, model, signal)
        );
    }
  };
  return {
    live,
    saved,
    last,
    wear,
    save,
    undo,
    route,
    respond,
    isSaved,
    shelf,
    open,
    manual,
    setMode,
    reset,
  };
}

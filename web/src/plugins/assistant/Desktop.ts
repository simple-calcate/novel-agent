import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Studio, useStudio } from "../../host/studio";
import { newId } from "../../host/queue";
import { native, explain } from "../../host/bridge";
import {
  control,
  observe,
  type ConversationView,
  type DesktopAction,
  type MessageView,
} from "./floating";
import type { Access } from "./tools";

export async function floatPet(studio: Studio, enabled: boolean) {
  if (!native || studio.get().changingFloat) return;
  studio.update({ changingFloat: true });
  try {
    await control(enabled ? "enable" : "disable");
    studio.update({ floating: enabled });
    if (enabled && studio.get().assistantOpen) studio.assistant(false);
  } catch (e) {
    studio.toast(explain(e), true);
  } finally {
    studio.update({ changingFloat: false });
  }
}

interface Chat {
  live: ConversationView["live"];
  scene: ConversationView["scene"];
  adopt: (id: string) => void;
  model: string;
  scope: Access;
  waiting: boolean;
  turns: (Omit<MessageView, "drafts"> & { drafts: unknown[] })[];
  send: (text: string, base?: ConversationView["live"]) => Promise<void>;
  stop: () => void;
  reveal: (turn: string) => void;
}

// The second window gets only an explicit view of the conversation.
// All model and document operations still run in the main writer.
export function useDesktop(studio: Studio, chat: Chat) {
  const { project, prefs, focus, reading, modal, busy, floating } =
    useStudio(studio);
  const { scope, turns, model, waiting, live, scene } = chat;
  const [ready, bump] = useState(0);
  const session = useMemo(() => newId(), [scope]);
  const handler = useRef<(action: DesktopAction) => void>(() => {});
  const attached = native && floating;
  const hidden = focus || reading;
  const title = project?.doc.details.title ?? "书房";
  useLayoutEffect(() => {
    handler.current = (event) => {
      if (event.type === "closed") {
        studio.update({ floating: false });
        return;
      }
      if (event.type === "ready") {
        bump((x) => x + 1);
        return;
      }
      if (!attached || hidden) return;
      if (event.type === "return") {
        if (!busy && !modal) {
          chat.reveal(
            event.session === session &&
              event.turn &&
              turns.some((t) => t.id === event.turn)
              ? event.turn
              : "",
          );
          studio.assistant(true);
        }
        return;
      }
      if (event.session !== session) {
        bump((x) => x + 1);
        return;
      }
      if (event.type === "stop") {
        chat.stop();
        return;
      }
      if (event.type === "wear" && event.turn && !busy && !modal && !waiting) {
        chat.adopt(event.turn);
        bump((x) => x + 1);
        return;
      }
      if (
        event.type === "ask" &&
        event.text &&
        event.text.length <= 8000 &&
        !busy &&
        !modal &&
        !waiting &&
        scope.context === "none"
      ) {
        const base = event.turn
          ? turns.slice(-5).find((t) => t.id === event.turn)?.offer?.p
          : undefined;
        if (event.turn && !base) {
          bump((x) => x + 1);
          return;
        }
        void chat.send(event.text, base);
      } else bump((x) => x + 1);
    };
  });
  useEffect(() => {
    if (!native) return;
    return observe<DesktopAction>(
      "egret-action",
      (e) => handler.current(e),
      (e) => studio.toast(explain(e), true),
    );
  }, [studio]);
  useEffect(() => {
    if (!attached) return;
    void control(hidden ? "hide" : "show").catch((e) =>
      studio.toast(explain(e), true),
    );
  }, [studio, attached, hidden]);
  useEffect(() => {
    if (!attached || hidden) return;
    const view: ConversationView = {
      live,
      scene,
      session,
      book: title,
      model,
      theme: prefs.theme,
      waiting,
      disabled: busy || !!modal,
      review: scope.context !== "none",
      scope:
        [
          scope.prose && "可查正文",
          scope.materials && "可查素材",
          (scope.materials || scope.prose) && scope.notes && "含思路",
        ]
          .filter(Boolean)
          .join(" · ") || "只发对话",
      turns: turns.slice(-5).map((t) => ({
        id: t.id,
        question: t.question,
        offer: t.offer,
        choose: t.choose,
        note: t.note,
        answer: t.answer?.slice(0, 12000),
        error: t.error,
        uses: t.uses,
        drafts: t.drafts.length,
      })),
    };
    void control("sync", view).catch((e) => studio.toast(explain(e), true));
  }, [
    attached,
    hidden,
    live,
    scene,
    title,
    prefs.theme,
    ready,
    model,
    session,
    waiting,
    busy,
    modal,
    turns,
    scope,
    studio,
  ]);
}

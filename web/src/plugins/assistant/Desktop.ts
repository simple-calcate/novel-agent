import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type Studio, useStudio } from "../../host/studio";
import { newId } from "../../host/queue";
import { desktop, explain } from "../../host/bridge";
import {
  control,
  observe,
  type ConversationView,
  type DesktopAction,
} from "./floating";
import { changes, type SourceTurn } from "./transcript";
import type { Access } from "./tools";
import type { Mode } from "./agents/plan";
import type { Target } from "./agents/routing";

import { teamTarget } from "./agents/routing";
export async function floatPet(studio: Studio, enabled: boolean) {
  if (!desktop || studio.get().changingFloat) return;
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
  conversation: string;
  live: ConversationView["live"];
  scene: ConversationView["scene"];
  adopt: (id: string) => void;
  model: string;
  scope: Access;
  waiting: boolean;
  turns: SourceTurn[];
  active: ConversationView["active"];
  reviewLabel: string;
  reviewAlert: boolean;
  designId: string;
  send: (
    text: string,
    base?: ConversationView["live"],
    mode?: Mode,
    target?: Target,
  ) => Promise<boolean>;
  handle: (job: string, action: "stop" | "retry") => boolean;
  stop: () => void;
  reveal: (turn: string) => void;
}

// One clock across book changes and conversation remounts. A late IPC
// delivery from a previous session must never replace a newer snapshot.
let sequence = Math.floor(performance.timeOrigin * 1000);

// The second window gets only an explicit view of the conversation.
// All model and document operations still run in the main writer.
export function useDesktop(studio: Studio, chat: Chat) {
  const { project, prefs, focus, reading, modal, busy, floating } =
    useStudio(studio);
  const { scope, turns, model, waiting, live, scene, active, designId } = chat;
  const [received, ack] = useState<ConversationView["received"]>();
  const sent = useRef<
    | {
        session: string;
        ready: number;
        sequence: number;
        turns: SourceTurn[];
      }
    | undefined
  >(undefined);
  const [ready, bump] = useState(0);
  // Rotate the action token when access changes. The local reading
  // position and draft belong to the conversation, not its permissions.
  const session = useMemo(() => newId(), [scope, chat.conversation]);
  const handler = useRef<(action: DesktopAction) => void>(() => {});
  const attached = desktop && floating;
  const rhythm = useSyncExternalStore(
    studio.rhythm.subscribe,
    studio.rhythm.get,
  );
  const hidden =
    focus ||
    reading ||
    (prefs.autoFocus &&
      !prefs.writingKeep.includes("companion") &&
      rhythm.phase === "writing");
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
      if (!attached || hidden) {
        if (event.token) ack({ token: event.token, ok: false });
        return;
      }
      if (event.session !== session) {
        bump((x) => x + 1);
        return;
      }
      if (event.type === "return") {
        if (!busy && !modal) {
          chat.reveal(
            event.turn &&
              (event.turn === "follow" ||
                turns.some((t) => t.id === event.turn))
              ? event.turn
              : "",
          );
          studio.assistant(true);
        }
        return;
      }
      const job = event.job
        ? turns
            .flatMap((t) => (t.work?.revoked ? [] : (t.work?.jobs ?? [])))
            .find((j) => j.id === event.job)
        : undefined;
      if (event.type === "stop") {
        if (job) chat.handle(job.id, "stop");
        else if (!event.job) chat.stop();
        return;
      }
      if (
        event.type === "retry" &&
        job &&
        !busy &&
        !modal &&
        scope.context === "none"
      ) {
        chat.handle(job.id, "retry");
        return;
      }
      if (event.type === "wear" && event.turn && !busy && !modal && !designId) {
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
        scope.context === "none"
      ) {
        const base = event.turn
          ? turns.find((t) => t.id === event.turn)?.offer?.p
          : undefined;
        const token = event.token ?? "";
        const team = teamTarget(active);
        const to = job
          ? { job: job.id, name: job.name }
          : team && team.job === event.job
            ? team
            : undefined;
        if ((event.turn && !base) || (event.job && !to)) {
          ack({ token, ok: false });
          return;
        }
        void chat
          .send(event.text, base, event.mode, to)
          .then((ok) => ack({ token, ok }))
          .catch(() => ack({ token, ok: false }));
      } else if (event.token) ack({ token: event.token, ok: false });
      else bump((x) => x + 1);
    };
  });
  useEffect(() => {
    if (!desktop) return;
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
    if (!attached || hidden) {
      sent.current = undefined;
      return;
    }
    const prior =
      sent.current?.session === session && sent.current.ready === ready
        ? sent.current
        : undefined;
    const view: ConversationView = {
      conversation: chat.conversation,
      live,
      scene,
      session,
      book: title,
      model,
      theme: prefs.theme,
      waiting,
      received,
      active,
      designing: !!designId,
      reviewLabel: chat.reviewLabel,
      reviewAlert: chat.reviewAlert,
      hasBook: !!project,
      disabled: busy || !!modal,
      review: scope.context !== "none",
      scope:
        [
          scope.prose && "可查正文",
          scope.materials && "可查素材",
          scope.followups && "关联跟进",
          scope.plugins && "可编写插件",
          (scope.materials || scope.prose) && scope.notes && "含思路",
        ]
          .filter(Boolean)
          .join(" · ") || "只发对话",
      sequence: ++sequence,
      ...changes(turns, prior),
    };
    sent.current = { session, ready, sequence, turns };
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
    chat.conversation,
    waiting,
    busy,
    modal,
    turns,
    active,
    designId,
    received,
    chat.reviewLabel,
    chat.reviewAlert,
    !!project,
    scope,
    studio,
  ]);
}

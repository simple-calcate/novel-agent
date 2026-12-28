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
  type MessageView,
} from "./floating";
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
  live: ConversationView["live"];
  scene: ConversationView["scene"];
  adopt: (id: string) => void;
  model: string;
  scope: Access;
  waiting: boolean;
  turns: (Omit<MessageView, "drafts"> & { drafts: unknown[] })[];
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

// The second window gets only an explicit view of the conversation.
// All model and document operations still run in the main writer.
export function useDesktop(studio: Studio, chat: Chat) {
  const { project, prefs, focus, reading, modal, busy, floating } =
    useStudio(studio);
  const { scope, turns, model, waiting, live, scene, active, designId } = chat;
  const [received, ack] = useState<ConversationView["received"]>();
  const recent = useMemo(
    () => turns.filter((t, i) => i >= turns.length - 5 || t.work?.active),
    [turns],
  );
  const [ready, bump] = useState(0);
  const session = useMemo(() => newId(), [scope]);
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
      if (event.type === "return") {
        if (!busy && !modal) {
          chat.reveal(
            event.session === session && event.turn === "follow"
              ? "follow"
              : event.session === session &&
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
      const job = event.job
        ? recent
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
          ? turns.slice(-5).find((t) => t.id === event.turn)?.offer?.p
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
    if (!attached || hidden) return;
    const view: ConversationView = {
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
          (scope.materials || scope.prose) && scope.notes && "含思路",
        ]
          .filter(Boolean)
          .join(" · ") || "只发对话",
      turns: recent.map((t) => ({
        id: t.id,
        question: t.question,
        offer: t.offer,
        choose: t.choose,
        note: t.note,
        follow: t.follow,
        feedback: t.feedback,
        answer: t.answer?.slice(0, 12000),
        error: t.error,
        uses: t.uses,
        work: t.work && {
          ...t.work,
          jobs: t.work.jobs.map((j) => ({
            ...j,
            answer:
              j.role && t.work?.kind === "team"
                ? j.answer?.slice(0, 4500)
                : undefined,
            partial: j.partial?.slice(-1800),
            guides: j.guides.map((s) => s.slice(0, 400)),
          })),
        },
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
    recent,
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

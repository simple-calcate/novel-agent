import type { MessageView } from "./floating";

export type SourceTurn = Omit<MessageView, "drafts"> & { drafts: unknown[] };
export type Transcript = {
  session: string;
  sequence: number;
  turns: MessageView[];
};
export type Delivery = Transcript & { after?: number };

// Project only information meant for the second window. In particular
// local selection snapshots, character excerpts and editable proposals stay in the writer.
function project(t: SourceTurn): MessageView {
  return {
    id: t.id,
    question: t.question,
    offer: t.offer,
    choose: t.choose,
    note: t.note,
    follow: t.follow,
    feedback: t.feedback,
    answer: t.answer,
    error: t.error,
    uses: t.uses,
    work: t.work && {
      ...t.work,
      jobs: t.work.jobs.map((j) => ({
        ...j,
        answer: j.role && t.work?.kind === "team" ? j.answer : undefined,
        partial: j.partial?.slice(-1800),
      })),
    },
    drafts: t.drafts.length,
  };
}

// The main window appends immutable turns and replaces individual rows as
// tasks progress. A full copy is only needed on attachment or resync.
export function changes(
  turns: SourceTurn[],
  previous?: { turns: SourceTurn[]; sequence: number },
) {
  if (!previous || previous.turns.some((t, i) => t.id !== turns[i]?.id))
    return { turns: turns.map(project) };
  return {
    after: previous.sequence,
    turns: turns.filter((t, i) => t !== previous.turns[i]).map(project),
  };
}

export function receive(previous: Transcript | undefined, next: Delivery) {
  if (previous && previous.sequence >= next.sequence) return "stale";
  if (next.after === undefined) return next.turns;
  if (
    !previous ||
    previous.session !== next.session ||
    previous.sequence !== next.after
  )
    return "resync";
  if (!next.turns.length) return previous.turns;
  const byId = new Map(previous.turns.map((t) => [t.id, t]));
  for (const t of next.turns) byId.set(t.id, t);
  return [...byId.values()];
}

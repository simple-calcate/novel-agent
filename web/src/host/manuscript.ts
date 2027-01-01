import { call, RpcError } from "./bridge";
import type { Ack, Op, Project } from "./protocol";

// The outbox already owns edits and title changes. Only the committed word
// counts and version come back from the engine. Keep the directory identity
// for acknowledgements with no word-count changes (e.g. reading a note).
export function acknowledged(p: Project, ack: Ack): Project {
  const doc =
    Object.keys(ack.words).length === 0
      ? p.doc
      : {
          ...p.doc,
          chapters: p.doc.chapters.map((c) =>
            Object.hasOwn(ack.words, c.id)
              ? { ...c, words: ack.words[c.id] }
              : c,
          ),
        };
  return { ...p, revision: ack.revision, updatedAt: ack.updatedAt, doc };
}

export function visited(p: Project, chapter: string): Project {
  return { ...p, doc: { ...p.doc, active: chapter } };
}

const changed = () =>
  Error("操作已保存，其他窗口又更新了作品。请返回书房重新打开。");

export async function activeChapter(p: Project) {
  const chapter = p.doc.chapters.find((c) => c.id === p.doc.active);
  if (!chapter) throw Error("目录里找不到当前章节，请重新打开作品。");
  if (!p.revision) return { chapter, body: "" };
  const { body, revision } = await call("chapter.read", {
    id: p.doc.id,
    revision: p.revision,
    chapter: chapter.id,
  });
  if (revision !== p.revision) throw changed();
  return { chapter, body };
}

// Only visit has a single guaranteed effect on the directory. The versioned
// chapter read is still mandatory on retries, even after a lost receipt.
// Structural operations always reload the authoritative directory.
export async function committedChange(project: Project, op: Op) {
  const visit = op.type === "visit" && op.chapter !== project.doc.active;
  const next = visit
    ? visited(project, op.chapter)
    : await call("book.open", { id: project.doc.id });
  if (next.doc.id !== project.doc.id || next.revision !== project.revision)
    throw changed();
  if (next.doc.active === project.doc.active) return { next };
  try {
    return { next, page: await activeChapter(next) };
  } catch (error) {
    if (error instanceof RpcError && error.code === "conflict") throw changed();
    throw error;
  }
}

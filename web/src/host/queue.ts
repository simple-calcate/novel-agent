import { call, explain, RpcError } from "./bridge";
import type { Ack, Batch, Op, Step } from "./protocol";

export type Pending = {
  id: string;
  revision: number;
  session: string;
  sending: Batch | null;
  steps: Step[];
  firstPage?: Batch["firstPage"];
};
export function hasChanges(d: Pending) {
  return (
    d.steps.some((s) => s.op.type !== "gesture" && s.op.type !== "consult") ||
    !!d.sending?.steps.some(
      (s) => s.op.type !== "gesture" && s.op.type !== "consult",
    )
  );
}
export type Status = {
  state: "saved" | "saving" | "error";
  message: string;
  durable: boolean;
  code?: string;
};
export type Commit = (batch: Batch) => Promise<Ack>;
export const newId = () => crypto.randomUUID();
const defaultCommit: Commit = (batch) => call("manuscript.commit", batch);
const prefix = (workspace: string) => "yanzhou:outbox:" + workspace + ":";
export function draftKey(workspace: string, session: string) {
  return prefix(workspace) + session;
}

// Hold a lock for the life of this WebView. The browser releases the lock even
// if the page crashes, so a blocked live writer is distinct from an orphan.
export async function reserveDraft(key: string) {
  const locks = navigator.locks;
  if (!locks) return;
  await new Promise<void>((ready, reject) => {
    void locks
      .request(key, { ifAvailable: true }, (lock) => {
        if (!lock) throw Error("保存会话冲突，请重新打开书房。");
        ready();
        return new Promise<void>((release) => {
          window.addEventListener("pagehide", () => release(), { once: true });
        });
      })
      .catch(reject);
  });
}
export async function busyDraftKeys() {
  const locks = await navigator.locks?.query?.();
  return new Set(locks?.held?.map((lock) => lock.name));
}
export async function accessDraft(
  key: string,
  value: Pending,
  action: () => Promise<void>,
) {
  const run = async () => {
    if (localStorage.getItem(key) !== JSON.stringify(value))
      throw Error("草稿已在其他窗口改变，请刷新。");
    await action();
  };
  if (!navigator.locks) return run();
  await navigator.locks.request(key, { ifAvailable: true }, async (lock) => {
    if (!lock) throw Error("这个草稿仍在其他窗口中编辑，请先在原窗口保存。");
    await run();
  });
}
export function recoveryEntries(
  workspace: string,
  storage: Storage,
  ignore: string,
) {
  const drafts: { key: string; value: Pending }[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith(prefix(workspace)) && key !== ignore) {
      try {
        const value = JSON.parse(storage.getItem(key)!) as Pending;
        if (value.id && (value.sending || value.steps?.length))
          drafts.push({ key, value });
      } catch {
        /* An unreadable entry is never silently discarded. */
      }
    }
  }
  return drafts;
}
// The exact in-flight batch, including its ID, survives a lost response. id+revision
// protect against concurrent writers; a second tab is never allowed to overwrite blindly.
export class SaveQueue {
  private running: Promise<void> | null = null;
  private timer?: ReturnType<typeof setTimeout>;
  private durable = true;
  private failure = "";
  private code?: string;
  constructor(
    readonly data: Pending,
    readonly key: string,
    private storage: Storage,
    private notify: (state: Status, ack?: Ack) => void,
    private send: Commit = defaultCommit,
  ) {}
  get dirty() {
    return !!this.data.sending || this.data.steps.length !== 0;
  }
  get blocked() {
    return !!this.failure;
  }
  private backup() {
    try {
      if (this.dirty) this.storage.setItem(this.key, JSON.stringify(this.data));
      else this.storage.removeItem(this.key);
      this.durable = true;
    } catch {
      this.durable = false;
    }
  }
  private signal(ack?: Ack) {
    this.notify(
      {
        state: this.failure ? "error" : this.dirty ? "saving" : "saved",
        message: this.failure,
        durable: this.durable,
        code: this.code,
      },
      ack,
    );
  }
  abandon() {
    if (this.running || !this.blocked)
      throw Error("当前批次正在保存，暂时无法放弃。");
    clearTimeout(this.timer);
    this.storage.removeItem(this.key);
    this.data.steps = [];
    this.data.sending = null;
  }
  push(op: Op, at = Date.now()) {
    const first = !this.dirty;
    this.data.steps.push({ op, at });
    this.backup();
    if (first || !this.durable) this.signal();
    if (!this.running && !this.timer && !this.failure) {
      this.timer = setTimeout(
        () => {
          this.timer = undefined;
          void this.flush().catch(() => {});
        },
        this.durable ? 420 : 0,
      );
    }
  }
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.running) return this.running;
    if (!this.dirty) return Promise.resolve();
    this.failure = "";
    this.code = undefined;
    this.running = this.drain()
      .catch((err) => {
        this.failure = explain(err);
        this.code = err instanceof RpcError ? err.code : "unknown";
        this.signal();
        throw err;
      })
      .finally(() => {
        this.running = null;
        // A listener may enqueue an edit in a microtask between the last
        // acknowledgement and this callback. That edit has no timer yet.
        if (this.dirty && !this.blocked) return this.flush();
      });
    return this.running;
  }
  private async drain() {
    const d = this.data;
    while (this.dirty) {
      if (!d.sending) {
        d.sending = {
          id: d.id,
          ...(d.firstPage ? { firstPage: d.firstPage } : {}),
          revision: d.revision,
          session: d.session,
          requestId: newId(),
          steps: d.steps.splice(0, 1024),
        };
        this.backup();
      }
      const ack = await this.send(d.sending);
      d.revision = ack.revision;
      delete d.firstPage;
      d.sending = null;
      this.backup();
      this.signal(ack);
    }
  }
}

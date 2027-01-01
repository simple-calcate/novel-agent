import { Channel, invoke } from "@tauri-apps/api/core";
import { explain } from "./bridge";
import release from "./release.json";

export type Update = {
  version: string;
  platform: "android" | "linux-x86_64" | "windows-portable-x64" | "windows-x64";
  notes: string[];
  bytes: number;
  sha256: string;
  ready: boolean;
};
type InstallResult = "exiting" | "permission" | "opened";
type Phase = "idle" | "restoring" | "checking" | "downloading" | "installing";
type Options = { auto: boolean; download: boolean; checked: number };
type State = Options & {
  phase: Phase;
  received: number;
  available: Update | null;
  error?: string;
  result?: InstallResult;
};
const key = "yanzhou:updates:v1";
const day = 86400000;
const identity = ({ version, sha256 }: Update) => ({ version, sha256 });
const nativePort = {
  cached: () => invoke<Update | null>("update_cached"),
  check: () => invoke<Update | null>("update_check"),
  download: (update: Update, report: (bytes: number) => void) => {
    const progress = new Channel<number>();
    progress.onmessage = report;
    return invoke<Update>("update_download", { ...identity(update), progress });
  },
  cancel: () => invoke<void>("update_cancel"),
  install: (update: Update, backup: boolean) =>
    invoke<InstallResult>("update_install", { ...identity(update), backup }),
};

// The lifetime is the app session. Closing About, changing books and
// switching the entire frontend must not restart a transfer.
export class Updates {
  private state: State = {
    auto: true,
    download: false,
    checked: 0,
    phase: "idle",
    received: 0,
    available: null,
  };
  private listeners = new Set<() => void>();
  private lastAttempt = 0;
  private store?: Pick<Storage, "getItem" | "setItem">;
  private cancelling = false;
  constructor(private port = nativePort) {}
  get = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private change(patch: Partial<State>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }
  async restore(storage: Pick<Storage, "getItem" | "setItem">) {
    if (this.state.phase !== "idle") return;
    this.store = storage;
    try {
      const saved = JSON.parse(storage.getItem(key) ?? "{}");
      this.change({
        auto: saved.auto !== false,
        download: saved.download === true,
        checked:
          saved.version === release.version &&
          Number.isSafeInteger(saved.checked) &&
          saved.checked > 0 &&
          saved.checked <= Date.now()
            ? saved.checked
            : 0,
      });
    } catch {
      this.change({ auto: false, download: false });
    }
    this.change({ phase: "restoring" });
    try {
      this.change({ available: await this.port.cached() });
    } catch (error) {
      this.fail(error);
    } finally {
      this.change({ phase: "idle" });
    }
  }
  configure(patch: Partial<Options>) {
    const { auto, download, checked } = { ...this.state, ...patch };
    this.change({ auto, download, checked });
    try {
      this.store?.setItem(
        key,
        JSON.stringify({ version: release.version, auto, download, checked }),
      );
    } catch {
      this.change({ error: "此设备无法保存更新偏好。" });
    }
  }
  private fail(error: unknown) {
    const code = (error as { code?: string })?.code;
    if (code === "update_cancel") return;
    const info = this.state.available;
    if (code === "update_integrity" && info)
      this.change({ available: { ...info, ready: false } });
    if (
      [
        "update_signature",
        "update_changed",
        "update_manifest",
        "update_missing",
      ].includes(code ?? "")
    )
      this.change({ available: null });
    this.change({ error: explain(error) });
  }
  async due(now = Date.now()) {
    if (
      !this.state.auto ||
      now - this.state.checked < day ||
      now - this.lastAttempt < 3600000
    )
      return;
    await this.check(true);
  }
  async check(background = false) {
    if (this.state.phase !== "idle") return;
    this.lastAttempt = Date.now();
    this.change({ phase: "checking", error: undefined, result: undefined });
    try {
      const available = await this.port.check();
      this.change({ available });
      this.configure({ checked: Date.now() });
    } catch (error) {
      this.fail(error);
      return;
    } finally {
      this.change({ phase: "idle" });
    }
    if (
      background &&
      this.state.auto &&
      this.state.download &&
      !this.cancelling
    )
      await this.download();
  }
  async download() {
    const { available, phase } = this.state;
    if (!available || available.ready || phase !== "idle") return;
    this.change({
      phase: "downloading",
      received: 0,
      error: undefined,
      result: undefined,
    });
    try {
      const update = await this.port.download(available, (received) => {
        if (
          this.state.phase === "downloading" &&
          this.state.available === available
        )
          this.change({ received });
      });
      this.change({ available: update });
    } catch (error) {
      this.fail(error);
    } finally {
      this.change({ phase: "idle" });
    }
  }
  async cancel() {
    if (!["checking", "downloading"].includes(this.state.phase)) return;
    this.cancelling = true;
    try {
      await this.port.cancel();
    } catch (error) {
      this.fail(error);
    } finally {
      this.cancelling = false;
    }
  }
  async install(confirmed: Update, backup: boolean, save: () => Promise<void>) {
    if (
      this.state.phase !== "idle" ||
      !confirmed.ready ||
      this.state.available !== confirmed
    )
      return;
    this.change({ phase: "installing", error: undefined, result: undefined });
    try {
      await save();
      const result = await this.port.install(confirmed, backup);
      this.change({ result });
    } catch (error) {
      this.fail(error);
    } finally {
      this.change({ phase: "idle" });
    }
  }
  mount() {
    void this.restore(localStorage);
    const check = () => {
      if (!document.hidden) void this.due();
    };
    const timer = window.setTimeout(check, 20000);
    const recurring = window.setInterval(check, 3600000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(recurring);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
    };
  }
}

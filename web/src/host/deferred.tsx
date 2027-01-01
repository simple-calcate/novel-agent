import {
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from "react";

type State<P> =
  | { status: "loading" }
  | { status: "ready"; View: ComponentType<P> }
  | { status: "failed" };

// One request per feature, regardless of the entry point. Start only after
// mount, and expose readiness directly instead of suspending the entire
// overlay. Late imports never call setState on a closed dialog.
export function deferred<P extends object>(
  load: () => Promise<{ default: ComponentType<P> }>,
  pending: ReactNode,
  failed: (props: P, retry: () => void) => ReactNode,
) {
  let state: State<P> = { status: "loading" };
  let running = false;
  const listeners = new Set<() => void>();
  const snapshot = () => state;
  function publish(next: State<P>) {
    state = next;
    listeners.forEach((notify) => notify());
  }
  async function start() {
    if (running || state.status === "ready") return;
    running = true;
    if (state.status === "failed") publish({ status: "loading" });
    try {
      const { default: View } = await load();
      if (typeof View !== "function") throw Error("模块缺少界面入口。");
      publish({ status: "ready", View });
    } catch {
      publish({ status: "failed" });
    } finally {
      running = false;
    }
  }
  function subscribe(notify: () => void) {
    listeners.add(notify);
    if (state.status === "loading") void start();
    return () => {
      listeners.delete(notify);
    };
  }
  return function Deferred(props: P) {
    const value = useSyncExternalStore(subscribe, snapshot);
    if (value.status === "ready") return <value.View {...props} />;
    if (value.status === "failed") return failed(props, start);
    return pending;
  };
}

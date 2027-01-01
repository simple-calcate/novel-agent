import { useState } from "react";
import { deferred } from "../../host/deferred";
import type { Methods } from "../../host/protocol";
import { useStudio, type Props } from "../../host/studio";

// A replacement engine can supply these methods from any named module.
export const assistantMethods = [
  "assistant.tools",
  "assistant.search",
  "assistant.followups",
  "assistant.remember",
  "assistant.topics",
  "assistant.recall",
  "assistant.lookup",
  "assistant.checkpoint",
  "chapter.read",
] as const satisfies readonly (keyof Methods)[];
export const unavailable = "当前引擎未提供完整的写作助手接口。";

function Unavailable({ studio }: Props) {
  const { assistantOpen, modal } = useStudio(studio);
  if (modal || !assistantOpen) return null;
  return (
    <div className="toast toast-error" role="alert">
      {unavailable}
      <button onClick={() => studio.assistant(false)}>关闭</button>
    </div>
  );
}

function Offline({ studio, retry }: Props & { retry: () => void }) {
  const { assistantOpen, modal } = useStudio(studio);
  const [dismissed, dismiss] = useState(false);
  if (modal || (dismissed && !assistantOpen)) return null;
  return (
    <div className="toast toast-error" role="alert">
      写作助手未能加载
      <button onClick={retry}>重试</button>
      <button
        onClick={() => {
          dismiss(true);
          studio.assistant(false);
        }}
      >
        关闭
      </button>
    </div>
  );
}
const Panel = deferred(
  () => import("./Assistant"),
  null,
  (props, retry) => <Offline {...props} retry={retry} />,
);

export function Assistant({ studio }: Props) {
  return studio.supports(...assistantMethods) ? (
    <Panel studio={studio} />
  ) : (
    <Unavailable studio={studio} />
  );
}

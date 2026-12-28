import { memo } from "react";
import { type Props, useMetrics } from "../../host/studio";
import { BookOpen, ChevronDown } from "lucide-react";
import { cursor, selectionText, type Access as Scope } from "./tools";

export const Access = memo(function Access({
  studio,
  scope,
  onChange,
  tools,
  locked,
}: Props & {
  scope: Scope;
  onChange: (access: Scope) => void;
  tools: boolean;
  locked: boolean;
}) {
  const metrics = useMetrics(studio);
  const place = cursor(studio);
  const hasSelection = !!place && place.to !== place.from;
  const snippet = place && selectionText(place, scope);
  const permissions = [
    scope.context === "selection"
      ? "选文"
      : scope.context === "nearby"
        ? "附近正文"
        : "",
    scope.prose && "可查正文",
    scope.materials && "可查素材",
    scope.notes && "含思路",
  ].filter(Boolean);
  return (
    <details
      className="ai-access"
      open={scope.context === "selection" || undefined}
    >
      <summary>
        <BookOpen size={14} />
        {permissions.join(" · ") || "只发对话"}
        <ChevronDown size={13} />
      </summary>
      <fieldset disabled={locked}>
        <div className="chips">
          <button
            aria-pressed={scope.context === "none"}
            onClick={() => onChange({ ...scope, context: "none" })}
          >
            不附文稿
          </button>
          <button
            aria-pressed={scope.context === "selection"}
            disabled={!hasSelection}
            onClick={() => onChange({ ...scope, context: "selection" })}
          >
            选文{metrics.selected > 0 ? " · " + metrics.selected + " 字" : ""}
          </button>
          <button
            aria-pressed={scope.context === "nearby"}
            onClick={() => onChange({ ...scope, context: "nearby" })}
          >
            光标附近
          </button>
        </div>
        {scope.context !== "none" && (
          <p className="access-preview">
            {snippet ||
              (scope.context === "selection" && hasSelection && !scope.notes
                ? "选区里没有正文。思路已隐藏，勾选下方的「包含随文思路」可预览。"
                : "暂时没有可分享的文字")}
          </p>
        )}
        {tools && (
          <>
            <label>
              <input
                type="checkbox"
                checked={scope.materials}
                onChange={() =>
                  onChange({ ...scope, materials: !scope.materials })
                }
              />
              允许查本书素材
            </label>
            <label>
              <input
                type="checkbox"
                checked={scope.prose}
                onChange={() => onChange({ ...scope, prose: !scope.prose })}
              />
              允许查目录、读章节和搜索正文
            </label>
          </>
        )}
        <label>
          <input
            type="checkbox"
            checked={scope.notes}
            onChange={() => onChange({ ...scope, notes: !scope.notes })}
          />
          在以上范围内包含随文思路
        </label>
        <small>限本书本次对话。改变授权后，旧对话不再随问题发送。</small>
      </fieldset>
    </details>
  );
});

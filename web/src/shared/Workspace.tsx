import { Publication } from "../plugins/publish/entry";
import { type Props, useStudio } from "../host/studio";
import { AllCards, HistoryPage } from "./Notebook";
import { Library } from "./Library";

import { GrowthPage } from "./Growth";

export const destinations = [
  { id: "library", name: "我的书房", short: "书房" },
  { id: "cards", name: "作品素材", short: "素材" },
  { id: "history", name: "创作轨迹", short: "轨迹" },
  { id: "growth", name: "成长记录", short: "成长" },
  { id: "publish", name: "章节发布", short: "发布" },
] as const;

export function WorkspacePage({
  studio,
  compact,
}: Props & { compact?: boolean }) {
  const { page } = useStudio(studio);
  if (page === "cards") return <AllCards studio={studio} />;
  if (page === "history") return <HistoryPage studio={studio} />;
  if (page === "growth") return <GrowthPage studio={studio} />;
  if (page === "publish") return <Publication studio={studio} />;
  return <Library studio={studio} compact={compact} />;
}

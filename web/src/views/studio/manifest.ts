import { writingMethods, type Presentation } from "../../host/views";
export default {
  id: "studio",
  priority: 50,
  name: "山水书房",
  description: "图书封面、章节目录与侧边素材，适合长篇创作。",
  api: 1,
  requires: writingMethods,
  load: () => import("./StudioView"),
} satisfies Presentation;

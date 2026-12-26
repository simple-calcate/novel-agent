import { writingMethods, type Presentation } from "../../host/views";
export default {
  id: "folio",
  name: "素笺",
  description: "紧凑的作品清单，单栏写作，按需展开工具。",
  api: 1,
  requires: writingMethods,
  load: () => import("./FolioView"),
} satisfies Presentation;

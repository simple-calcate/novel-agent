import { writingMethods, type Presentation } from "../../host/views";
import { Options } from "./Options";
export default {
  Options,
  id: "lake",
  priority: 100,
  timeline: "split",
  name: "镜湖",
  description: "左页是封面，右页围绕写作展开。点「写正文」续写当前章节。",
  api: 1,
  requires: writingMethods,
  load: () => import("./LakeView"),
} satisfies Presentation;

import { deferred } from "../../host/deferred";

export const Publication = deferred(
  () => import("./Publication"),
  <p className="dialog-body" role="status">
    正在读取章节…
  </p>,
  (_props, retry) => (
    <div className="dialog-body" role="alert">
      <p>发布工具暂时无法打开。你可以回到稿纸继续写作。</p>
      <button className="btn" onClick={retry}>
        重新加载发布工具
      </button>
    </div>
  ),
);

import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowUpRight,
  CheckCircle2,
  Download,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { native, android, openExternal } from "../host/bridge";
import { type Props, useStudio } from "../host/studio";
import type { Update } from "../host/updates";
import release from "../host/release.json";
import people from "./contributors.json";
import { SwitchControl } from "./ui";
import "./about.css";

const repo = "https://github.com/simple-calcate/novel-agent";
const platforms = {
  "windows-x64": "Windows 安装版",
  "windows-portable-x64": "Windows 便携版",
  "linux-x86_64": "Linux 桌面版",
  android: "Android 14 及以上",
};
const size = (bytes: number) => (bytes / 1048576).toFixed(1) + " MB";

function Portraits({ studio }: Props) {
  return (
    <section className="credits" aria-labelledby="credits-title">
      <h3 id="credits-title">项目贡献者</h3>
      <div className="credits-portraits">
        {people.map((person) => (
          <button
            key={person.id}
            className="credits-person"
            aria-label={
              "查看 " +
              person.name +
              " 的 GitHub 主页，" +
              person.count +
              " 次提交"
            }
            onClick={() =>
              void studio.guard(() =>
                openExternal(new URL("https://github.com/" + person.name)),
              )
            }
          >
            <span className="credits-halo" style={{ width: person.size }}>
              <img
                src={"/contributors/" + person.avatar}
                width={person.size}
                height={person.size}
                alt={person.name}
              />
            </span>
            <strong>
              {person.name}
              <ArrowUpRight size={13} />
            </strong>
            <small>{person.count} 次提交</small>
          </button>
        ))}
      </div>
      <p>头像大小随个人提交次数变化，名单随版本更新。</p>
    </section>
  );
}

function UpdatePanel({ studio }: Props) {
  const updater = studio.updates;
  const data = useSyncExternalStore(updater.subscribe, updater.get);
  const { busy } = useStudio(studio);
  const [confirmed, confirm] = useState<Update>();
  const [backup, setBackup] = useState(true);
  const { phase, available, checked, error, result } = data;
  const checking = phase === "checking" || phase === "restoring";
  const downloading = phase === "downloading";
  const installing = phase === "installing";
  const locked = busy || phase !== "idle";
  const confirmOpen = !!available && confirmed === available;
  const confirmation = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (confirmOpen) confirmation.current?.scrollIntoView({ block: "nearest" });
  }, [confirmOpen, result]);
  const checkedAt = checked
    ? new Date(checked).toLocaleString("zh-CN", {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
  const title = checking
    ? "正在检查版本"
    : available
      ? "发现新版本 v" + available.version
      : error
        ? "检查未完成"
        : checked
          ? "已是最新版本"
          : "版本更新";
  return (
    <section aria-label="版本更新" className="about-updates">
      <div className="update-heading">
        <div role="status">
          <h3>{title}</h3>
          <p className="tip">
            {available
              ? platforms[available.platform] + " · " + size(available.bytes)
              : checked
                ? "上次检查 " + checkedAt
                : "从 GitHub 检查新版本"}
          </p>
        </div>
        {phase === "checking" || downloading ? (
          <button className="link" onClick={() => void updater.cancel()}>
            取消{downloading ? "下载" : "检查"}
          </button>
        ) : (
          <button
            className="btn small"
            disabled={locked}
            onClick={() => void updater.check()}
          >
            {checking ? (
              <LoaderCircle size={15} className="spin" />
            ) : (
              <RefreshCw size={15} />
            )}
            检查更新
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="update-error">
          {error}
        </p>
      )}
      {available && !checking && (
        <section className="update-offer">
          {available.notes.length > 0 && (
            <ul>
              {available.notes.map((text, index) => (
                <li key={index}>{text}</li>
              ))}
            </ul>
          )}
          <details>
            <summary>
              <ShieldCheck size={16} />
              {available.ready ? "签名与安装包校验通过" : "发布清单签名已通过"}
            </summary>
            <p>Ed25519 · SHA-256</p>
            <code>{available.sha256}</code>
          </details>
          {downloading ? (
            <div className="update-progress" role="status">
              <progress
                value={data.received}
                max={available.bytes}
                aria-label="下载进度"
              />
              <span>
                {data.received === available.bytes
                  ? "正在校验"
                  : size(data.received) + " / " + size(available.bytes)}
              </span>
            </div>
          ) : !available.ready ? (
            <button
              className="btn primary"
              disabled={locked}
              onClick={() => void updater.download()}
            >
              <Download size={16} />
              下载并校验
            </button>
          ) : confirmOpen ? (
            <div className="update-confirm" ref={confirmation}>
              <p>
                {android
                  ? "先保存书稿并复核安装包。请在系统安装界面确认更新。"
                  : "将保存书稿，复核安装包并关闭砚舟。"}
                {available.platform === "windows-x64"
                  ? "请按安装向导完成升级。"
                  : !android
                    ? "升级后会重新打开书房。"
                    : ""}
              </p>
              <label className="check">
                <input
                  type="checkbox"
                  checked={backup}
                  disabled={locked}
                  onChange={(e) => setBackup(e.target.checked)}
                />
                在本机保留更新前的书房备份
              </label>
              {backup && (
                <p className="tip">
                  在书房目录保留一份明文数据库
                  pre-update.sqlite3，替换上次的备份。
                </p>
              )}
              {result === "permission" && (
                <p role="status">
                  请在系统中允许砚舟安装应用，返回后再点「保存并安装」。
                </p>
              )}
              {result === "opened" && (
                <p role="status">
                  已交给安卓安装程序。若取消了安装，可以重新打开。
                </p>
              )}
              <div>
                <button
                  className="btn ghost"
                  disabled={locked}
                  onClick={() => confirm(undefined)}
                >
                  稍后
                </button>
                <button
                  className="btn primary"
                  disabled={locked}
                  onClick={() =>
                    void studio.guard(() =>
                      updater.install(available, backup, () =>
                        studio.saveForUpdate(),
                      ),
                    )
                  }
                >
                  {installing ? (
                    <>
                      <LoaderCircle className="spin" size={16} />
                      正在复核
                    </>
                  ) : (
                    "保存并安装"
                  )}
                </button>
              </div>
            </div>
          ) : (
            <button
              className="btn primary"
              disabled={locked}
              onClick={() => confirm(available)}
            >
              <CheckCircle2 size={16} />
              安装更新
            </button>
          )}
        </section>
      )}
      <div className="update-choice">
        <div>
          <strong>自动检查更新</strong>
          <p className="tip">每天检查一次，只在设置处提醒。</p>
        </div>
        <SwitchControl
          label="自动检查更新"
          disabled={installing}
          on={data.auto}
          onChange={() => updater.configure({ auto: !data.auto })}
        />
      </div>
      {data.auto && (
        <div className="update-choice">
          <div>
            <strong>自动下载更新</strong>
            <p className="tip">
              {android ? "可能使用移动流量，" : "后台下载，"}安装前会请你确认。
            </p>
          </div>
          <SwitchControl
            label="自动下载更新"
            disabled={installing}
            on={data.download}
            onChange={() => updater.configure({ download: !data.download })}
          />
        </div>
      )}
    </section>
  );
}
export function About({ studio }: Props) {
  const [notices, setNotices] = useState("");
  // Opening the update indicator should put its action within reach. Keep the
  // layout stable if a check completes while the author is reading this page.
  const [updateFirst] = useState(
    () => native && !!studio.updates.get().available,
  );
  return (
    <article className="about">
      <div className="about-brand">
        <img src="/mark.svg" alt="" width={50} height={50} />
        <div>
          <h3>砚舟</h3>
          <span>v{release.version}</span>
        </div>
        <button
          className="link"
          onClick={() => void studio.guard(() => openExternal(new URL(repo)))}
        >
          GitHub <ExternalLink size={14} />
        </button>
      </div>
      {!updateFirst && <Portraits studio={studio} />}
      {native ? (
        <UpdatePanel studio={studio} />
      ) : (
        <p className="tip">
          当前为本地网页版，可从发布页获取新版。安装客户端后可自动检查更新。
        </p>
      )}
      {updateFirst && <Portraits studio={studio} />}
      <footer>
        <button
          className="link"
          onClick={() =>
            void studio.guard(() => openExternal(new URL(repo + "/releases")))
          }
        >
          版本记录
          <ArrowUpRight size={14} />
        </button>
        <button
          className="link"
          onClick={() =>
            void studio.guard(() => openExternal(new URL(repo + "/issues")))
          }
        >
          反馈问题
          <ArrowUpRight size={14} />
        </button>
      </footer>
      <details
        className="tokenizer-notices"
        onToggle={(e) => {
          if (e.currentTarget.open && !notices)
            void import("./tokenizers.txt?raw")
              .then((m) => setNotices(m.default))
              .catch(() =>
                studio.toast("未能读取许可文本，请重新打开。", true),
              );
        }}
      >
        <summary>本机分词器与词表许可</summary>
        <pre tabIndex={0}>{notices || "正在读取…"}</pre>
      </details>
    </article>
  );
}

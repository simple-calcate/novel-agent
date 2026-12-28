import { useEffect, useState, useSyncExternalStore } from "react";
import { type Preferences, type Props, useStudio } from "../host/studio";
import type { Growth } from "../host/protocol";
import { number } from "../host/text";
import type { PassageStats } from "./rhythm";
import type { PauseItem } from "./rhythmOptions";

const pad = (n: number) => String(n).padStart(2, "0");
export function duration(ms: number) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  return (
    (seconds >= 3600 ? Math.floor(seconds / 3600) + ":" : "") +
    pad(Math.floor(seconds / 60) % 60) +
    ":" +
    pad(seconds % 60)
  );
}
export function clock(ms: number) {
  const d = new Date(ms);
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(pad).join(":");
}

// A one-second tick belongs to the visible numbers alone. It never goes
// through Studio, the document transaction queue or a live region.
function useTime() {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) set(Date.now());
    };
    const timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return now;
}

export function todayProgress(prefs: Preferences, growth?: Growth) {
  if (!prefs.pauseShow.includes("goal") || !prefs.dailyGoal || !growth?.enabled)
    return;
  const d = growth.days.at(-1);
  return (d?.day === growth.today ? d.words : 0) / prefs.dailyGoal;
}
type Detail = { summary: PassageStats; show: PauseItem[]; progress?: number };
function rows(
  s: PassageStats,
  show: PauseItem[],
  now: number,
  progress?: number,
) {
  const first: string[] = [],
    second: string[] = [];
  const elapsed = Math.max(s.ended, now) - s.started;
  if (show.includes("words") && s.words)
    first.push("正文 " + number(s.words) + " 字");
  if (show.includes("thoughts") && s.thoughts)
    first.push("思路 " + number(s.thoughts) + " 字");
  if (show.includes("revised") && s.revised && (!s.words || s.revised >= 5))
    first.push("删改 " + number(s.revised) + " 字");
  if (show.includes("duration") && s.duration >= 1000)
    first.push("写作 " + duration(s.duration));
  if (show.includes("elapsed")) first.push("本次 " + duration(elapsed));
  if (show.includes("time"))
    second.push(clock(s.started) + " 落笔", clock(s.ended) + " 停笔");
  if (show.includes("rest")) second.push("已歇 " + duration(now - s.ended));
  if (show.includes("totalRest"))
    second.push("累计休息 " + duration(elapsed - s.duration));
  const facts = s.facts.filter((f) => show.includes(f.kind)).map((f) => f.text);
  if (progress !== undefined)
    facts.push(
      progress >= 1
        ? "今天的写作目标达成了"
        : "已写完今日目标的 " + Math.floor(progress * 100) + "%",
    );
  return { first, second, facts };
}
export function hasNumbers(
  s: PassageStats,
  show: PauseItem[],
  progress?: number,
) {
  const { first, second, facts } = rows(s, show, s.ended, progress);
  return !!(first.length || second.length || facts.length);
}

function MetricLine({ items, kind }: { items: string[]; kind: string }) {
  return items.length > 0 ? (
    <span className={kind}>
      {items.map((value, index) => (
        <span key={index}>{value}</span>
      ))}
    </span>
  ) : null;
}

export function PassageNumbers({ summary: s, show, progress }: Detail) {
  const now = useTime();
  const { first, second, facts } = rows(s, show, now, progress);
  // Keep the strongest observation for this pause. On later pauses the
  // passage can offer a different detail without an animated carousel.
  const pick = facts.length > 1 && s.breaks > 0 ? s.breaks % facts.length : 0;
  return (
    <span className="pause-copy">
      <MetricLine kind="pause-volume" items={first} />
      <MetricLine kind="pause-times" items={second} />
      {facts.length > 0 && <span className="pause-fact">{facts[pick]}</span>}
    </span>
  );
}

export function LiveWriting({ studio }: Props) {
  const { prefs } = useStudio(studio);
  const now = useTime();
  const value = studio.rhythm.live();
  if (!value) return null;
  return (
    <div className="live-writing" aria-label="本次写作">
      {prefs.writingKeep.includes("words") && (
        <span>{number(value.words)} 字</span>
      )}
      {prefs.writingKeep.includes("elapsed") && (
        <span>{duration(now - value.started)}</span>
      )}
    </div>
  );
}

function Review({ summary: s, show, progress }: Detail) {
  const now = useTime();
  const { first, facts } = rows(s, show, now, progress);
  const idle = Math.max(0, now - s.ended);
  const paused = idle >= s.pauseAfterMs;
  const priorRest = s.ended - s.started - s.duration;
  const metrics = [
    ["落笔", clock(s.started)],
    [paused ? "停笔" : "最后一笔", clock(s.ended)],
    ["到现在", duration(s.ended - s.started + idle)],
    ["实际写作", duration(s.duration)],
    [paused ? "这次已歇" : "距上一笔", duration(idle)],
    ["累计休息", duration(priorRest + (paused ? idle : 0))],
  ];
  return (
    <section className="writing-review" aria-label="本次写作">
      <header>
        <h3>本次写作</h3>
        <MetricLine
          kind="review-tally"
          items={first.filter((label) => label.endsWith("字"))}
        />
      </header>
      <dl>
        {metrics.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {facts.length > 0 && (
        <ul>
          {facts.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      )}
      <p className="tip">
        从第一笔算起，已停笔 {number(s.breaks + Number(paused))}{" "}
        次。写作时长按连续输入的间隔估算。离开作品或停笔 30 分钟后重新计算。
      </p>
    </section>
  );
}
export function WritingReview({ studio }: Props) {
  const { prefs, growth } = useStudio(studio);
  useSyncExternalStore(studio.rhythm.subscribe, studio.rhythm.get);
  const summary = studio.rhythm.review();
  if (!summary || !prefs.pauseStats) return null;
  return (
    <Review
      summary={summary}
      show={prefs.pauseShow}
      progress={todayProgress(prefs, growth)}
    />
  );
}

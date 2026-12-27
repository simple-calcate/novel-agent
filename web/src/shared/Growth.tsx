import { WritingReview } from "../editor/PassageNumbers";
import { call, explain } from "../host/bridge";
import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  PencilLine,
} from "lucide-react";
import type { Growth, DayReport } from "../host/protocol";
import { type Props, useStudio } from "../host/studio";
import { number } from "../host/text";
import { Dialog, SwitchControl } from "./ui";
import "./growth.css";

const weekday = "一二三四五六日";
const DAY = 86400000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const monthNumber = (date: Date) =>
  date.getUTCFullYear() * 12 + date.getUTCMonth();
const shortDay = (date: string) =>
  Number(date.slice(5, 7)) + "月" + Number(date.slice(-2)) + "日";
export function writingDays(g: Growth) {
  const date = Date.parse(g.today);
  const words = new Map(g.days.map((d) => [d.day, d.words]));
  let streak = 0;
  const last = words.get(g.today) ? date : date - DAY;
  while (words.get(iso(last - DAY * streak))) streak++;
  return { words, streak, today: words.get(g.today) ?? 0 };
}

function Today({
  studio,
  today,
  streak,
}: Props & { today: number; streak: number }) {
  const { prefs, growth } = useStudio(studio);
  const goal = prefs.dailyGoal ?? 0;
  const [edit, toggle] = useState(false);
  return (
    <section className="growth-today">
      <span>{growth?.enabled ? "今日动笔" : "今日动笔 · 已暂停"}</span>
      <p>
        <strong>{number(today)}</strong> 字
      </p>
      {edit ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const value = Number(new FormData(e.currentTarget).get("goal"));
            if (!Number.isInteger(value) || value < 0 || value > 1_000_000)
              return;
            studio.preferences({ dailyGoal: value });
            toggle(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              toggle(false);
            }
          }}
        >
          <label>
            每天{" "}
            <input
              type="number"
              name="goal"
              min="0"
              max="1000000"
              defaultValue={goal || ""}
              autoFocus
              placeholder="字数"
              aria-label="每日目标字数"
            />{" "}
            字
          </label>
          <button type="submit" className="link">
            保存
          </button>
          <button type="button" className="link" onClick={() => toggle(false)}>
            取消
          </button>
          {goal > 0 && (
            <button
              type="button"
              className="link"
              onClick={() => {
                studio.preferences({ dailyGoal: 0 });
                toggle(false);
              }}
            >
              取消目标
            </button>
          )}
        </form>
      ) : (
        <>
          {goal > 0 && (
            <progress
              value={Math.min(goal, today)}
              max={goal}
              aria-label="每日目标进度"
            />
          )}
          <button onClick={() => toggle(true)} className="link goal-link">
            {goal
              ? today >= goal
                ? "已达成 " + number(goal) + " 字目标"
                : "目标 " +
                  number(goal) +
                  " 字 · 还差 " +
                  number(goal - today) +
                  " 字"
              : "设置每日目标"}
            <PencilLine size={13} />
          </button>
        </>
      )}
      <p className="growth-alltime">
        累计手写 {number(growth!.total)} 字　·　{number(growth!.activeDays)} 天
        {streak > 1 && <span>　·　连续 {streak} 天</span>}
      </p>
    </section>
  );
}

function Trend({
  date,
  words,
  select,
  active,
}: {
  date: number;
  words: Map<string, number>;
  select: (day: string) => void;
  active: string;
}) {
  const [span, period] = useState(7);
  const data = Array.from({ length: span }, (_, i) => {
    const day = iso(date - (span - 1 - i) * DAY);
    return { day, value: words.get(day) ?? 0 };
  });
  const [inspect, hover] = useState("");
  const current = data.find((d) => d.day === inspect);
  const max = Math.max(1, ...data.map((d) => d.value));
  const sum = data.reduce((a, b) => a + b.value, 0);
  const path = data
    .map(
      (d, i) =>
        (i ? "L" : "M") +
        ((i + 0.5) * 600) / span +
        " " +
        (102 - (85 * d.value) / max),
    )
    .join(" ");
  return (
    <section className="growth-chart">
      <div className="growth-chart-head">
        <strong>
          {current
            ? shortDay(current.day) + " · " + number(current.value) + " 字"
            : "近 " + span + " 天 　" + number(sum) + " 字"}
        </strong>
        <div>
          {[7, 30].map((n) => (
            <button key={n} aria-pressed={span === n} onClick={() => period(n)}>
              {n} 天
            </button>
          ))}
        </div>
      </div>
      <div className="chart-field" onMouseLeave={() => hover("")}>
        <svg
          width="100%"
          height="100%"
          viewBox="0 0 600 110"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="growth-wash" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="currentColor" stopOpacity=".26" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".02" />
            </linearGradient>
          </defs>
          <path
            d="M0 17H600M0 59H600M0 102H600"
            stroke="currentColor"
            strokeOpacity=".17"
            strokeDasharray="3 4"
          />
          <path
            d={path + " V110 H" + 300 / span + " Z"}
            fill="url(#growth-wash)"
          />
          <path
            d={path}
            vectorEffect="non-scaling-stroke"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
        </svg>
        {data.map(({ day, value }, i) => (
          <button
            key={day}
            aria-pressed={active === day}
            onMouseEnter={() => hover(day)}
            onFocus={() => hover(day)}
            onBlur={() => hover("")}
            onClick={() => select(day)}
            aria-label={"查看 " + day + " 的 " + value + " 字"}
          >
            <i style={{ top: (102 - (85 * value) / max) / 1.1 + "%" }} />
            <small>
              {i === span - 1
                ? "今天"
                : span === 7 || i % 6 === 0
                  ? day.slice(5).replace("-", "/")
                  : ""}
            </small>
          </button>
        ))}
      </div>
    </section>
  );
}
function GrowthContent({
  studio,
  growth,
  compact = false,
}: Props & { growth: Growth; compact?: boolean }) {
  const { books, project, savingGrowth } = useStudio(studio);
  const [offset, move] = useState(0);
  const [selected, select] = useState("");
  const [report, setReport] = useState<DayReport>();
  const active = selected || growth.today;
  const { words, streak, today } = writingDays(growth);
  const date = new Date(growth.today);
  const first = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1);
  const start = new Date(first),
    year = start.getUTCFullYear(),
    month = start.getUTCMonth();
  const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const days = Array.from({ length }, (_, i) => {
    const day = iso(first + DAY * i);
    return { day, words: words.get(day) ?? 0 };
  });
  const max = Math.max(1, ...days.map((d) => d.words));
  const oldest = growth.days[0]?.day ?? growth.today;
  const activeWords = words.get(active) ?? 0;
  useEffect(() => {
    if (active === growth.today || !activeWords) return;
    let live = true;
    void call("growth.day", { day: active })
      .then((r) => {
        if (live) setReport(r);
      })
      .catch((e) => {
        if (live) studio.toast(explain(e), true);
      });
    return () => {
      live = false;
    };
  }, [studio, growth, active, activeWords]);
  const breakdown =
    active === growth.today
      ? growth.byBook
      : report?.day === active && activeWords
        ? report.byBook
        : {};
  const chosen = Object.entries(breakdown).sort((a, b) => b[1] - a[1]);
  const jump = (day: string) => {
    move(monthNumber(new Date(day)) - monthNumber(date));
    select(day === growth.today ? "" : day);
  };
  function shift(inc: number) {
    const target = iso(Date.UTC(year, month + inc, 1));
    jump(
      inc + offset === 0
        ? growth.today
        : (growth.days.find((d) => d.day.startsWith(target.slice(0, 7)))?.day ??
            target),
    );
  }
  return (
    <div className={compact ? "growth-detail compact" : "growth-detail"}>
      {!compact && (
        <div className="growth-overview">
          <Today studio={studio} today={today} streak={streak} />
          <Trend date={+date} words={words} active={active} select={jump} />
        </div>
      )}
      <div className="growth-journal">
        <section className="growth-calendar">
          <div className="growth-month">
            <button
              aria-label="上个月"
              disabled={iso(first).slice(0, 7) <= oldest.slice(0, 7)}
              onClick={() => shift(-1)}
            >
              <ChevronLeft size={16} />
            </button>
            <b>
              {year} 年 {month + 1} 月
            </b>
            <button
              aria-label="下个月"
              disabled={!offset}
              onClick={() => shift(1)}
            >
              <ChevronRight size={16} />
            </button>
            <span className="spacer" />
            <span>本月 {number(days.reduce((n, d) => n + d.words, 0))} 字</span>
          </div>
          <div className="growth-grid">
            {Array.from(weekday).map((d) => (
              <small key={d}>{d}</small>
            ))}
            {days.map((d, i) => (
              <button
                key={d.day}
                aria-label={d.day + " · " + d.words + " 字"}
                aria-pressed={d.day === active}
                aria-current={d.day === growth.today ? "date" : undefined}
                disabled={d.day > growth.today}
                onClick={() => jump(d.day)}
                title={number(d.words) + " 字"}
                style={{
                  gridColumnStart: !i
                    ? ((start.getUTCDay() + 6) % 7) + 1
                    : undefined,
                }}
                data-level={Math.ceil((d.words / max) * 4)}
              >
                {i + 1}
                {!compact && <small>{d.words ? number(d.words) : ""}</small>}
              </button>
            ))}
          </div>
        </section>
        <section className="growth-entries">
          <div className="day-report">
            <strong>
              {active === growth.today ? "今天" : shortDay(active)}　
              {number(activeWords)} 字
            </strong>
            {active !== growth.today && (
              <button className="link" onClick={() => jump(growth.today)}>
                回到今天
              </button>
            )}
          </div>
          {chosen.map(([id, amount]) => {
            const book = books.find((b) => b.id === id);
            const title =
              (project?.doc.id === id
                ? project.doc.details.title
                : book?.details.title) ?? "已移除的作品";
            return (
              <button
                className="daily-book"
                key={id}
                disabled={compact || !book || book.trashed}
                onClick={() => void studio.open(id)}
                title={
                  book?.trashed ? "作品在回收站" : "继续写《" + title + "》"
                }
              >
                <span>{title}</span>
                <span>{number(amount)} 字</span>
                {!compact && <ArrowUpRight size={15} />}
              </button>
            );
          })}
          {!activeWords && (
            <p className="tip">
              {growth.enabled
                ? "这一天还没有手写正文。"
                : "已暂停记录每日字数。"}
            </p>
          )}
          {!compact && (
            <button
              className="btn small continue-growth"
              onClick={() => {
                const book = studio.deskBook();
                void (book ? studio.open(book.id) : studio.blank());
              }}
            >
              写正文
            </button>
          )}
        </section>
      </div>
      <div className="growth-options">
        <div className="setting-row">
          <strong>记录每日字数</strong>
          <SwitchControl
            label="记录每日字数"
            on={growth.enabled}
            disabled={savingGrowth}
            onChange={() =>
              void studio
                .configureGrowth(!growth.enabled)
                .catch((e) => studio.toast(explain(e), true))
            }
          />
        </div>
        <p className="tip">
          按本机日期累计新写的正文，删改不扣字。思路、粘贴、模板、AI
          插入和示例书不计入。只存字数，与创作轨迹分开。
        </p>
        <button
          className="link"
          disabled={!growth.total || savingGrowth}
          onClick={() =>
            studio.show({
              type: "confirm",
              title: "清除全部成长记录？",
              info: "所有作品的每日字数都会移除，文稿和创作轨迹保持不变。此操作无法撤销。",
              button: "清除记录",
              danger: true,
              action: () => studio.configureGrowth(growth.enabled, true),
            })
          }
        >
          清除成长记录
        </button>
      </div>
    </div>
  );
}
export function GrowthPage({ studio }: Props) {
  const { growth } = useStudio(studio);
  return (
    <section className="secondary-page growth-page">
      <div className="section-heading">
        <h2 className="section-title">成长记录</h2>
      </div>
      {growth ? (
        <GrowthContent studio={studio} growth={growth} key={growth.today} />
      ) : (
        <p role="status">正在读取…</p>
      )}
    </section>
  );
}
export function GrowthDialog({ studio }: Props) {
  const { growth } = useStudio(studio);
  return (
    <Dialog studio={studio} title="成长记录" className="growth-dialog">
      <div className="dialog-body">
        {growth?.enabled && <WritingReview studio={studio} />}
        {growth ? (
          <GrowthContent
            studio={studio}
            growth={growth}
            key={growth.today}
            compact
          />
        ) : (
          <p>正在读取…</p>
        )}
      </div>
    </Dialog>
  );
}

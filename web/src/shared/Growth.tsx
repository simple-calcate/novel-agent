import { call, explain } from "../host/bridge";
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Growth, DayReport } from "../host/protocol";
import { type Props, useStudio } from "../host/studio";
import { number } from "../host/text";
import { Dialog, SwitchControl } from "./ui";
import "./growth.css";
const weekday = "一二三四五六日";
const DAY = 86400000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export function writingDays(g: Growth) {
  const date = Date.parse(g.today);
  const words = new Map(g.days.map((d) => [d.day, d.words]));
  const week = Array.from({ length: 7 }, (_, i) => {
    const ms = date - DAY * (6 - i),
      day = iso(ms);
    return {
      day,
      words: words.get(day) ?? 0,
      label: i === 6 ? "今" : weekday[(new Date(ms).getUTCDay() + 6) % 7],
    };
  });
  let streak = 0;
  const last = words.has(g.today) ? date : date - DAY;
  while (words.get(iso(last - DAY * streak))) streak++;
  return {
    words,
    week,
    streak,
    today: words.get(g.today) ?? 0,
    sum: week.reduce((s, d) => s + d.words, 0),
  };
}
export function GrowthStrip({ studio }: Props) {
  const { growth } = useStudio(studio);
  if (!growth?.enabled) return null;
  const { week, today, sum, streak } = writingDays(growth);
  const top = Math.max(1, ...week.map((day) => day.words));
  return (
    <button
      className="growth-strip"
      aria-label="查看成长记录"
      onClick={() => studio.show({ type: "growth" })}
    >
      <div>
        <span>今日动笔</span>
        <strong>{number(today)}</strong> 字
      </div>
      <div>
        <span>近七天</span>
        <strong>{number(sum)}</strong> 字
      </div>
      <div>
        <span>{streak > 1 ? "连续写作" : "写作天数"}</span>
        <strong>{number(streak > 1 ? streak : growth.activeDays)}</strong> 天
      </div>
      <div className="week-bars">
        {week.map((d) => (
          <span key={d.day} title={d.day + " · " + number(d.words) + " 字"}>
            <i
              style={{
                height: (d.words ? 4 + (22 * d.words) / top : 2) + "px",
              }}
            />
            {d.label}
          </span>
        ))}
      </div>
      <span className="growth-more">
        成长记录 <ChevronRight size={15} />
      </span>
    </button>
  );
}
export function GrowthDialog({ studio }: Props) {
  const { growth, books, project, savingGrowth } = useStudio(studio);
  const [offset, move] = useState(0);
  const [selected, select] = useState("");
  const [report, setReport] = useState<DayReport>();
  useEffect(() => {
    if (!growth || !selected || selected === growth.today) return;
    let active = true;
    void call("growth.day", { day: selected })
      .then((r) => {
        if (active) setReport(r);
      })
      .catch((e) => {
        if (active) studio.toast(explain(e), true);
      });
    return () => {
      active = false;
    };
  }, [growth, studio, selected]);
  if (!growth)
    return (
      <Dialog studio={studio} title="成长记录">
        <p className="dialog-body">正在读取…</p>
      </Dialog>
    );
  const { week, words, streak, today, sum } = writingDays(growth);
  const date = new Date(growth.today);
  const first = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1);
  const start = new Date(first),
    year = start.getUTCFullYear(),
    month = start.getUTCMonth();
  const last = Date.UTC(year, month + 1, 0);
  const days = Array.from(
    { length: Math.round((last - first) / DAY) + 1 },
    (_, i) => {
      const day = iso(first + DAY * i);
      return { day, words: words.get(day) ?? 0 };
    },
  );
  const active = selected || growth.today;
  const max = Math.max(1, ...days.map((d) => d.words));
  const oldest = growth.days[0]?.day ?? growth.today;
  const breakdown =
    active === growth.today
      ? growth.byBook
      : report?.day === active
        ? report.byBook
        : {};
  const chosen = Object.entries(breakdown).sort((a, b) => b[1] - a[1]);
  function shift(inc: number) {
    move(offset + inc);
    const firstOfMonth = iso(Date.UTC(year, month + inc, 1));
    select(
      inc + offset === 0
        ? growth!.today
        : (growth!.days.find(
            (d) =>
              d.day >= firstOfMonth &&
              d.day.slice(0, 7) === firstOfMonth.slice(0, 7),
          )?.day ?? firstOfMonth),
    );
  }
  return (
    <Dialog studio={studio} title="成长记录" className="growth-dialog">
      <div className="dialog-body">
        <div className="growth-totals">
          <div>
            <small>今天</small>
            <b>{number(today)}</b> 字
          </div>
          <div>
            <small>近七天</small>
            <b>{number(sum)}</b> 字
          </div>
          <div>
            <small>累计手写</small>
            <b>{number(growth.total)}</b> 字
          </div>
          <div>
            <small>写作天数</small>
            <b>{growth.activeDays}</b> 天
          </div>
        </div>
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
          {Array.from(weekday).map((day) => (
            <small key={day}>{day}</small>
          ))}
          {days.map((d, i) => (
            <button
              key={d.day}
              aria-label={d.day + " · " + d.words + " 字"}
              aria-pressed={d.day === active}
              disabled={d.day > growth.today}
              onClick={() => select(d.day)}
              title={number(d.words) + " 字"}
              style={{
                gridColumnStart:
                  i === 0 ? ((start.getUTCDay() + 6) % 7) + 1 : undefined,
              }}
              data-level={Math.ceil((d.words / max) * 4)}
            >
              {i + 1}
            </button>
          ))}
        </div>
        <div className="day-report">
          <strong>
            {active === growth.today ? "今天" : active}　
            {number(words.get(active) ?? 0)} 字
          </strong>
          {active !== growth.today ? (
            <button
              className="link"
              onClick={() => {
                move(0);
                select("");
              }}
            >
              回到今天
            </button>
          ) : streak > 1 ? (
            <span>连续动笔 {streak} 天</span>
          ) : (
            <span>近七天写了 {week.filter((d) => d.words).length} 天</span>
          )}
        </div>
        {chosen.map(([id, count]) => (
          <p className="tip daily-book" key={id}>
            <span>
              {(project?.doc.id === id
                ? project.doc.details.title
                : books.find((b) => b.id === id)?.details.title) ??
                "已移除的作品"}
            </span>
            <span>{number(count)} 字</span>
          </p>
        ))}
        <div className="setting-row">
          <div>
            <strong>记录每日字数</strong>
            <p className="tip">
              按本地日期累计新敲下的正文，删改不扣字。略过思路、粘贴、模板、AI
              插入和示例书。只存字数，与作品轨迹分开。
            </p>
          </div>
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
    </Dialog>
  );
}

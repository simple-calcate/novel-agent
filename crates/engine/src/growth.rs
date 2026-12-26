//! Gross authored characters per local calendar day. Separate opt-out from
//! replay. No input, timestamps or selected passages are written to these rows.
use crate::{
    Result,
    model::*,
    notation,
    reducer::{self, Buffers},
};
use rusqlite::{Connection, params};

pub fn enabled(db: &Connection) -> Result<bool> {
    Ok(db.query_row(
        "SELECT COALESCE((SELECT value FROM preferences WHERE key='growth'),'1')='1'",
        [],
        |r| r.get(0),
    )?)
}

pub fn count(db: &Connection, doc: &Document, buffers: &Buffers, step: &Step) -> Result<()> {
    if doc.origin == Origin::Sample {
        return Ok(());
    }
    let Op::Edit {
        chapter,
        via: Input::Typing | Input::Composition | Input::Replace,
        changes,
        ..
    } = &step.op
    else {
        return Ok(());
    };
    let raw = &buffers[chapter];
    let mut offset = 0i64;
    let mut count = 0u64;
    for change in changes {
        let start = (i64::from(change.from) + offset) as u32;
        let width = notation::units(&change.inserted);
        offset += i64::from(width) - i64::from(notation::units(&change.removed));
        if width == 0
            || change
                .inserted
                .chars()
                .all(|c| c.is_whitespace() || "/／＠@#＃&＆+＋~～".contains(c))
        {
            continue;
        }
        let a = reducer::char_pos(raw, start)?;
        let b = reducer::char_pos(raw, start + width)?;
        for n in raw.char_to_line(a)..=raw.char_to_line(b) {
            let line = raw.line(n);
            let at = raw.line_to_char(n);
            let visible = if line.chunks().any(notation::has_slash) {
                notation::split(&line.to_string()).map_or(line.len_chars(), |s| s.0.chars().count())
            } else {
                line.len_chars()
            };
            let end = b.min(at + visible);
            let from = a.max(at);
            if end > from {
                count += raw
                    .slice(from..end)
                    .chars()
                    .filter(|c| !c.is_whitespace())
                    .count() as u64;
            }
        }
    }
    if count > 0 {
        db.prepare_cached("INSERT INTO daily_words(project,day,words) VALUES(?1,COALESCE(date(?2 / 1000, 'unixepoch','localtime'),date('now','localtime')),?3)
          ON CONFLICT(project,day) DO UPDATE SET words=words+excluded.words")?
          .execute(params![doc.id,step.at.min(i64::MAX as u64),count])?;
    }
    Ok(())
}

pub fn summary(db: &Connection, _: Empty) -> Result<Growth> {
    let (today,total,active_days)=db.query_row("SELECT date('now','localtime'),COALESCE(SUM(words),0),COUNT(DISTINCT day) FROM daily_words",[],
       |r|Ok((r.get::<_,String>(0)?,r.get(1)?,r.get(2)?)))?;
    let days = db
        .prepare_cached(
            "SELECT day,SUM(words) FROM daily_words WHERE day <= ?1 GROUP BY day ORDER BY day",
        )?
        .query_map([&today], |r| {
            Ok(GrowthDay {
                day: r.get(0)?,
                words: r.get(1)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let by_book = day(db, GrowthDate { day: today.clone() })?.by_book;
    Ok(Growth {
        enabled: enabled(db)?,
        today,
        total,
        active_days,
        days,
        by_book,
    })
}
pub fn day(db: &Connection, req: GrowthDate) -> Result<DayReport> {
    let date = req.day;
    reducer::check(
        date.len() == 10
            && db.query_row("SELECT date(?1,'+0 days') IS ?1", [&date], |row| {
                row.get::<_, bool>(0)
            })?,
        "请选择有效的本地日期。",
    )?;
    let by_book = db
        .prepare_cached("SELECT project,words FROM daily_words WHERE day=?1")?
        .query_map([&date], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(DayReport { day: date, by_book })
}
pub fn configure(db: &mut Connection, req: GrowthSettings) -> Result<Growth> {
    let tx = db.transaction()?;
    tx.execute(
        "INSERT OR REPLACE INTO preferences(key,value) VALUES('growth',?1)",
        [if req.enabled { "1" } else { "0" }],
    )?;
    if req.clear {
        tx.execute("DELETE FROM daily_words", [])?;
    }
    let out = summary(&tx, Empty {})?;
    tx.commit()?;
    Ok(out)
}

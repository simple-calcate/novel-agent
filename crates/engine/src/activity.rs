//! A derived author timeline. Raw changes exist for replay, but the writer
//! sees one paragraph or one use of a tool, even across many save batches.
use crate::{
    Fault, Result,
    model::*,
    notation,
    reducer::{self, Buffers, check},
};
use rusqlite::{Connection, OptionalExtension, Row, params};
use std::io::Write;

fn clip(s: &str) -> String {
    let mut chars = s.trim().chars();
    let mut text: String = chars.by_ref().take(112).collect();
    if chars.next().is_some() {
        text.push('…')
    }
    text.replace(['\n', '\r'], " ")
}
fn category(kind: &str) -> &str {
    match kind {
        "outline" => "大纲",
        "person" => "人物",
        "world" => "世界观",
        "idea" => "灵感",
        "time" => "时间线",
        "snippet" | "template" => "模板",
        "materials" => "作品素材",
        "chapter" => "章节",
        "note" => "思路",
        "prose" => "正文",
        "book" => "作品",
        "ai" => "写作助手",
        _ => "素材",
    }
}

#[derive(Default)]
pub struct Before {
    words: u32,
    old_title: String,
    old_category: String,
}
impl Before {
    pub fn capture(doc: &Document, op: &Op) -> Self {
        match op {
            Op::Edit { chapter, .. } | Op::Remove { chapter } => doc
                .chapters
                .iter()
                .find(|c| c.id == *chapter)
                .map(|c| Self {
                    words: c.words,
                    old_title: c.title.clone(),
                    ..Self::default()
                })
                .unwrap_or_default(),
            Op::DeleteCard { id } => doc
                .cards
                .iter()
                .find(|c| c.id == *id)
                .map(|c| Self {
                    old_title: c.title.clone(),
                    old_category: c.category.clone(),
                    ..Self::default()
                })
                .unwrap_or_default(),
            Op::PutCard { card } => Self {
                old_title: doc
                    .cards
                    .iter()
                    .find(|c| c.id == card.id)
                    .map(|c| c.title.clone())
                    .unwrap_or_default(),
                ..Self::default()
            },
            _ => Self::default(),
        }
    }
}

pub struct Context<'a> {
    pub doc: &'a Document,
    pub epoch: u32,
    pub session: &'a str,
    pub seq: u64,
    pub at: u64,
}
struct Entry<'a> {
    ctx: Context<'a>,
    family: &'static str,
    kind: &'static str,
    chapter: Option<&'a str>,
    name: String,
    action: Activity,
}
impl<'a> Entry<'a> {
    fn new(ctx: Context<'a>) -> Self {
        let action = Activity {
            first: ctx.seq,
            started_at: ctx.at,
            ended_at: ctx.at,
            tool: String::new(),
            label: String::new(),
            chapter_title: String::new(),
            line: None,
            target: None,
            excerpt: String::new(),
            delta: 0,
        };
        Self {
            ctx,
            family: "other",
            kind: "event",
            chapter: None,
            name: String::new(),
            action,
        }
    }
    fn set(
        &mut self,
        family: &'static str,
        kind: &'static str,
        tool: &str,
        name: impl Into<String>,
    ) {
        self.family = family;
        self.kind = kind;
        self.action.tool = tool.into();
        self.name = name.into();
    }
    fn save(mut self, db: &Connection) -> Result<()> {
        let a = &mut self.action;
        let c = self.ctx;
        if let Some(ch) = self
            .chapter
            .and_then(|id| c.doc.chapters.iter().find(|ch| ch.id == id))
        {
            a.chapter_title.clone_from(&ch.title);
        }
        let description =
            if a.label.is_empty() || (self.kind == "return" && a.label == a.chapter_title) {
                self.name.clone()
            } else {
                format!("{} · {}", self.name, a.label)
            };
        // A single lookup uses the latest project span, never a scan of the event log.
        if matches!(self.kind, "edit" | "thought" | "read" | "browse" | "cite")
            || a.tool.starts_with("assistant.accept.")
        {
            let prior=db.prepare_cached("SELECT detail,chapter,session,epoch FROM activities WHERE project=?1 ORDER BY seq DESC LIMIT 1")?
              .query_row([&c.doc.id],|r|Ok((r.get::<_,String>(0)?,r.get::<_,Option<String>>(1)?,r.get::<_,String>(2)?,r.get::<_,u32>(3)?))).optional()?;
            if let Some((raw, ch, session, epoch)) = prior
                && session == c.session
                && epoch == c.epoch
            {
                let prev: Activity = serde_json::from_str(&raw)?;
                let interval = if matches!(self.kind, "edit" | "thought") {
                    300_000
                } else {
                    15_000
                };
                let continuation = ch.as_deref() == self.chapter
                    && a.line == prev.line
                    && a.tool == prev.tool
                    && a.label == prev.label
                    && a.target == prev.target;
                // Opening the panel, choosing the outline and reading one
                // named entry is a single lookup. Keep different targets apart.
                let lookup = matches!(self.kind, "browse" | "read" | "cite")
                    && prev.tool.strip_suffix(".list").is_some_and(|kind| {
                        kind == "materials" || a.tool.split('.').next() == Some(kind)
                    });
                let accepted = a.target.is_some()
                    && a.target == prev.target
                    && a.tool
                        .strip_prefix("assistant.accept.")
                        .is_some_and(|kind| prev.tool.strip_suffix(".save") == Some(kind));
                if (continuation || lookup || accepted)
                    && c.at >= prev.ended_at
                    && c.at - prev.ended_at < interval
                {
                    a.first = prev.first;
                    a.started_at = prev.started_at;
                    a.delta += prev.delta;
                    db.prepare_cached(
                        "UPDATE activities SET seq=?1,detail=?2,description=?3,family=?5,kind=?6,chapter=?7 WHERE first=?4",
                    )?
                    .execute(params![
                        c.seq,
                        serde_json::to_string(a)?,
                        description,
                        a.first,self.family,self.kind,self.chapter
                    ])?;
                    return Ok(());
                }
            }
        }
        db.prepare_cached("INSERT INTO activities(first,seq,project,epoch,session,family,kind,chapter,description,detail)
            VALUES(?1,?1,?2,?3,?4,?5,?6,?7,?8,?9)")?
            .execute(params![c.seq,c.doc.id,c.epoch,c.session,self.family,self.kind,self.chapter,description,serde_json::to_string(a)?])?;
        Ok(())
    }
}

pub fn system(db: &Connection, ctx: Context<'_>, payload: &Payload) -> Result<()> {
    let mut row = Entry::new(ctx);
    match payload {
        Payload::Baseline { .. } => row.set("other", "baseline", "record.start", "保存起始稿"),
        Payload::Paused => row.set("other", "paused", "record.pause", "暂停记录"),
        Payload::Recycled { trashed } => row.set(
            "other",
            "trash",
            "book.trash",
            if *trashed {
                "移入回收站"
            } else {
                "恢复作品"
            },
        ),
        _ => return Ok(()),
    }
    row.save(db)
}

pub fn action(
    db: &Connection,
    ctx: Context<'_>,
    buffers: &Buffers,
    before: Before,
    op: &Op,
) -> Result<()> {
    let doc = ctx.doc;
    let mut row = Entry::new(ctx);
    match op {
        Op::Edit {
            chapter,
            changes,
            via,
            ..
        } => {
            let text = &buffers[chapter];
            let change = &changes[0];
            let start = reducer::char_pos(text, change.from)?;
            let end = (start + change.inserted.chars().count()).min(text.len_chars());
            let delta = doc
                .chapters
                .iter()
                .find(|c| c.id == *chapter)
                .map_or(0, |c| i64::from(c.words) - i64::from(before.words));
            // Skip structural keystrokes. The first actual words on the next
            // line start a new activity. A paste still has a single source.
            if delta == 0
                && changes.len() == 1
                && change
                    .inserted
                    .chars()
                    .chain(change.removed.chars())
                    .all(|ch| ch.is_whitespace() || "/／@＠#＃&＆+＋~～".contains(ch))
            {
                return Ok(());
            }
            // A multiline suggestion belongs to the first attached thought.
            // The last line may be an untagged continuation of its outline.
            let n = text.char_to_line(
                if *via == Input::Assistant && change.inserted.starts_with("\n// ") {
                    start + 1
                } else if change.inserted.starts_with('\n') {
                    end
                } else {
                    start
                },
            );
            let line = text.line(n).to_string();
            let absolute = text.line_to_char(n);
            let split = notation::split(&line);
            let thought = split.is_some_and(|(prefix, _)| {
                prefix.trim().is_empty() || start >= absolute + prefix.chars().count()
            });
            row.chapter = Some(chapter);
            row.action.line = Some(n as u32 + 1);
            row.action.delta = delta;
            if thought {
                let body = split.unwrap().1.trim();
                let kind = match body.chars().next() {
                    Some('#' | '＃') => "outline",
                    Some('@' | '＠') => "person",
                    Some('&' | '＆') => "world",
                    Some('~' | '～') => "time",
                    Some('+' | '＋') => "idea",
                    _ => "note",
                };
                if *via == Input::Assistant {
                    row.set(
                        "assistance",
                        "ai",
                        &format!("assistant.annotate.{kind}"),
                        if kind == "note" {
                            "把助手建议写成思路".into()
                        } else {
                            format!("采纳助手{} · 随文思路", category(kind))
                        },
                    );
                } else {
                    row.set(
                        "thinking",
                        "thought",
                        &format!("{kind}.write"),
                        format!("写{}", category(kind)),
                    );
                }
                row.action.excerpt = clip(body);
            } else {
                match via {
                    Input::Paste | Input::Drop => {
                        row.set("writing", "paste", "manuscript.paste", "粘贴正文")
                    }
                    Input::Restore => {
                        row.set("writing", "restore", "manuscript.restore", "恢复版本")
                    }
                    Input::Template => {
                        row.set("writing", "template", "manuscript.template", "插入模板")
                    }
                    Input::Assistant => {
                        row.set("assistance", "ai", "assistant.insert", "采纳助手文稿")
                    }
                    _ => row.set(
                        "writing",
                        "edit",
                        "manuscript.write",
                        if delta < 0 {
                            "修改正文"
                        } else {
                            "写正文"
                        },
                    ),
                }
                let prose = split.map_or(line.as_str(), |s| s.0).trim_end();
                let pos = start.saturating_sub(absolute);
                row.action.excerpt = if pos > 90 {
                    format!(
                        "…{}",
                        clip(&prose.chars().skip(pos - 60).take(114).collect::<String>())
                    )
                } else {
                    clip(prose)
                };
            }
        }
        Op::Consult {
            action,
            chapter,
            category: kind,
            label,
            target,
            line,
        } => {
            row.chapter = Some(chapter);
            let cat = category(kind);
            match action {
                Use::Browse => row.set(
                    "research",
                    "browse",
                    &format!("{kind}.list"),
                    format!("打开{cat}"),
                ),
                Use::Read => row.set(
                    "research",
                    "read",
                    &format!("{kind}.read"),
                    format!("查阅{cat}"),
                ),
                Use::Cite => row.set(
                    "research",
                    "cite",
                    &format!("{kind}.cite"),
                    format!("引用{cat}"),
                ),
                Use::Return => row.set("research", "return", "manuscript.return", "回到落笔处"),
                Use::Ask => row.set("assistance", "ai", "assistant.ask", "请教助手"),
                Use::Lookup => row.set(
                    "assistance",
                    "ai",
                    &format!("assistant.read.{kind}"),
                    format!("助手查阅{cat}"),
                ),
                Use::Accept => row.set(
                    "assistance",
                    "ai",
                    &format!("assistant.accept.{kind}"),
                    format!("采纳{cat}建议"),
                ),
            }
            if cat != label || *action != Use::Browse {
                row.action.label = label.clone()
            }
            row.action.target = target.clone();
            row.action.line = *line;
            if let Some(card) = target
                .as_ref()
                .and_then(|id| doc.cards.iter().find(|v| v.id == *id))
            {
                row.action.excerpt = clip(&card.content);
            }
        }
        Op::PutCard { card } => {
            row.chapter = card.chapter.as_deref();
            let verb = if before.old_title.is_empty() {
                "新建"
            } else {
                "修改"
            };
            row.set(
                "research",
                "card",
                &format!("{}.save", card.category),
                format!("{verb}{}", category(&card.category)),
            );
            row.action.target = Some(card.id.clone());
            row.action.label = card.title.clone();
            row.action.excerpt = clip(&card.content);
        }
        Op::DeleteCard { id } => {
            row.set(
                "research",
                "card",
                &format!("{}.remove", before.old_category),
                format!("删除{}", category(&before.old_category)),
            );
            row.action.target = Some(id.clone());
            row.action.label = before.old_title;
        }
        Op::Checkpoint { chapter, label } => {
            row.set("other", "checkpoint", "manuscript.mark", "标记版本");
            row.chapter = Some(chapter);
            row.action.label = label.clone();
        }
        Op::Describe { details } => {
            row.set("other", "describe", "book.update", "修改作品信息");
            row.action.label = details.title.clone();
        }
        Op::Rename { chapter, .. } => {
            row.set("other", "rename", "chapter.rename", "修改章名");
            row.chapter = Some(chapter);
        }
        Op::Move { chapter, .. } => {
            row.set("other", "move", "chapter.move", "调整章节顺序");
            row.chapter = Some(chapter);
        }
        Op::Remove { .. } => {
            row.set("other", "remove", "chapter.remove", "删除章节");
            row.action.label = before.old_title;
        }
        Op::Add { id, .. } => {
            row.set("other", "add", "chapter.add", "新建章节");
            row.chapter = Some(id);
        }
        Op::Visit { chapter } => {
            row.set("other", "visit", "chapter.visit", "翻到章节");
            row.chapter = Some(chapter);
        }
        Op::Gesture { chapter, name, .. } => {
            row.chapter = Some(chapter);
            match name {
                Gesture::Preview => row.set("other", "preview", "manuscript.preview", "通读正文"),
                Gesture::Export | Gesture::CopyProse => row.set(
                    "other",
                    "export",
                    "manuscript.export",
                    if *name == Gesture::Export {
                        "导出文稿"
                    } else {
                        "复制本章正文"
                    },
                ),
                _ => return Ok(()),
            }
        }
    }
    row.save(db)
}

fn match_family(filter: Option<HistoryFilter>) -> Option<&'static str> {
    match filter? {
        HistoryFilter::Flow => Some(""),
        HistoryFilter::Writing => Some("writing"),
        HistoryFilter::Thinking => Some("thinking"),
        HistoryFilter::Research => Some("research"),
        HistoryFilter::Assistance => Some("assistance"),
        _ => None,
    }
}
pub fn grouped(filter: Option<HistoryFilter>) -> bool {
    match_family(filter).is_some()
}
fn decode(r: &Row<'_>) -> rusqlite::Result<HistoryItem> {
    let a: Activity = serde_json::from_str(&r.get::<_, String>(6)?).map_err(|err| {
        rusqlite::Error::FromSqlConversionFailure(6, rusqlite::types::Type::Text, Box::new(err))
    })?;
    Ok(HistoryItem {
        seq: r.get(0)?,
        revision: r.get(1)?,
        epoch: r.get(2)?,
        kind: r.get(3)?,
        chapter: r.get(4)?,
        description: r.get(5)?,
        saved_at: a.ended_at,
        activity: Some(a),
    })
}
const COLUMNS: &str = "SELECT a.seq,e.revision,a.epoch,a.kind,a.chapter,a.description,a.detail FROM activities a JOIN events e ON a.seq=e.seq";
pub fn page(db: &Connection, req: Page) -> Result<History> {
    let family = match_family(req.filter).unwrap_or_default();
    let total = db.query_row(
        "SELECT count(*) FROM activities WHERE project=?1",
        [&req.id],
        |r| r.get(0),
    )?;
    let mut s=db.prepare_cached(&format!("{COLUMNS} WHERE a.project=?1 AND a.seq<?2 AND (?3='' OR a.family=?3) ORDER BY a.seq DESC LIMIT ?4"))?;
    let mut items = s
        .query_map(
            params![
                req.id,
                req.before.unwrap_or(i64::MAX as u64),
                family,
                req.limit + 1
            ],
            decode,
        )?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let more = items.len() > req.limit as usize;
    items.truncate(req.limit as usize);
    Ok(History { total, items, more })
}

pub fn review(db: &Connection, req: Inspect) -> Result<Review> {
    // A newer save may have extended the same paragraph after the list
    // was rendered. Resolve that event to its current group, but never
    // accept an event belonging to another book inside the sequence span.
    let item = db
        .query_row(
            &format!(
                "{COLUMNS} WHERE a.project=?1 AND a.seq>=?2 AND a.first<=?2
              AND EXISTS(SELECT 1 FROM events WHERE project=?1 AND seq=?2)
              ORDER BY a.seq LIMIT 1"
            ),
            params![req.id, req.seq],
            decode,
        )
        .optional()?
        .ok_or_else(|| Fault::missing("这段创作轨迹"))?;
    let family = match_family(req.filter).unwrap_or_default();
    let neighbor = |forward: bool| -> Result<Option<u64>> {
        let (cmp, order) = if forward { (">", "ASC") } else { ("<", "DESC") };
        Ok(db.query_row(&format!("SELECT seq FROM activities WHERE project=?1 AND seq {cmp} ?2 AND (?3='' OR family=?3) ORDER BY seq {order} LIMIT 1"),
            params![req.id,item.seq,family],|r|r.get(0)).optional()?)
    };
    let previous = neighbor(false)?;
    let next = neighbor(true)?;
    let snapshot = crate::journal::replay(
        db,
        Replay {
            id: req.id,
            seq: item.seq,
        },
    )?;
    Ok(Review {
        snapshot,
        item,
        previous,
        next,
        step: None,
    })
}

// A separate, line-oriented activity stream. Private targets and excerpts
// are opt-in just like the raw replay export.
pub fn export(db: &Connection, id: &str, private: bool, mut out: impl Write) -> Result<()> {
    let mut s=db.prepare_cached(&format!("{COLUMNS} WHERE a.project=?1 AND (?2 OR a.family NOT IN ('research','thinking','assistance')) ORDER BY a.seq"))?;
    let mut count = 0;
    for item in s.query_map(params![id, private], decode)? {
        let item = item?;
        let mut action = item.activity.unwrap();
        if !private {
            action.excerpt.clear();
            action.target = None;
            action.line = None;
        }
        serde_json::to_writer(
            &mut out,
            &serde_json::json!({"schema":1,"project":id,"seq":item.seq,"epoch":item.epoch,"chapter":item.chapter,"action":action,"description":item.description}),
        )?;
        out.write_all(b"\n")?;
        count += 1;
    }
    check(count > 0, "这部作品还没有可导出的创作活动。")
}

// Upgrade old libraries without rewriting a single raw event or revision.
pub fn rebuild(db: &Connection) -> Result<()> {
    let ids = db
        .prepare("SELECT DISTINCT project FROM events")?
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for id in ids {
        let mut state: Option<(Document, Buffers)> = None;
        crate::journal::walk(db, &id, true, |e| {
            if let Payload::Baseline { snapshot } = &e.payload {
                state = Some((snapshot.doc.clone(), snapshot.buffers()));
            }
            let Some((doc, buffers)) = &mut state else {
                return Ok(());
            };
            if let Payload::Action { step } = &e.payload {
                let before = Before::capture(doc, &step.op);
                reducer::apply(doc, buffers, &step.op)?;
                crate::growth::count(db, doc, buffers, step)?;
                action(
                    db,
                    Context {
                        doc,
                        seq: e.seq,
                        epoch: e.epoch,
                        session: &e.session,
                        at: step.at,
                    },
                    buffers,
                    before,
                    &step.op,
                )
            } else {
                system(
                    db,
                    Context {
                        doc,
                        seq: e.seq,
                        epoch: e.epoch,
                        session: &e.session,
                        at: e.saved_at,
                    },
                    &e.payload,
                )
            }
        })?;
    }
    Ok(())
}

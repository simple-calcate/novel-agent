//! The history list queries indexed metadata and never deserializes manuscript snapshots.
//! Event exports read pages at a fixed project revision. Each epoch starts with a baseline.
use crate::{
    Fault, Result,
    model::*,
    projection::PublicLog,
    reducer::{self, check},
    store,
};
use rusqlite::{Connection, OptionalExtension, params};

fn preview(text: &str) -> String {
    let mut s: String = text.chars().take(45).collect();
    if text.chars().nth(45).is_some() {
        s.push('…');
    }
    s.replace('\n', "↵")
}

fn describe(payload: &Payload) -> (&'static str, Option<&str>, String) {
    match payload {
        Payload::Baseline { .. } => ("baseline", None, "开始记录，保存起始版本".into()),
        Payload::Paused => ("paused", None, "已暂停记录".into()),
        Payload::Omitted => ("omitted", None, "已省略私人卡片".into()),
        Payload::Recycled { trashed } => (
            "trash",
            None,
            if *trashed {
                "移至回收站"
            } else {
                "从回收站恢复"
            }
            .into(),
        ),
        Payload::Action { step } => match &step.op {
            Op::Describe { details } => (
                "describe",
                None,
                format!("修改作品信息 · {}", details.title),
            ),
            Op::Add { id, title, .. } => ("add", Some(id), format!("新建章节 · {title}")),
            Op::Visit { chapter } => ("visit", Some(chapter), "切换章节".into()),
            Op::Move { chapter, index } => {
                ("move", Some(chapter), format!("移动至第 {} 章", index + 1))
            }
            Op::Remove { chapter } => ("remove", Some(chapter), "删除章节".into()),
            Op::Rename { chapter, title } => {
                ("rename", Some(chapter), format!("更改章名 · {title}"))
            }
            Op::Checkpoint { chapter, label } => ("checkpoint", Some(chapter), label.clone()),
            Op::DeleteCard { .. } => ("card", None, "删除卡片".into()),
            Op::PutCard { card } => (
                "card",
                card.chapter.as_deref(),
                format!("记录卡片 · {}", card.title),
            ),
            Op::Consult { chapter, label, .. } => {
                ("consult", Some(chapter), format!("使用资料 · {label}"))
            }
            Op::Gesture { chapter, name, .. } => {
                let action = match name {
                    Gesture::Open => "打开作品",
                    Gesture::Leave => "离开作品",
                    Gesture::Focus => "开始编辑",
                    Gesture::Blur => "结束编辑",
                    Gesture::Select => "移动光标或选择文本",
                    Gesture::Copy => "复制选区",
                    Gesture::CopyProse => "复制本章正文",
                    Gesture::Preview => "预览正文",
                    Gesture::ResumeWriting => "从预览回到原稿",
                    Gesture::Find => "查找正文",
                    Gesture::FocusMode => "进入专注模式",
                    Gesture::NormalMode => "退出专注模式",
                    Gesture::SwitchView => "切换界面",
                    Gesture::Export => "导出文稿",
                    Gesture::Pause => "暂离写作",
                    Gesture::Resume => "继续写作",
                };
                ("gesture", Some(chapter), action.into())
            }
            Op::Edit {
                chapter,
                via,
                changes,
                ..
            } => {
                let action = match via {
                    Input::Typing => "输入",
                    Input::Composition => "输入法上屏",
                    Input::Delete => "删除",
                    Input::Paste => "粘贴",
                    Input::Cut => "剪切",
                    Input::Drop => "拖放",
                    Input::Undo => "撤销",
                    Input::Redo => "重做",
                    Input::Replace => "替换",
                    Input::Restore => "恢复版本",
                    Input::Template => "插入模板",
                    Input::Indent => "缩进",
                    Input::Comment => "随文注释",
                    Input::Reference => "引用资料",
                    Input::Assistant => "采用助手文稿",
                };
                let c = &changes[0];
                let excerpt = if c.inserted.is_empty() {
                    preview(&c.removed)
                } else {
                    preview(&c.inserted)
                };
                ("edit", Some(chapter), format!("{action} · {excerpt}"))
            }
        },
    }
}

pub fn record(
    db: &Connection,
    p: &Project,
    session: &str,
    request: &str,
    index: u32,
    payload: &Payload,
) -> Result<()> {
    let (kind, chapter, description) = describe(payload);
    db.execute("INSERT INTO events(project,epoch,revision,session,request,ordinal,saved,kind,chapter,description,payload)
        VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
        params![p.doc.id,p.epoch,p.revision,session,request,index,store::now(),kind,chapter,description,serde_json::to_string(payload)?])?;
    if !matches!(payload, Payload::Action { .. }) {
        crate::activity::system(
            db,
            crate::activity::Context {
                doc: &p.doc,
                epoch: p.epoch,
                seq: db.last_insert_rowid() as u64,
                session,
                at: store::now(),
            },
            payload,
        )?;
    }
    Ok(())
}
// Every interpolated SQL fragment below is a fixed constant, selected by enum.
fn predicate(filter: Option<HistoryFilter>) -> &'static str {
    match filter.unwrap_or_default() {
        HistoryFilter::All => "",
        HistoryFilter::Changes => " AND kind<>'gesture'",
        HistoryFilter::Checkpoints => " AND kind='checkpoint'",
        HistoryFilter::Edits => " AND kind='edit'",
        HistoryFilter::Cards => " AND kind='card'",
        _ => unreachable!("activity filters have a separate index"),
    }
}
fn read_item(r: &rusqlite::Row<'_>) -> rusqlite::Result<HistoryItem> {
    Ok(HistoryItem {
        activity: None,
        seq: r.get(0)?,
        revision: r.get(1)?,
        epoch: r.get(2)?,
        saved_at: r.get(3)?,
        kind: r.get(4)?,
        chapter: r.get(5)?,
        description: r.get(6)?,
    })
}
pub fn history(db: &Connection, page: Page) -> Result<History> {
    check(
        (1..=500).contains(&page.limit),
        "每页需要 1 至 500 条轨迹。",
    )?;
    if crate::activity::grouped(page.filter) {
        return crate::activity::page(db, page);
    }
    let total = db.query_row(
        "SELECT COALESCE((SELECT total FROM journal_sizes WHERE project=?1),0)",
        [&page.id],
        |r| r.get(0),
    )?;
    let sql = format!(
        "SELECT seq,revision,epoch,saved,kind,chapter,description FROM events
        WHERE project=?1 AND seq<?2{} ORDER BY seq DESC LIMIT ?3",
        predicate(page.filter)
    );
    let mut s = db.prepare_cached(&sql)?;
    let mut items = s
        .query_map(
            params![
                page.id,
                page.before.unwrap_or(i64::MAX as u64),
                page.limit + 1
            ],
            read_item,
        )?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let more = items.len() > page.limit as usize;
    items.truncate(page.limit as usize);
    Ok(History { items, more, total })
}
pub fn export(db: &Connection, req: Export) -> Result<Rows> {
    check((1..=500).contains(&req.limit), "每页需要 1 至 500 条轨迹。")?;
    store::version(db, &req.id, req.revision)?;
    let mut public = PublicLog::default();
    if !req.include_cards && req.after > 0 {
        // Seek via the journal's sparse keyframes, not from the start of the book.
        let seq: Option<u64> = db.query_row(
            "SELECT max(seq) FROM events WHERE project=?1 AND seq<=?2",
            params![req.id, req.after],
            |r| r.get(0),
        )?;
        if let Some(seq) = seq {
            public.seed(&replay(
                db,
                Replay {
                    id: req.id.clone(),
                    seq,
                },
            )?)
        }
    }
    let mut s = db.prepare_cached(
        "SELECT seq,epoch,revision,session,request,ordinal,saved,payload FROM events
        WHERE project=?1 AND seq>?2 AND revision<=?3 ORDER BY seq LIMIT ?4",
    )?;
    let mut rows = s.query(params![req.id, req.after, req.revision, req.limit + 1])?;
    let mut events = Vec::new();
    let mut bytes = 0;
    let mut more = false;
    while let Some(row) = rows.next()? {
        if events.len() == req.limit as usize || bytes >= 4 * 1024 * 1024 {
            more = true;
            break;
        }
        let (mut event, size) = decode_event(row, &req.id)?;
        if !req.include_cards {
            public.project(&mut event)?;
        }
        bytes += size;
        events.push(event);
    }
    Ok(Rows { events, more })
}

fn decode_event(row: &rusqlite::Row<'_>, id: &str) -> Result<(Event, usize)> {
    let raw: String = row.get(7)?;
    let bytes = raw.len();
    let payload: Payload = serde_json::from_str(&raw)?;
    Ok((
        Event {
            schema: 1,
            seq: row.get(0)?,
            project: id.to_owned(),
            epoch: row.get(1)?,
            revision: row.get(2)?,
            session: row.get(3)?,
            request_id: row.get(4)?,
            index: row.get(5)?,
            saved_at: row.get(6)?,
            payload,
        },
        bytes,
    ))
}

/// The caller pins the project revision in a read transaction. Keep only the
/// current event and, for public exports, one in-memory working revision.
pub fn walk(
    db: &Connection,
    id: &str,
    include_cards: bool,
    mut emit: impl FnMut(Event) -> Result<()>,
) -> Result<u64> {
    let mut stmt=db.prepare_cached("SELECT seq,epoch,revision,session,request,ordinal,saved,payload FROM events WHERE project=?1 ORDER BY seq")?;
    let mut rows = stmt.query([id])?;
    let mut total = 0;
    let mut public = PublicLog::default();
    while let Some(row) = rows.next()? {
        let (mut event, _) = decode_event(row, id)?;
        if !include_cards {
            public.project(&mut event)?;
        }
        emit(event)?;
        total += 1;
    }
    Ok(total)
}

pub fn replay(db: &Connection, req: Replay) -> Result<Snapshot> {
    let epoch: u32 = db
        .query_row(
            "SELECT epoch FROM events WHERE project=?1 AND seq=?2",
            params![req.id, req.seq],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(|| Fault::missing("该版本"))?;
    let (start, base) = crate::keyframes::load(db, &req.id, epoch, req.seq)?;
    if start == req.seq {
        return Ok(base);
    }
    let mut buffers = base.buffers();
    let mut doc = base.doc;
    let mut s=db.prepare_cached("SELECT payload FROM events WHERE project=?1 AND epoch=?2 AND seq>?3 AND seq<=?4 ORDER BY seq")?;
    let mut rows = s.query(params![req.id, epoch, start, req.seq])?;
    while let Some(row) = rows.next()? {
        if let Payload::Action { step } = serde_json::from_str(&row.get::<_, String>(0)?)? {
            reducer::apply(&mut doc, &mut buffers, &step.op)?;
        }
    }
    Ok(Snapshot::from_buffers(doc, buffers))
}

/// Materialize exactly one historical point and its action. Adjacent navigation
/// uses the same filter as the list, including across paginated boundaries.
pub fn inspect(db: &Connection, req: Inspect) -> Result<Review> {
    if crate::activity::grouped(req.filter) {
        return crate::activity::review(db, req);
    }
    let (item, raw): (HistoryItem, Option<String>) = db
        .query_row(
            "SELECT seq,revision,epoch,saved,kind,chapter,description,
        CASE WHEN kind NOT IN ('baseline','paused','trash') THEN payload END
        FROM events WHERE project=?1 AND seq=?2",
            params![req.id, req.seq],
            |r| Ok((read_item(r)?, r.get(7)?)),
        )
        .optional()?
        .ok_or_else(|| Fault::missing("该版本"))?;
    let step = match raw.as_deref().map(serde_json::from_str).transpose()? {
        Some(Payload::Action { step }) => Some(step),
        _ => None,
    };
    let neighbor = |forward: bool| -> Result<Option<u64>> {
        let (op, order) = if forward { (">", "ASC") } else { ("<", "DESC") };
        let sql = format!(
            "SELECT seq FROM events WHERE project=?1 AND seq {op} ?2{} ORDER BY seq {order} LIMIT 1",
            predicate(req.filter)
        );
        Ok(db
            .query_row(&sql, params![req.id, req.seq], |r| r.get(0))
            .optional()?)
    };
    let previous = neighbor(false)?;
    let next = neighbor(true)?;
    let snapshot = replay(
        db,
        Replay {
            id: req.id,
            seq: req.seq,
        },
    )?;
    Ok(Review {
        snapshot,
        item,
        step,
        previous,
        next,
    })
}

// Bound the preview transferred to the desktop even for very long books.
// Use the recorded location, never a similarly named chapter in today's draft.
pub fn passage(db: &Connection, req: Inspect) -> Result<HistoryPassage> {
    let review = inspect(db, req)?;
    let doc = &review.snapshot.doc;
    let chapter = review
        .item
        .chapter
        .as_deref()
        .filter(|id| review.snapshot.bodies.contains_key(*id))
        .unwrap_or(&doc.active);
    let title = doc
        .chapters
        .iter()
        .find(|c| c.id == chapter)
        .ok_or_else(|| Fault::missing("历史章节"))?
        .title
        .clone();
    let body = review
        .snapshot
        .bodies
        .get(chapter)
        .ok_or_else(|| Fault::missing("历史正文"))?;
    let action = review.item.activity.as_ref();
    let material = action
        .and_then(|a| a.target.as_ref())
        .and_then(|id| doc.cards.iter().find(|card| card.id == *id));
    let selected = action
        .and_then(|a| a.line)
        .filter(|&n| n > 0 && review.item.chapter.as_deref() == Some(chapter));
    let start = selected.unwrap_or(1).saturating_sub(3) as usize;
    fn preview_line(line: u32, content: &str) -> PassageLine {
        let text: String = content.chars().take(520).collect();
        PassageLine {
            line,
            truncated: text.len() < content.len(),
            text,
        }
    }
    let lines = body
        .split('\n')
        .enumerate()
        .skip(start)
        .take(5)
        .map(|(i, s)| preview_line((i + 1) as u32, s))
        .collect();
    Ok(HistoryPassage {
        chapter: chapter.to_owned(),
        title,
        selected,
        lines,
        material: material.map(|card| preview_line(0, &card.content)),
        material_title: material.map(|card| card.title.clone()),
    })
}

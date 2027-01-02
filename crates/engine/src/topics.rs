//! Durable public conversations, isolated by project. One small header and
//! one exchange can change in a checkpoint, even in a long-running book.
use crate::{
    Fault, Result,
    model::*,
    reducer::{check, valid_id},
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
mod index;
pub(crate) use index::{index_existing, search};

pub(crate) fn available(db: &Connection, book: &str) -> Result<()> {
    // Avoid deserializing every card and chapter to save a single answer.
    let summary: String = db
        .query_row("SELECT summary FROM projects WHERE id=?1", [book], |r| {
            r.get(0)
        })
        .optional()?
        .ok_or_else(|| Fault::missing("作品"))?;
    check(
        !serde_json::from_str::<Summary>(&summary)?.trashed,
        "请先从回收站恢复这部作品。",
    )
}

fn conflict() -> Fault {
    Fault::new(
        "topic_conflict",
        "本书的话题已在另一窗口变化。请重新载入后再继续，原记录未覆盖。",
    )
}

pub fn list(db: &Connection, input: Id) -> Result<TopicDesk> {
    available(db, &input.id)?;
    let mut desk = db
        .query_row(
            "SELECT generation,client,lane,active,shared FROM topic_desks WHERE project=?1",
            [&input.id],
            |r| {
                Ok(TopicDesk {
                    generation: r.get(0)?,
                    client: r.get(1)?,
                    lane: r.get(2)?,
                    active: r.get(3)?,
                    shared: r.get(4)?,
                    topics: vec![],
                })
            },
        )
        .optional()?
        .unwrap_or_else(|| TopicDesk {
            generation: 0,
            client: String::new(),
            lane: String::new(),
            active: None,
            shared: false,
            topics: vec![],
        });
    let mut query =
        db.prepare_cached("SELECT data FROM topic_heads WHERE project=?1 ORDER BY rowid DESC")?;
    let rows = query.query_map([&input.id], |r| r.get::<_, String>(0))?;
    for row in rows {
        desk.topics.push(serde_json::from_str(&row?)?);
    }
    desk.topics.sort_by_key(|t| std::cmp::Reverse(t.updated_at));
    Ok(desk)
}

pub fn read(db: &Connection, req: TopicRead) -> Result<TopicPage> {
    available(db, &req.id)?;
    let generation: u64 = db
        .query_row(
            "SELECT generation FROM topic_desks d JOIN topic_heads h USING(project)
         WHERE project=?1 AND h.id=?2",
            params![req.id, req.topic],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(|| Fault::missing("话题"))?;
    if req.generation != generation {
        return Err(conflict());
    }
    // Fetch in reverse to avoid scanning earlier turns. Return forward for
    // rendering. A single large reply is still accessible in its entirety.
    let mut query = db.prepare_cached(
        "SELECT data FROM topic_turns WHERE project=?1 AND topic=?2 AND ordinal<?3
         ORDER BY ordinal DESC LIMIT 41",
    )?;
    let rows = query.query_map(
        params![req.id, req.topic, req.before.unwrap_or(u32::MAX)],
        |r| r.get::<_, String>(0),
    )?;
    let mut page = TopicPage {
        turns: vec![],
        more: false,
    };
    let mut bytes = 0;
    for row in rows {
        let item = row?;
        bytes += item.len();
        if page.turns.len() == 40 || (!page.turns.is_empty() && bytes > 2 * 1024 * 1024) {
            page.more = true;
            break;
        }
        page.turns.push(serde_json::from_str(&item)?);
    }
    page.turns.reverse();
    Ok(page)
}

fn validate_head(head: &TopicHead) -> Result<()> {
    check(
        valid_id(&head.id)
            && valid_id(&head.lane)
            && head.turns > 0
            && !head.title.trim().is_empty()
            && head.title.chars().count() <= 120
            && !head.title.chars().any(char::is_control)
            && head.updated_at <= 9_007_199_254_740_991,
        "无效的话题标题或编号。",
    )?;
    let mut ids = BTreeSet::new();
    check(
        head.linked.len() <= 300 && head.linked.iter().all(|id| valid_id(id) && ids.insert(id)),
        "无效或重复的关联事项。",
    )?;
    if let Some(tasks) = &head.tasks {
        let mut roots = BTreeSet::new();
        let mut turns = BTreeSet::new();
        let mut jobs = BTreeSet::new();
        let brief = |s: &str, limit| {
            !s.trim().is_empty() && !s.contains('\0') && s.chars().count() <= limit
        };
        check(
            tasks.len() <= 128
                && tasks.iter().all(|task| {
                    valid_id(&task.id)
                        && jobs.insert(&task.id)
                        && roots.insert(task.root)
                        && turns.insert(task.ordinal)
                        && (1..=task.ordinal).contains(&task.root)
                        && task.ordinal <= head.turns
                        && task.trail.as_ref().is_none_or(|steps| {
                            steps.len() <= 8
                                && steps.windows(2).all(|p| p[0] < p[1])
                                && steps.iter().all(|&n| task.root < n && n < task.ordinal)
                        })
                        && task.state != ExchangeState::Answered
                        && task.jobs.len() <= 3
                        && (task.mode == TopicMode::Work) != task.jobs.is_empty()
                        && task.jobs.iter().all(|j| brief(&j.goal, 480))
                        && task.choices.len() <= 9
                        && task.choices.iter().all(|c| brief(c, 80))
                }),
            "未完成分工的来源、数量或内容无效。",
        )?;
    }
    check(
        head.memories.len() <= 64
            && head.memories.iter().all(|m| {
                (1..=head.turns).contains(&m.ordinal)
                    && !m.text.trim().is_empty()
                    && m.text.chars().count() <= 320
                    && !m.text.contains('\0')
            }),
        "话题摘要过长或来源无效。",
    )
}

fn upsert(
    db: &Connection,
    book: &str,
    head: &TopicHead,
    turn: Option<&TopicExchange>,
) -> Result<()> {
    validate_head(head)?;
    let latest: u32 = db.query_row(
        "SELECT coalesce(max(ordinal),0) FROM topic_turns WHERE project=?1 AND topic=?2",
        params![book, head.id],
        |r| r.get(0),
    )?;
    let append = turn.is_some_and(|t| t.ordinal == latest + 1);
    check(head.turns == latest + u32::from(append), "话题轮次不连续。")?;
    db.execute(
        "INSERT INTO topic_heads(project,id,data) VALUES(?1,?2,?3)
         ON CONFLICT(project,id) DO UPDATE SET data=excluded.data",
        params![book, head.id, serde_json::to_string(head)?],
    )?;
    if let Some(turn) = turn {
        check(
            valid_id(&turn.id)
                && (1..=head.turns).contains(&turn.ordinal)
                && !turn.question.trim().is_empty()
                && turn.question.len() <= 2 * 1024 * 1024
                && turn.answer.len() <= 6 * 1024 * 1024
                && !(turn.question.contains('\0') || turn.answer.contains('\0')),
            "话题记录不完整或过长。",
        )?;
        let record = serde_json::to_string(turn)?;
        let mut reindex = append;
        if append {
            let added = db.execute(
                "INSERT INTO topic_turns(project,topic,ordinal,id,data) VALUES(?1,?2,?3,?4,?5) ON CONFLICT DO NOTHING",
                params![book,head.id,turn.ordinal,turn.id,record])?;
            check(added == 1, "不能重复添加同一次提问。")?;
        } else {
            let row: String = db.query_row(
                "SELECT data FROM topic_turns WHERE project=?1 AND topic=?2 AND ordinal=?3 AND id=?4",
                params![book, head.id, turn.ordinal, turn.id], |r| r.get(0)
            ).optional()?.ok_or_else(conflict)?;
            let prior: TopicExchange = serde_json::from_str(&row)?;
            reindex = prior.question != turn.question;
            check(
                prior.state != ExchangeState::Answered || prior == *turn,
                "已交付的问答不能被覆盖。",
            )?;
            db.execute(
                "UPDATE topic_turns SET data=?4 WHERE project=?1 AND topic=?2 AND ordinal=?3",
                params![book, head.id, turn.ordinal, record],
            )?;
        }
        if reindex {
            index::update(db, book, head, turn.ordinal, append)?;
        }
    }
    Ok(())
}

pub fn save(db: &mut Connection, req: TopicCheckpoint) -> Result<TopicReceipt> {
    check(
        valid_id(&req.client)
            && valid_id(&req.lane)
            && !(req.forget.is_some() && req.head.is_some())
            && (req.head.is_some() || req.exchange.is_none()),
        "无效的话题操作。",
    )?;
    let fingerprint = Sha256::digest(serde_json::to_vec(&req)?);
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    available(&tx, &req.id)?;
    let (current, previous): (u64, Vec<u8>) = tx
        .query_row(
            "SELECT generation,last_request FROM topic_desks WHERE project=?1",
            [&req.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .unwrap_or_default();
    if current != req.generation {
        if previous.as_slice() == fingerprint.as_slice() {
            return Ok(TopicReceipt {
                generation: current,
            });
        }
        return Err(conflict());
    }
    let generation = current + 1;
    tx.execute(
        "INSERT INTO topic_desks(project,generation,client,lane,active,shared,last_request) VALUES(?1,?2,?3,?4,?5,?6,?7)
         ON CONFLICT(project) DO UPDATE SET generation=excluded.generation,client=excluded.client,
         lane=excluded.lane,active=excluded.active,shared=excluded.shared,last_request=excluded.last_request",
        params![req.id,generation,req.client,req.lane,req.active,req.shared,fingerprint.as_slice()])?;
    if let Some(id) = req.forget {
        check(
            tx.execute(
                "DELETE FROM topic_heads WHERE project=?1 AND id=?2",
                params![req.id, id],
            )? == 1,
            "话题已经移除。",
        )?;
    }
    if let Some(head) = req.head {
        upsert(&tx, &req.id, &head, req.exchange.as_ref())?;
    }
    if let Some(active) = req.active {
        let row: String = tx
            .query_row(
                "SELECT data FROM topic_heads WHERE project=?1 AND id=?2",
                params![req.id, active],
                |r| r.get(0),
            )
            .optional()?
            .ok_or_else(|| Fault::missing("话题"))?;
        let head: TopicHead = serde_json::from_str(&row)?;
        check(
            head.lane == req.lane && head.state != TopicState::Closed,
            "不能继续其他对话中或已结束的话题。",
        )?;
    }
    tx.commit()?;
    Ok(TopicReceipt { generation })
}

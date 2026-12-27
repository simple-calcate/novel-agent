//! The assistant's private follow-up list survives app and view changes.
//! Separate concurrency control keeps it independent of manuscript saves.
use crate::{
    Fault, Result,
    model::*,
    reducer::{check, valid_id},
    store,
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use std::collections::BTreeSet;

fn load(db: &Connection, id: &str) -> Result<FollowList> {
    let project = store::open(db, id)?;
    check(!project.trashed, "请先从回收站恢复这部作品。")?;
    let row: Option<(u64, String)> = db
        .query_row(
            "SELECT generation,items FROM followups WHERE project=?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    match row {
        None => Ok(FollowList {
            generation: 0,
            items: vec![],
        }),
        Some((generation, items)) => Ok(FollowList {
            generation,
            items: serde_json::from_str(&items)?,
        }),
    }
}
pub fn list(db: &Connection, req: Id) -> Result<FollowList> {
    load(db, &req.id)
}

pub fn save(db: &mut Connection, req: FollowCommit) -> Result<FollowList> {
    check(
        req.items.len() <= 300,
        "跟进事项已满 300 条，请先清理已落实的事项。",
    )?;
    let mut ids = BTreeSet::new();
    for item in &req.items {
        check(
            valid_id(&item.id) && valid_id(&item.chapter) && ids.insert(&item.id),
            "无效或重复的跟进事项。",
        )?;
        check(
            !item.text.trim().is_empty()
                && item.text.chars().count() <= 500
                && !item.text.chars().any(char::is_control),
            "跟进事项请用不超过 500 字的一段话。",
        )?;
        check(
            item.source == FollowSource::Story || item.status != FollowStatus::Suggested,
            "作者指定的事项不能被标为待确认的线索。",
        )?;
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let existing = load(&tx, &req.id)?;
    if existing.generation != req.generation {
        if existing.items == req.items {
            return Ok(existing);
        }
        return Err(Fault::new(
            "follow_conflict",
            "跟进事项已在别处变更，已重新读取，请核对后再试。",
        ));
    }
    let generation = existing.generation + 1;
    tx.execute(
        "INSERT INTO followups(project,generation,items) VALUES(?1,?2,?3)
       ON CONFLICT(project) DO UPDATE SET generation=excluded.generation,items=excluded.items",
        params![req.id, generation, serde_json::to_string(&req.items)?],
    )?;
    tx.commit()?;
    Ok(FollowList {
        generation,
        items: req.items,
    })
}

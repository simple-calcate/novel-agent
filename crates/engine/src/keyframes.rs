//! Periodic materializations bound the number of actions needed for an interactive preview.
//! Only modified chapters are copied. Source events stay canonical and exports never include
//! a synthetic action. Every point is at the end of a committed batch in one recording epoch.
use crate::{
    Fault, Result,
    model::{Document, Payload, Project, Snapshot},
};
use rusqlite::{Connection, OptionalExtension, params};
use std::collections::BTreeSet;

const STRIDE: u64 = 512;
pub fn maybe_store(db: &Connection, p: &Project, steps: u64) -> Result<()> {
    let (total, seq): (u64, u64) = db.query_row(
        "SELECT total,latest FROM journal_sizes WHERE project=?1",
        [&p.doc.id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    if total / STRIDE == (total - steps) / STRIDE {
        return Ok(());
    }
    let prev: u64 = db.query_row(
        "SELECT COALESCE(MAX(seq),0) FROM replay_heads WHERE project=?1 AND epoch=?2",
        params![p.doc.id, p.epoch],
        |r| r.get(0),
    )?;
    db.execute(
        "INSERT INTO replay_heads(seq,project,epoch,doc) VALUES (?1,?2,?3,?4)",
        params![seq, p.doc.id, p.epoch, serde_json::to_string(&p.doc)?],
    )?;
    db.execute("INSERT INTO replay_bodies(seq,project,epoch,chapter,body)
        SELECT ?1,project,?3,chapter,body FROM bodies
        WHERE project=?2 AND chapter IN (
          SELECT chapter FROM events WHERE project=?2 AND epoch=?3 AND seq>?4 AND kind IN ('add','edit')
        )",params![seq,p.doc.id,p.epoch,prev])?;
    Ok(())
}
pub fn load(db: &Connection, id: &str, epoch: u32, target: u64) -> Result<(u64, Snapshot)> {
    let (start,base):(u64,String)=db.query_row(
        "SELECT seq,payload FROM events WHERE project=?1 AND epoch=?2 AND kind='baseline' AND seq<=?3 ORDER BY seq DESC LIMIT 1",
        params![id,epoch,target],|r|Ok((r.get(0)?,r.get(1)?))).optional()?.ok_or_else(||Fault::missing("轨迹起点"))?;
    let Payload::Baseline { mut snapshot } = serde_json::from_str(&base)? else {
        return Err(Fault::invalid("轨迹起点不完整。"));
    };
    let latest:Option<(u64,String)>=db.query_row(
        "SELECT seq,doc FROM replay_heads WHERE project=?1 AND epoch=?2 AND seq<=?3 ORDER BY seq DESC LIMIT 1",
        params![id,epoch,target],|r|Ok((r.get(0)?,r.get(1)?))).optional()?;
    let Some((seq, raw)) = latest else {
        return Ok((start, *snapshot));
    };
    let doc: Document = serde_json::from_str(&raw)?;
    let mut body = db.prepare_cached(
        "SELECT body FROM replay_bodies WHERE project=?1 AND epoch=?2
        AND chapter=?3 AND seq<=?4 ORDER BY seq DESC LIMIT 1",
    )?;
    let mut ids = BTreeSet::new();
    for c in &doc.chapters {
        let recorded: Option<String> = body
            .query_row(params![id, epoch, c.id, seq], |r| r.get(0))
            .optional()?;
        if let Some(text) = recorded {
            snapshot.bodies.insert(c.id.clone(), text);
        }
        if !snapshot.bodies.contains_key(&c.id) {
            return Err(Fault::missing("回放正文"));
        }
        ids.insert(&c.id);
    }
    snapshot.bodies.retain(|id, _| ids.contains(id));
    snapshot.doc = doc;
    Ok((seq, *snapshot))
}

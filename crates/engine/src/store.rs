//! SQLite is owned by the host. A mutation of the current document, its ordered events
//! and the acknowledgement used for retries live in one IMMEDIATE transaction.
use crate::{
    Fault, Result,
    model::*,
    reducer::{self, Buffers, check, valid_id},
};
use ropey::Rope;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    time::{SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn uid() -> String {
    Uuid::new_v4().to_string()
}

pub(crate) fn init(db: &mut Connection) -> Result<()> {
    db.busy_timeout(std::time::Duration::from_secs(5))?;
    db.execute_batch("PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;")?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let version: i64 = tx.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    match version {
        0 => tx.execute_batch(include_str!("schema.sql"))?,
        1..=8 => (),
        _ => {
            return Err(Fault::new(
                "schema",
                "本地数据来自更新的版本。请升级后打开，原文件未改动。",
            ));
        }
    }
    if version < 2 {
        tx.execute_batch(include_str!("migration_2.sql"))?;
    }
    if version < 3 {
        tx.execute_batch(include_str!("migration_3.sql"))?;
        crate::activity::rebuild(&tx)?;
    }
    if version < 4 {
        tx.execute_batch(include_str!("migration_4.sql"))?;
    }
    if version < 5 {
        tx.execute_batch(include_str!("migration_5.sql"))?;
    }
    if version < 6 {
        tx.execute_batch(include_str!("migration_6.sql"))?;
    }
    if version < 7 {
        tx.execute_batch(include_str!("migration_7.sql"))?;
        if version == 6 {
            crate::topics::index_existing(&tx)?;
        }
    }
    if version < 8 {
        tx.execute_batch(include_str!("migration_8.sql"))?;
    }
    tx.commit()?;
    Ok(())
}

pub fn open(db: &Connection, id: &str) -> Result<Project> {
    let raw: String = db
        .query_row("SELECT data FROM projects WHERE id=?1", [id], |r| r.get(0))
        .optional()?
        .ok_or_else(|| Fault::missing("作品"))?;
    Ok(serde_json::from_str(&raw)?)
}
pub fn version(db: &Connection, id: &str, rev: u64) -> Result<Project> {
    let p = open(db, id)?;
    if p.revision != rev {
        return Err(Fault::conflict());
    }
    Ok(p)
}
fn save(db: &Connection, p: &Project) -> Result<()> {
    db.execute(
        "UPDATE projects SET data=?2, summary=?3, updated=?4 WHERE id=?1",
        params![
            p.doc.id,
            serde_json::to_string(p)?,
            serde_json::to_string(&p.summary())?,
            p.updated_at
        ],
    )?;
    Ok(())
}
pub fn list(db: &Connection) -> Result<Vec<Summary>> {
    let mut s =
        db.prepare_cached("SELECT summary FROM projects ORDER BY updated DESC, rowid ASC")?;
    let rows = s.query_map([], |r| r.get::<_, String>(0))?;
    rows.map(|raw| Ok(serde_json::from_str(&raw?)?)).collect()
}
pub(crate) fn get_body(db: &Connection, id: &str, chapter: &str) -> Result<String> {
    db.prepare_cached("SELECT body FROM bodies WHERE project=?1 AND chapter=?2")?
        .query_row([id, chapter], |r| r.get(0))
        .optional()?
        .ok_or_else(|| Fault::missing("章节"))
}

fn put_body(db: &Connection, id: &str, chapter: &str, body: &str) -> Result<()> {
    db.prepare_cached(
        "INSERT INTO bodies(project,chapter,body) VALUES (?1,?2,?3)
        ON CONFLICT(project,chapter) DO UPDATE SET body=excluded.body",
    )?
    .execute([id, chapter, body])?;
    Ok(())
}
// save() writes data and summary atomically. A single-chapter read needs only
// the revision, not every chapter title and card in the manuscript. Require a
// transaction so a concurrent WAL writer cannot split the check and the read.
pub fn read(db: &rusqlite::Transaction<'_>, req: Read) -> Result<Body> {
    let raw: String = db
        .prepare_cached("SELECT summary FROM projects WHERE id=?1")?
        .query_row([&req.id], |r| r.get(0))
        .optional()?
        .ok_or_else(|| Fault::missing("作品"))?;
    let summary: Summary = serde_json::from_str(&raw)?;
    if summary.revision != req.revision || summary.id != req.id {
        return Err(Fault::conflict());
    }
    Ok(Body {
        body: get_body(db, &req.id, &req.chapter)?,
        revision: summary.revision,
    })
}
pub fn snapshot(db: &Connection, doc: &Document) -> Result<Snapshot> {
    let mut s =
        db.prepare_cached("SELECT chapter,body FROM bodies WHERE project=?1 ORDER BY chapter")?;
    let bodies = s
        .query_map([&doc.id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(Snapshot {
        doc: doc.clone(),
        bodies,
    })
}
fn start(db: &Connection, p: &Project) -> Result<()> {
    let snapshot = Box::new(snapshot(db, &p.doc)?);
    crate::journal::record(db, p, "system", &uid(), 0, &Payload::Baseline { snapshot })
}
pub(crate) fn insert(
    db: &Connection,
    input: Create,
    id: String,
    updated_at: u64,
) -> Result<Project> {
    reducer::validate_details(&input.details)?;
    check(
        !input.chapters.is_empty() && input.chapters.len() <= reducer::MAX_CHAPTERS,
        "请提供 1 至 10000 个章节。",
    )?;
    let mut doc = Document {
        id,
        details: input.details,
        chapters: Vec::with_capacity(input.chapters.len()),
        cards: vec![],
        active: String::new(),
        origin: input.origin,
    };
    // Imported chapters are already complete. Reuse the original strings
    // and check IDs in the body index instead of rescanning the directory.
    let mut bodies = BTreeMap::new();
    for c in input.chapters {
        let id = uid();
        doc.chapters
            .push(reducer::new_chapter(id.clone(), c.title, &c.body)?);
        check(bodies.insert(id, c.body).is_none(), "章节编号无效或重复。")?;
    }
    doc.active.clone_from(&doc.chapters[0].id);
    persist_new(db, doc, bodies, updated_at, input.recording)
}

fn persist_new(
    db: &Connection,
    doc: Document,
    bodies: impl IntoIterator<Item = (String, String)>,
    updated_at: u64,
    recording: bool,
) -> Result<Project> {
    let p = Project {
        doc,
        revision: 1,
        updated_at,
        recording,
        trashed: false,
        epoch: u32::from(recording),
    };
    db.execute(
        "INSERT INTO projects(id,data,summary,updated) VALUES (?1,?2,?3,?4)",
        params![
            p.doc.id,
            serde_json::to_string(&p)?,
            serde_json::to_string(&p.summary())?,
            updated_at
        ],
    )?;
    for (ch, body) in bodies {
        put_body(db, &p.doc.id, &ch, &body)?;
    }
    if p.recording {
        start(db, &p)?;
    }
    Ok(p)
}

pub fn create(db: &mut Connection, input: Create) -> Result<Project> {
    check(input.origin != Origin::Sample, "示例类型仅供内置书稿使用。")?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let p = insert(&tx, input, uid(), now())?;
    tx.commit()?;
    Ok(p)
}

/// Restore always creates a separate project. External content cannot claim the
/// provenance of original work, even if the source project had that provenance.
pub fn restore(db: &mut Connection, input: Restore) -> Result<Project> {
    check(input.backup.schema == 1, "不支持此作品包版本。")?;
    let copy = input.backup.snapshot;
    crate::archive::validate_baseline(&copy, &copy.doc.id)?;
    reducer::validate_details(&input.details)?;
    let mut doc = copy.doc;
    doc.id = uid();
    doc.details = input.details;
    if doc.origin != Origin::Sample {
        doc.origin = Origin::Imported;
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let p = persist_new(&tx, doc, copy.bodies, now(), input.recording)?;
    tx.commit()?;
    Ok(p)
}

/// Re-delivery of the same request is idempotent even after the reply or process was lost.
pub fn commit(db: &mut Connection, input: Batch, categories: &BTreeSet<String>) -> Result<Ack> {
    check(
        valid_id(&input.session) && valid_id(&input.request_id),
        "保存会话编号无效。",
    )?;
    check(
        !input.steps.is_empty() && input.steps.len() <= 4096,
        "每批需要 1 至 4096 个操作。",
    )?;
    let digest = Sha256::digest(serde_json::to_vec(&input)?).to_vec();
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let prior: Option<(Vec<u8>, String)> = tx
        .query_row(
            "SELECT digest,ack FROM receipts WHERE project=?1 AND request=?2",
            [&input.id, &input.request_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    if let Some((hash, raw)) = prior {
        if hash != digest {
            return Err(Fault::conflict());
        }
        return Ok(serde_json::from_str(&raw)?);
    }
    let mut p = if let Some(start) = input.first_page {
        check(
            input.revision == 0 && valid_id(&input.id),
            "新稿的版本或标识无效。",
        )?;
        check(
            input
                .steps
                .iter()
                .any(|s| !matches!(s.op, Op::Gesture { .. } | Op::Consult { .. })),
            "新稿缺少实际修改。",
        )?;
        if tx
            .prepare_cached("SELECT 1 FROM projects WHERE id=?1")?
            .exists([&input.id])?
        {
            return Err(Fault::conflict());
        }
        reducer::validate_details(&start.details)?;
        let mut doc = Document {
            id: input.id.clone(),
            details: start.details,
            origin: Origin::Original,
            chapters: vec![],
            cards: vec![],
            active: String::new(),
        };
        reducer::apply(
            &mut doc,
            &mut Buffers::new(),
            &Op::Add {
                id: start.chapter.clone(),
                title: start.title,
                body: String::new(),
                after: None,
            },
        )?;
        persist_new(
            &tx,
            doc,
            [(start.chapter, String::new())],
            now(),
            start.recording,
        )?
    } else {
        check(input.revision > 0, "首次落笔缺少新稿信息。")?;
        open(&tx, &input.id)?
    };
    if input.revision != 0 && input.revision != p.revision {
        // A second reader focusing the page must not invalidate the author's text.
        // Advance over a short, completely accounted-for sequence of gesture-only
        // revisions. Any missing revision or material change still fails closed.
        let Some(gap) = p
            .revision
            .checked_sub(input.revision)
            .filter(|n| *n <= 512 && p.recording)
        else {
            return Err(Fault::conflict());
        };
        let safe: u64 = tx.query_row(
            "SELECT COUNT(*) FROM (
            SELECT revision FROM events WHERE project=?1 AND revision>?2
            GROUP BY revision HAVING SUM(kind NOT IN ('gesture','consult'))=0
        )",
            params![input.id, input.revision],
            |r| r.get(0),
        )?;
        if safe != gap {
            return Err(Fault::conflict());
        }
    }
    let step_count = input.steps.len() as u64;
    check(!p.trashed, "请先从回收站恢复作品。")?;
    p.revision += 1;
    let saved = now();
    let mut buffers = Buffers::new();
    let mut dirty = BTreeSet::new();
    let mut words = BTreeMap::new();
    let count_words = crate::growth::enabled(&tx)?;
    for (i, step) in input.steps.into_iter().enumerate() {
        match &step.op {
            Op::Edit { chapter, .. }
            | Op::Gesture {
                chapter,
                selection: Some(_),
                ..
            } => {
                if !buffers.contains_key(chapter) {
                    buffers.insert(
                        chapter.clone(),
                        Rope::from_str(&get_body(&tx, &input.id, chapter)?),
                    );
                }
                if matches!(step.op, Op::Edit { .. }) {
                    dirty.insert(chapter.clone());
                }
            }
            Op::Add { id, .. } | Op::Remove { chapter: id } => {
                dirty.insert(id.clone());
            }
            Op::PutCard { card } => {
                let existing = p.doc.cards.iter().find(|c| c.id == card.id);
                check(
                    card.category == "reason" // legacy v1 clients and backups
                        || categories.contains(&card.category)
                        || existing.is_some_and(|c| c.category == card.category),
                    "未注册的卡片类型。",
                )?;
                // An unchanged historical quote stays valid even after the source
                // chapter or log has been removed. Only verify newly linked text.
                if let Some(anchor) = card
                    .anchor
                    .as_ref()
                    .filter(|a| existing.and_then(|c| c.anchor.as_ref()) != Some(*a))
                {
                    if let Some(seq) = anchor.event {
                        let revision: Option<u64> = tx
                            .query_row(
                                "SELECT revision FROM events WHERE project=?1 AND seq=?2",
                                params![p.doc.id, seq],
                                |r| r.get(0),
                            )
                            .optional()?;
                        check(revision == Some(anchor.revision), "回顾的轨迹版本无效。")?;
                        let past = crate::journal::replay(
                            &tx,
                            Replay {
                                id: p.doc.id.clone(),
                                seq,
                            },
                        )?;
                        let body = past
                            .bodies
                            .get(&anchor.chapter)
                            .ok_or_else(|| Fault::missing("原文"))?;
                        reducer::verify_quote(body, anchor)?;
                    } else {
                        check(
                            anchor.revision == input.revision,
                            "请先保存正文，再引用当前版本。",
                        )?;
                        let body = get_body(&tx, &p.doc.id, &anchor.chapter)?;
                        reducer::verify_quote(&body, anchor)?;
                    }
                }
            }
            _ => {}
        }
        let before = crate::activity::Before::capture(&p.doc, &step.op);
        reducer::apply(&mut p.doc, &mut buffers, &step.op)?;
        if count_words {
            crate::growth::count(&tx, &p.doc, &buffers, &step)?
        }
        if !matches!(step.op, Op::Gesture { .. } | Op::Consult { .. }) {
            p.updated_at = saved;
        }
        if p.recording {
            let payload = Payload::Action { step };
            crate::journal::record(
                &tx,
                &p,
                &input.session,
                &input.request_id,
                i as u32,
                &payload,
            )?;
            if let Payload::Action { step } = &payload {
                crate::activity::action(
                    &tx,
                    crate::activity::Context {
                        doc: &p.doc,
                        seq: tx.last_insert_rowid() as u64,
                        epoch: p.epoch,
                        session: &input.session,
                        at: step.at,
                    },
                    &buffers,
                    before,
                    &step.op,
                )?;
            }
        }
    }
    for id in dirty {
        if let Some(text) = buffers.get(&id) {
            put_body(&tx, &input.id, &id, &text.to_string())?;
            if let Some(c) = p.doc.chapters.iter().find(|c| c.id == id) {
                words.insert(id, c.words);
            }
        } else {
            tx.execute(
                "DELETE FROM bodies WHERE project=?1 AND chapter=?2",
                [&input.id, &id],
            )?;
        }
    }
    save(&tx, &p)?;
    if p.recording {
        crate::keyframes::maybe_store(&tx, &p, step_count)?;
    }
    let ack = Ack {
        revision: p.revision,
        updated_at: p.updated_at,
        words,
    };
    tx.execute(
        "INSERT INTO receipts(project,request,digest,ack,revision) VALUES (?1,?2,?3,?4,?5)",
        params![
            p.doc.id,
            input.request_id,
            digest,
            serde_json::to_string(&ack)?,
            p.revision
        ],
    )?;
    // Keep a bounded retry window. Older stale requests are still rejected by the CAS.
    tx.execute(
        "DELETE FROM receipts WHERE project=?1 AND revision < ?2",
        params![input.id, p.revision.saturating_sub(512)],
    )?;
    tx.commit()?;
    Ok(ack)
}

pub fn recording(db: &mut Connection, req: Switch) -> Result<Project> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let mut p = version(&tx, &req.id, req.revision)?;
    check(!p.trashed, "请先恢复作品。")?;
    if p.recording != req.enabled {
        p.revision += 1;
        p.recording = req.enabled;
        if p.recording {
            p.epoch += 1;
            start(&tx, &p)?;
        } else {
            crate::journal::record(&tx, &p, "system", &uid(), 0, &Payload::Paused)?;
        }
        save(&tx, &p)?;
    }
    tx.commit()?;
    Ok(p)
}

pub fn purge(db: &mut Connection, req: Version) -> Result<Project> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let mut p = version(&tx, &req.id, req.revision)?;
    check(!p.recording, "请先暂停记录，再清除轨迹。")?;
    tx.execute("DELETE FROM events WHERE project=?1", [&req.id])?;
    tx.execute("DELETE FROM journal_sizes WHERE project=?1", [&req.id])?;
    tx.execute("DELETE FROM receipts WHERE project=?1", [&req.id])?;
    p.revision += 1;
    save(&tx, &p)?;
    tx.commit()?;
    Ok(p)
}

pub fn trash(db: &mut Connection, req: Switch) -> Result<Project> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let mut p = version(&tx, &req.id, req.revision)?;
    p.trashed = req.enabled;
    p.revision += 1;
    if p.recording {
        crate::journal::record(
            &tx,
            &p,
            "system",
            &uid(),
            0,
            &Payload::Recycled { trashed: p.trashed },
        )?;
    }
    save(&tx, &p)?;
    tx.commit()?;
    Ok(p)
}
pub fn erase(db: &mut Connection, req: Version) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let p = version(&tx, &req.id, req.revision)?;
    check(p.trashed, "仅能永久删除回收站中的作品。")?;
    tx.execute("DELETE FROM projects WHERE id=?1", [&req.id])?;
    tx.commit()?;
    Ok(())
}

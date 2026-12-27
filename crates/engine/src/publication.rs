//! Local handoff to an author's publishing console. Neither raw notes nor the
//! public text is duplicated in the ledger. A receipt identifies one proof.
use crate::{
    Fault, Result,
    model::*,
    notation,
    reducer::{check, count},
    store,
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use sha2::{Digest, Sha256};
use uuid::Uuid;

fn short_title(title: &str) -> &str {
    let Some(rest) = title.strip_prefix('第') else {
        return title;
    };
    let rest = rest.trim_start_matches(|c: char| {
        "0123456789０１２３４５６７８９零〇一二三四五六七八九十百千万两".contains(c)
    });
    if rest.len() == title.len() - '第'.len_utf8() {
        return title;
    }
    let Some(tail) = rest.strip_prefix(['章', '回', '节']) else {
        return title;
    };
    let tail = tail.trim_start_matches(|c: char| c.is_whitespace() || "、：:·.．—-".contains(c));
    if tail.is_empty() { title } else { tail }
}

fn typeset(body: String, format: Typesetting) -> String {
    if format == Typesetting::Original {
        return body;
    }
    let mut result = String::with_capacity(body.len());
    for line in body.split('\n').map(str::trim).filter(|s| !s.is_empty()) {
        if !result.is_empty() {
            result.push_str(if format == Typesetting::Spaced {
                "\n\n"
            } else {
                "\n"
            });
        }
        if format == Typesetting::Indented {
            result.push_str("　　");
        }
        result.push_str(line);
    }
    result
}

pub fn prepare(db: &Connection, req: ProofRequest) -> Result<ChapterProof> {
    let project = store::open(db, &req.id)?;
    if project.revision != req.revision {
        return Err(Fault::new("stale_proof", "文稿已更新，请重新读取并核对。"));
    }
    check(!project.trashed, "请先从回收站恢复这部作品。")?;
    let chapter = project
        .doc
        .chapters
        .iter()
        .find(|c| c.id == req.chapter)
        .ok_or_else(|| Fault::missing("章节"))?;
    let raw = store::get_body(db, &req.id, &req.chapter)?;
    let hidden = raw
        .split('\n')
        .filter(|l| notation::split(l).is_some())
        .count() as u32;
    let source = notation::Prose::new(&raw);
    let body = typeset(source.body.into_owned(), req.typesetting);
    let visible = notation::split(&chapter.title)
        .map_or(chapter.title.as_str(), |p| p.0)
        .trim();
    let short = short_title(visible);
    let title = (if req.drop_number { short } else { visible }).to_owned();
    let mut hash = Sha256::new();
    hash.update((title.len() as u64).to_be_bytes());
    hash.update(title.as_bytes());
    hash.update(body.as_bytes());
    let digest = format!("{:x}", hash.finalize());
    Ok(ChapterProof {
        title,
        words: count(&body),
        can_drop_number: short != visible,
        body,
        hidden,
        digest,
    })
}

pub fn list(db: &Connection, req: Id) -> Result<Publications> {
    let mut statement = db.prepare_cached(
        "SELECT receipt FROM publications WHERE project=?1 ORDER BY chapter,destination",
    )?;
    let rows = statement.query_map([&req.id], |r| r.get::<_, String>(0))?;
    let items = rows
        .map(|r| Ok(serde_json::from_str(&r?)?))
        .collect::<Result<_>>()?;
    Ok(Publications { items })
}

pub fn mark(db: &mut Connection, req: PublicationChange) -> Result<Publications> {
    check(
        !req.destination.is_empty()
            && req.destination.len() <= 253
            && req
                .destination
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b".-_".contains(&c)),
        "发布目标需要使用简短的平台标识。",
    )?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let id = &req.request.id;
    let chapter = &req.request.chapter;
    let key = params![id, chapter, req.destination];
    let old: Option<String> = tx
        .query_row(
            "SELECT receipt FROM publications WHERE project=?1 AND chapter=?2 AND destination=?3",
            key,
            |r| r.get(0),
        )
        .optional()?;
    let token = old
        .map(|s| serde_json::from_str::<PublicationReceipt>(&s).map(|r| r.token))
        .transpose()?;
    if req.previous != token {
        return Err(Fault::new(
            "stale_receipt",
            "其他窗口已修改发布记录，请刷新后再确认。",
        ));
    }
    if let Some(stage) = req.stage {
        let proof = prepare(&tx, req.request.clone())?;
        check(
            proof.words > 0 && !proof.title.is_empty(),
            "请补充章名与正文后再标记。",
        )?;
        check(proof.digest == req.digest, "交稿内容已变动，请重新核对。")?;
        check(
            match stage {
                PublicationStage::Planned => req
                    .planned_at
                    .is_some_and(|at| at > 0 && at < 253_402_300_800_000),
                _ => req.planned_at.is_none(),
            },
            "请检查计划发布时间。",
        )?;
        let receipt = PublicationReceipt {
            chapter: chapter.clone(),
            destination: req.destination.clone(),
            stage,
            planned_at: req.planned_at,
            marked_at: store::now(),
            digest: req.digest,
            token: Uuid::new_v4().to_string(),
            typesetting: req.request.typesetting,
            drop_number: req.request.drop_number,
        };
        tx.execute(
            "INSERT INTO publications(project,chapter,destination,receipt) VALUES(?1,?2,?3,?4)
          ON CONFLICT(project,chapter,destination) DO UPDATE SET receipt=excluded.receipt",
            params![
                id,
                chapter,
                req.destination,
                serde_json::to_string(&receipt)?
            ],
        )?;
    } else {
        tx.execute(
            "DELETE FROM publications WHERE project=?1 AND chapter=?2 AND destination=?3",
            key,
        )?;
    }
    let updated = list(&tx, Id { id: id.clone() })?;
    tx.commit()?;
    Ok(updated)
}

//! Per-book inverted index for author extracts. No manuscript search,
//! model suggestions or external embedding service participate.
use super::{available, conflict};
use crate::{Result, model::*, reducer::check};
use rusqlite::{Connection, params};
use std::collections::BTreeSet;

// The client removes generic writing verbs from a query. Keep the literal
// bigrams of the source here so it can change that list without reindexing.
fn words(text: &str) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let mut prev = None;
    let mut token = String::new();
    for c in text.chars().chain([' ']) {
        if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '\'') {
            token.push(c.to_ascii_lowercase());
            prev = None;
            continue;
        }
        if (2..=64).contains(&token.len()) {
            out.insert(std::mem::take(&mut token));
        }
        token.clear();
        if c.is_alphabetic() {
            if let Some(a) = prev {
                out.insert(String::from_iter([a, c]));
            }
            prev = Some(c);
        } else {
            prev = None;
        }
    }
    out
}
fn index(db: &Connection, book: &str, topic: &str, note: &TopicMemory) -> Result<()> {
    if note.kind == RecallKind::Proposal {
        return Ok(());
    }
    let tags = words(&note.text);
    if tags.is_empty() {
        return Ok(());
    }
    let id = db
        .prepare_cached(
            "INSERT INTO topic_facts(project,topic,ordinal,data) VALUES(?1,?2,?3,?4) RETURNING id",
        )?
        .query_row(
            params![book, topic, note.ordinal, serde_json::to_string(note)?],
            |r| r.get::<_, i64>(0),
        )?;
    let mut insert =
        db.prepare_cached("INSERT INTO topic_words(project,word,fact) VALUES(?1,?2,?3)")?;
    for word in tags {
        insert.execute(params![book, word, id])?;
    }
    Ok(())
}
pub(super) fn update(
    db: &Connection,
    book: &str,
    head: &TopicHead,
    ordinal: u32,
    append: bool,
) -> Result<()> {
    if !append {
        db.execute(
            "DELETE FROM topic_facts WHERE project=?1 AND topic=?2 AND ordinal=?3",
            params![book, head.id, ordinal],
        )?;
    }
    for note in head.memories.iter().filter(|n| n.ordinal == ordinal) {
        index(db, book, &head.id, note)?;
    }
    Ok(())
}

pub(crate) fn index_existing(db: &Connection) -> Result<()> {
    let mut query = db.prepare("SELECT project,data FROM topic_heads")?;
    let mut rows = query.query([])?;
    while let Some(row) = rows.next()? {
        let book: String = row.get(0)?;
        let head: TopicHead = serde_json::from_str(&row.get::<_, String>(1)?)?;
        for note in &head.memories {
            index(db, &book, &head.id, note)?;
        }
    }
    Ok(())
}
pub fn search(db: &Connection, req: TopicSearch) -> Result<Vec<TopicHit>> {
    available(db, &req.id)?;
    check(
        !req.words.is_empty()
            && req.words.len() <= 32
            && req.words.iter().all(|w| (2..=64).contains(&w.len())),
        "无效的话题检索词。",
    )?;
    let allowed:bool=db.query_row(
        "SELECT EXISTS(SELECT 1 FROM topic_desks WHERE project=?1 AND generation=?2 AND client=?3 AND lane=?4)",
        params![req.id,req.generation,req.client,req.lane], |r| r.get(0))?;
    if !allowed {
        return Err(conflict());
    }
    // Count only eligible extracts. Repeated names and places must not
    // bury a rare object under the latest page of otherwise common hits.
    let mut query = db.prepare_cached(
        "WITH eligible AS MATERIALIZED (
           SELECT id FROM topic_heads
           WHERE project=?1 AND (?3 IS NULL OR id=?3)
             AND json_extract(data,'$.lane')=?4 AND json_extract(data,'$.state')!='closed'
         ), matches AS MATERIALIZED (
           SELECT w.word, w.fact FROM topic_words w
           JOIN topic_facts f ON f.id=w.fact
           WHERE w.project=?1 AND w.word IN (SELECT value FROM json_each(?2))
             AND f.project=?1 AND f.topic IN (SELECT id FROM eligible)
         ), freq AS (
           SELECT word, count(*) AS n FROM matches GROUP BY word
         ), hits AS (
           SELECT fact, sum(1.0 / n) AS score FROM matches JOIN freq USING(word) GROUP BY fact
         )
         SELECT f.topic,f.data FROM hits JOIN topic_facts f ON f.id=hits.fact
         ORDER BY hits.score DESC, f.id DESC LIMIT 24",
    )?;
    let mut rows = query.query(params![
        req.id,
        serde_json::to_string(&req.words)?,
        req.topic,
        req.lane
    ])?;
    let mut hits = Vec::new();
    while let Some(row) = rows.next()? {
        hits.push(TopicHit {
            topic: row.get(0)?,
            memory: serde_json::from_str(&row.get::<_, String>(1)?)?,
        });
    }
    Ok(hits)
}

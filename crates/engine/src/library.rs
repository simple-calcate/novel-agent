use crate::{
    Result,
    model::*,
    reducer::{check, short},
    store,
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};

pub fn all_cards(db: &Connection) -> Result<Vec<CardEntry>> {
    let mut result = Vec::new();
    for book in store::list(db)?
        .into_iter()
        .filter(|b| !b.trashed && b.cards > 0)
    {
        let doc = store::open(db, &book.id)?.doc;
        for card in doc.cards {
            let chapter_title = doc
                .chapters
                .iter()
                .find(|c| Some(&c.id) == card.chapter.as_ref())
                .map(|c| c.title.clone());
            result.push(CardEntry {
                project: book.id.clone(),
                book_title: book.details.title.clone(),
                chapter_title,
                card,
            });
        }
    }
    result.sort_by_key(|c| std::cmp::Reverse(c.card.updated_at));
    Ok(result)
}

pub fn search(db: &Connection, query: Search) -> Result<Vec<Hit>> {
    let q = query.query.trim().to_ascii_lowercase();
    check(short(&q, 160), "请输入 1 至 160 字的搜索词。")?;
    let mut result = Vec::new();
    let mut s = db.prepare_cached(
        "SELECT chapter,substr(body,max(1,instr(lower(body),?2)-16),75)
        FROM bodies WHERE project=?1 AND instr(lower(body),?2)>0 LIMIT 60",
    )?;
    for book in store::list(db)?
        .into_iter()
        .filter(|b| !b.trashed && query.id.as_ref().is_none_or(|id| *id == b.id))
    {
        let doc = store::open(db, &book.id)?.doc;
        if doc.details.title.to_ascii_lowercase().contains(&q)
            || doc.details.synopsis.to_ascii_lowercase().contains(&q)
        {
            result.push(Hit {
                id: book.id.clone(),
                chapter: None,
                card: None,
                title: book.details.title.clone(),
                excerpt: doc.details.synopsis.chars().take(80).collect(),
            });
        }
        for card in &doc.cards {
            if card.title.to_ascii_lowercase().contains(&q)
                || card.content.to_ascii_lowercase().contains(&q)
            {
                result.push(Hit {
                    id: book.id.clone(),
                    chapter: card.chapter.clone(),
                    card: Some(card.id.clone()),
                    title: format!("{} · {}", doc.details.title, card.title),
                    excerpt: card.content.chars().take(80).collect(),
                });
                if result.len() >= 60 {
                    break;
                }
            }
        }
        let rows = s
            .query_map(params![book.id, q], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })?
            .collect::<rusqlite::Result<std::collections::BTreeMap<_, _>>>()?;
        for ch in &doc.chapters {
            if ch.title.to_ascii_lowercase().contains(&q) || rows.contains_key(&ch.id) {
                result.push(Hit {
                    id: book.id.clone(),
                    chapter: Some(ch.id.clone()),
                    card: None,
                    title: format!("{} · {}", doc.details.title, ch.title),
                    excerpt: rows.get(&ch.id).cloned().unwrap_or_default(),
                });
            }
            if result.len() >= 60 {
                break;
            }
        }
        if result.len() >= 60 {
            break;
        }
    }
    result.truncate(60);
    Ok(result)
}

pub fn prepare(db: &mut Connection, samples: bool) -> Result<String> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let current: Option<String> = tx
        .query_row(
            "SELECT value FROM preferences WHERE key='workspace'",
            [],
            |r| r.get(0),
        )
        .optional()?;
    let id = if let Some(id) = current {
        id
    } else {
        let id = uuid::Uuid::new_v4().to_string();
        tx.execute(
            "INSERT INTO preferences(key,value) VALUES ('workspace',?1)",
            [&id],
        )?;
        if samples {
            let examples: Vec<Create> = serde_json::from_str(include_str!("samples.json"))?;
            for (i, book) in examples.into_iter().enumerate() {
                store::insert(&tx, book, format!("sample-{}", i + 1), 0)?;
            }
        }
        id
    };
    tx.commit()?;
    Ok(id)
}

/// Only the active chapter's tail, plus the last few actions. Do not scan
/// every chapter in every book just to display the desk.
pub fn desk(db: &Connection, req: Version) -> Result<Desk> {
    let project = store::version(db, &req.id, req.revision)?;
    let doc = &project.doc;
    let mut materials = std::collections::BTreeMap::new();
    let mut last_action = String::new();
    if project.recording {
        let mut s=db.prepare_cached("SELECT description,detail FROM activities WHERE project=?1 AND epoch=?2 ORDER BY seq DESC LIMIT 24")?;
        let mut rows = s.query(params![req.id, project.epoch])?;
        while let Some(r) = rows.next()? {
            let act: Activity = serde_json::from_str(&r.get::<_, String>(1)?)?;
            if last_action.is_empty() {
                last_action = r.get(0)?;
            }
            if let Some(card) = act
                .target
                .as_deref()
                .and_then(|id| doc.cards.iter().find(|c| c.id == id))
            {
                materials
                    .entry(card.category.clone())
                    .or_insert_with(|| card.title.clone());
            } else if act.target.is_none()
                && !act.label.is_empty()
                && let Some((kind, "read" | "cite")) = act.tool.split_once('.')
                && matches!(kind, "person" | "outline" | "time")
            {
                materials.entry(kind.into()).or_insert(act.label);
            }
        }
    }
    let (tail, cut): (String, bool) = db.query_row(
        "SELECT substr(body,-4096),length(body)>4096 FROM bodies WHERE project=?1 AND chapter=?2",
        params![req.id, doc.active],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    // A cropped first line may begin in a private note. Never quote it.
    let clean = if cut {
        tail.split_once('\n').map_or("", |(_, t)| t)
    } else {
        tail.as_str()
    };
    for line in clean.lines().rev() {
        if let Some((_, note)) = crate::notation::split(line) {
            let mut chars = note.trim().chars();
            let kind = match chars.next() {
                Some('@' | '＠') => "person",
                Some('#' | '＃') => "outline",
                Some('~' | '～') => "time",
                _ => continue,
            };
            if let Some((title, _)) = chars.as_str().split_once([':', '：'])
                && short(title, 64)
            {
                materials
                    .entry(kind.into())
                    .or_insert_with(|| title.trim().to_owned());
            }
        }
    }
    let excerpt = if doc.details.synopsis.trim().is_empty() {
        let visible = crate::notation::Prose::new(clean);
        let line = visible
            .body
            .lines()
            .rev()
            .find(|s| !s.trim().is_empty())
            .unwrap_or("")
            .trim();
        if line.chars().count() > 112 {
            let tail: String = line
                .chars()
                .rev()
                .take(110)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect();
            format!("…{tail}")
        } else {
            line.into()
        }
    } else {
        String::new()
    };
    for kind in ["person", "outline", "time"] {
        if let Some(card) = doc
            .cards
            .iter()
            .filter(|c| c.category == kind)
            .max_by_key(|c| c.updated_at)
        {
            materials
                .entry(kind.into())
                .or_insert_with(|| card.title.clone());
        }
    }
    Ok(Desk {
        excerpt,
        materials,
        last_action,
    })
}

/// Unlike the interactive full-text search, no hit may cross a private
/// margin or another project's boundary. Remove private text before matching.
pub fn passages(db: &Connection, req: AssistantSearch) -> Result<Vec<Passage>> {
    let needle = req.query.trim().to_ascii_lowercase();
    check(short(&needle, 100), "请提供 1 至 100 字的关键词。")?;
    let p = store::version(db, &req.id, req.revision)?;
    let mut result = vec![];
    let mut stmt = db.prepare_cached(
        "SELECT body FROM bodies WHERE project=?1 AND chapter=?2 AND instr(lower(body),?3)>0",
    )?;
    for chapter in p.doc.chapters {
        let Some(raw) = stmt
            .query_row(params![req.id, chapter.id, needle], |r| {
                r.get::<_, String>(0)
            })
            .optional()?
        else {
            continue;
        };
        for (i, line) in raw.lines().enumerate() {
            let line = match crate::notation::split(line) {
                Some((prefix, note)) if req.include_notes => format!("{prefix}（思路）{note}"),
                Some((prefix, _)) => prefix.to_string(),
                None => line.to_string(),
            };
            if let Some(index) = line.to_ascii_lowercase().find(&needle) {
                let start = line[..index].chars().count().saturating_sub(65);
                result.push(Passage {
                    chapter: chapter.id.clone(),
                    title: chapter.title.clone(),
                    line: i as u32 + 1,
                    text: line.chars().skip(start).take(240).collect(),
                });
                if result.len() >= 12 {
                    return Ok(result);
                }
            }
        }
    }
    Ok(result)
}

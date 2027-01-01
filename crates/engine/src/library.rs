use crate::{Result, model::*, reducer::short, store};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};

pub fn all_cards(db: &Connection) -> Result<Vec<CardEntry>> {
    let mut result = Vec::new();
    for book in store::list(db)?
        .into_iter()
        .filter(|b| !b.trashed && b.cards > 0)
    {
        let doc = store::open(db, &book.id)?.doc;
        let titles: std::collections::HashMap<_, _> =
            doc.chapters.iter().map(|c| (&c.id, &c.title)).collect();
        for card in doc.cards {
            let chapter_title = card
                .chapter
                .as_ref()
                .and_then(|id| titles.get(id).copied())
                .cloned();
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

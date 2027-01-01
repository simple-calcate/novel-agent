//! Library results and model context share a reader, not a visibility policy.
use crate::{
    Fault, Result,
    model::*,
    notation,
    reducer::{check, short},
    store,
};
use rusqlite::Connection;
use std::{borrow::Cow, collections::HashSet, ops::ControlFlow};

const LIBRARY_LIMIT: usize = 60;
const PASSAGE_LIMIT: usize = 12;

struct Found<'a> {
    source: &'a str,
    at: usize,
    chars: usize,
}

impl Found<'_> {
    fn excerpt(&self, before: usize, width: usize) -> String {
        let start = self.source[..self.at]
            .char_indices()
            .rev()
            .take(before)
            .last()
            .map_or(self.at, |(i, _)| i);
        self.source[start..]
            .chars()
            .take(width.max(self.chars + before))
            .collect()
    }
}

struct Needle {
    text: String,
    fold_ascii: bool,
    chars: usize,
}

impl Needle {
    fn new(query: &str, limit: usize, message: &str) -> Result<Self> {
        let query = query.trim();
        check(short(query, limit), message)?;
        Ok(Self {
            text: query.to_ascii_lowercase(),
            fold_ascii: query.bytes().any(|b| b.is_ascii_alphabetic()),
            chars: query.chars().count(),
        })
    }

    fn find<'a>(&self, source: &'a str) -> Option<Found<'a>> {
        // ASCII folding preserves byte offsets. Ordinary Chinese searches
        // need no allocation, including for chapters with no matches.
        let at = if self.fold_ascii {
            source.to_ascii_lowercase().find(&self.text)
        } else {
            source.find(&self.text)
        }?;
        Some(Found {
            source,
            at,
            chars: self.chars,
        })
    }

    fn preview(&self, title: &str, text: &str) -> Option<String> {
        self.find(text)
            .map(|m| m.excerpt(16, 80))
            .or_else(|| self.find(title).map(|_| text.chars().take(80).collect()))
    }

    /// Look up the first page in order, so common queries can stop early.
    /// If the query is sparse, one sequential scan for candidate IDs avoids
    /// thousands of random reads. Only the directory determines hit order.
    fn visit<'a, const PREFILTER: bool>(
        &self,
        db: &Connection,
        book: &str,
        chapters: impl ExactSizeIterator<Item = &'a Chapter>,
        mut visit: impl FnMut(&Chapter, Option<Found<'_>>) -> ControlFlow<()>,
    ) -> Result<()> {
        let mut stmt =
            db.prepare_cached("SELECT body FROM bodies WHERE project=?1 AND chapter=?2")?;
        stmt.raw_bind_parameter(1, book)?;
        let mut candidates = None;
        let mut saw_miss = false;
        let count = chapters.len();
        for (i, chapter) in chapters.enumerate() {
            if PREFILTER && i == LIBRARY_LIMIT && saw_miss && count > 2 * LIBRARY_LIMIT {
                let sql = if self.fold_ascii {
                    "SELECT chapter FROM bodies WHERE project=?1 AND instr(lower(body),?2)>0"
                } else {
                    "SELECT chapter FROM bodies WHERE project=?1 AND instr(body,?2)>0"
                };
                candidates = Some(
                    db.prepare_cached(sql)?
                        .query_map([book, &self.text], |row| row.get(0))?
                        .collect::<rusqlite::Result<HashSet<String>>>()?,
                );
            }
            let flow = if candidates
                .as_ref()
                .is_some_and(|ids| !ids.contains(&chapter.id))
            {
                visit(chapter, None)
            } else {
                stmt.raw_bind_parameter(2, &chapter.id)?;
                let mut rows = stmt.raw_query();
                let row = rows.next()?.ok_or_else(|| Fault::missing("章节"))?;
                let body = row.get_ref(0)?.as_str().map_err(rusqlite::Error::from)?;
                let found = self.find(body);
                saw_miss |= found.is_none();
                visit(chapter, found)
            };
            if flow.is_break() {
                break;
            }
        }
        Ok(())
    }

    // Recheck a complete source line before taking a snippet. A raw hit in a
    // private margin must never consume a visible result slot.
    fn passage(&self, line: &str, notes: bool) -> Option<String> {
        let visible = match notation::split(line) {
            Some((prefix, note)) if notes => Cow::Owned(format!("{prefix}（思路）{note}")),
            Some((prefix, _)) => Cow::Borrowed(prefix),
            None => Cow::Borrowed(line),
        };
        self.find(&visible).map(|m| m.excerpt(65, 240))
    }
}

pub fn library<const PREFILTER: bool>(db: &Connection, query: Search) -> Result<Vec<Hit>> {
    let q = Needle::new(&query.query, 160, "请输入 1 至 160 字的搜索词。")?;
    let mut result = Vec::new();
    for book in store::list(db)?
        .into_iter()
        .filter(|b| !b.trashed && query.id.as_ref().is_none_or(|id| *id == b.id))
    {
        let doc = store::open(db, &book.id)?.doc;
        let title = &doc.details.title;
        if let Some(excerpt) = q.preview(title, &doc.details.synopsis) {
            result.push(Hit {
                id: book.id.clone(),
                chapter: None,
                card: None,
                title: title.clone(),
                excerpt,
            });
            if result.len() == LIBRARY_LIMIT {
                return Ok(result);
            }
        }
        for card in &doc.cards {
            if let Some(excerpt) = q.preview(&card.title, &card.content) {
                result.push(Hit {
                    id: book.id.clone(),
                    chapter: card.chapter.clone(),
                    card: Some(card.id.clone()),
                    title: format!("{title} · {}", card.title),
                    excerpt,
                });
                if result.len() == LIBRARY_LIMIT {
                    return Ok(result);
                }
            }
        }
        q.visit::<PREFILTER>(db, &doc.id, doc.chapters.iter(), |chapter, body| {
            let excerpt = body.map(|m| m.excerpt(16, 75));
            if excerpt.is_some() || q.find(&chapter.title).is_some() {
                result.push(Hit {
                    id: book.id.clone(),
                    chapter: Some(chapter.id.clone()),
                    card: None,
                    title: format!("{title} · {}", chapter.title),
                    excerpt: excerpt.unwrap_or_default(),
                });
            }
            if result.len() == LIBRARY_LIMIT {
                ControlFlow::Break(())
            } else {
                ControlFlow::Continue(())
            }
        })?;
        if result.len() == LIBRARY_LIMIT {
            break;
        }
    }
    Ok(result)
}

pub fn passages<const PREFILTER: bool>(
    db: &Connection,
    req: AssistantSearch,
) -> Result<Vec<Passage>> {
    let q = Needle::new(&req.query, 100, "请提供 1 至 100 字的关键词。")?;
    let p = store::version(db, &req.id, req.revision)?;
    let chapters = &p.doc.chapters;
    // A pause review already has the current chapter and the previous tail.
    // Restrict its evidence to the requested earlier range before any cap.
    let bookends = req.bookends_before.is_some();
    let chapters = if let Some(before) = req.bookends_before {
        check(!req.include_notes, "核对前文不能包含随文思路。")?;
        let end = chapters
            .iter()
            .position(|ch| ch.id == before)
            .ok_or_else(|| Fault::missing("章节"))?;
        &chapters[..end]
    } else {
        chapters.as_slice()
    };
    let mut result = Vec::new();
    q.visit::<PREFILTER>(db, &req.id, chapters.iter(), |chapter, body| {
        let Some(found) = body else {
            return ControlFlow::Continue(());
        };
        for (i, line) in found.source.lines().enumerate() {
            if let Some(text) = q.passage(line, req.include_notes) {
                result.push(Passage {
                    chapter: chapter.id.clone(),
                    title: chapter.title.clone(),
                    line: i as u32 + 1,
                    text,
                });
                if bookends || result.len() == PASSAGE_LIMIT {
                    return ControlFlow::Break(());
                }
            }
        }
        ControlFlow::Continue(())
    })?;
    if bookends && !result.is_empty() {
        q.visit::<PREFILTER>(db, &req.id, chapters.iter().rev(), |chapter, body| {
            let Some(found) = body else {
                return ControlFlow::Continue(());
            };
            for (i, raw) in found.source.lines().rev().enumerate() {
                if let Some(text) = q.passage(raw, false) {
                    let line = (found.source.lines().count() - i) as u32;
                    if chapter.id != result[0].chapter || line != result[0].line {
                        result.push(Passage {
                            chapter: chapter.id.clone(),
                            title: chapter.title.clone(),
                            line,
                            text,
                        });
                    }
                    return ControlFlow::Break(());
                }
            }
            ControlFlow::Continue(())
        })?;
    }
    Ok(result)
}

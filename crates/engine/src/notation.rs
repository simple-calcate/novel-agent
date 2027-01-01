//! A manuscript is plain, editable UTF-8 with author comments in place.
//! Line boundaries and public positions are defined here and in editor/notation.ts.
//! Both implementations run against the same corpus.
use crate::{Result, model::*, store};
use rusqlite::Connection;
use std::{
    borrow::Cow,
    collections::{BTreeMap, HashMap},
};

// A slash is a necessary condition, including when the two halves of a
// delimiter lie in different Rope chunks. Checking single chars allows
// byte search on ordinary prose without decoding every Chinese character.
pub(crate) fn has_slash(s: &str) -> bool {
    s.contains('/') || s.contains('／')
}

/// A marker must start a line or follow whitespace or sentence punctuation.
/// In particular neither URL schemes nor paths inside a sentence start a note.
pub fn split(line: &str) -> Option<(&str, &str)> {
    if !has_slash(line) {
        return None;
    }
    let mut boundary = true;
    for (i, ch) in line.char_indices() {
        if boundary && matches!(ch, '/' | '／') {
            let rest = &line[i + ch.len_utf8()..];
            if let Some(text) = rest.strip_prefix(['/', '／']) {
                return Some((&line[..i], text));
            }
        }
        boundary = ch.is_whitespace() || "。！？…；，、”’」』）】》.!?;".contains(ch);
    }
    None
}

pub fn words(text: &str) -> u32 {
    if !has_slash(text) {
        return crate::reducer::count(text);
    }
    text.split('\n')
        .map(|line| crate::reducer::count(split(line).map_or(line, |s| s.0)))
        .sum()
}
pub(crate) fn units(text: &str) -> u32 {
    text.encode_utf16().count() as u32
}
#[derive(Default, Debug)]
pub struct Prose<'a> {
    pub body: Cow<'a, str>,
    pub(crate) hidden: Vec<usize>,
}
impl<'a> Prose<'a> {
    pub fn new(source: &'a str) -> Self {
        if !has_slash(source) {
            return Self {
                body: Cow::Borrowed(source),
                hidden: vec![],
            };
        }
        let mut body = String::new();
        let mut hidden = vec![];
        for (i, line) in source.split('\n').enumerate() {
            let kept = if let Some((prefix, _)) = split(line) {
                let visible = prefix.trim_end();
                if visible.is_empty() {
                    hidden.push(i);
                    continue;
                }
                visible
            } else {
                line
            };
            if i > hidden.len() {
                body.push('\n')
            }
            body.push_str(kept)
        }
        Self {
            body: if body.len() == source.len() {
                Cow::Borrowed(source)
            } else {
                Cow::Owned(body)
            },
            hidden,
        }
    }
    pub fn changed(&self) -> bool {
        matches!(self.body, Cow::Owned(_))
    }
}
pub fn margins(chapter: &str, text: &str) -> Vec<Margin> {
    let mut start = 0;
    let mut notes = vec![];
    for (i, line) in text.split('\n').enumerate() {
        let end = start + units(line);
        if let Some((prefix, content)) = split(line) {
            notes.push(Margin {
                chapter: chapter.into(),
                line: (i + 1) as u32,
                from: start + units(prefix),
                to: end,
                text: content.trim().into(),
            });
        }
        start = end + 1;
    }
    notes
}
/// Read once per book, off the typing path. The live chapter is indexed in
/// the editor and replaces these saved entries as soon as the author types.
pub fn notes(db: &Connection, id: Id) -> Result<Margins> {
    let p = store::open(db, &id.id)?;
    let mut by_chapter = HashMap::new();
    let mut stmt = db.prepare_cached(
        "SELECT chapter,body FROM bodies WHERE project=?1 AND (instr(body,'/') OR instr(body,'／'))",
    )?;
    let mut rows = stmt.query([&id.id])?;
    while let Some(row) = rows.next()? {
        let chapter: String = row.get(0)?;
        let body = row.get_ref(1)?.as_str().map_err(rusqlite::Error::from)?;
        let items = margins(&chapter, body);
        if !items.is_empty() {
            by_chapter.insert(chapter, items);
        }
    }
    let mut titles = BTreeMap::new();
    let mut notes = Vec::new();
    for chapter in p.doc.chapters {
        if let Some(items) = by_chapter.remove(&chapter.id) {
            titles.insert(chapter.id, chapter.title);
            notes.extend(items);
        }
    }
    Ok(Margins {
        revision: p.revision,
        titles,
        notes,
    })
}

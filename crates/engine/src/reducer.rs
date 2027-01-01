//! The same reducer is used for live commits and historical reconstruction.
//! Only the chapters touched by text operations need to be loaded in the live path.
use crate::{Fault, Result, model::*, notation};
use ropey::{Rope, RopeSlice};
use std::collections::BTreeMap;

pub const MAX_BODY: usize = 16 * 1024 * 1024;
pub const MAX_CHAPTERS: usize = 10000;
pub type Buffers = BTreeMap<String, Rope>;

pub fn valid_id(id: &str) -> bool {
    (1..=80).contains(&id.len())
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_-.".contains(&c))
}
pub fn check(value: bool, message: &str) -> Result<()> {
    if !value {
        return Err(Fault::invalid(message));
    }
    Ok(())
}
pub fn short(text: &str, max: usize) -> bool {
    !text.trim().is_empty() && !text.contains(['\n', '\r', '\0']) && text.chars().count() <= max
}
pub fn validate_details(d: &Details) -> Result<()> {
    check(short(&d.title, 100), "作品名需在 1 到 100 字之间。")?;
    check(short(&d.genre, 30), "请选择或填写类型。")?;
    check(valid_id(&d.cover), "封面编号无效。")?;
    check(
        d.synopsis.len() <= 32000 && d.goal <= 100_000_000,
        "简介或目标字数过长。",
    )
}
pub fn count(text: &str) -> u32 {
    text.chars().filter(|c| !c.is_whitespace()).count() as u32
}
fn index(doc: &Document, id: &str) -> Result<usize> {
    doc.chapters
        .iter()
        .position(|c| c.id == id)
        .ok_or_else(|| Fault::missing("章节"))
}
pub(crate) fn char_pos(rope: &Rope, pos: u32) -> Result<usize> {
    let pos = pos as usize;
    check(pos <= rope.len_utf16_cu(), "编辑位置超出章节长度。")?;
    let ch = rope.utf16_cu_to_char(pos);
    check(rope.char_to_utf16_cu(ch) == pos, "不能从字符中间拆开编辑。")?;
    Ok(ch)
}
fn selection(rope: &Rope, sel: &Selection) -> Result<()> {
    char_pos(rope, sel.anchor)?;
    char_pos(rope, sel.head)?;
    Ok(())
}
/// A quote is a literal prefix of the selection in its source document. The
/// display limit counts UTF-16 units and never splits an astral character.
pub(crate) fn verify_quote(body: &str, anchor: &Anchor) -> Result<()> {
    let text = Rope::from_str(body);
    let a = anchor.selection.anchor;
    let b = anchor.selection.head;
    let start = char_pos(&text, a.min(b))?;
    let end = char_pos(&text, a.max(b))?;
    let mut remaining = 3500;
    let expected: String = text
        .slice(start..end)
        .chars()
        .take_while(|ch| {
            if ch.len_utf16() > remaining {
                return false;
            }
            remaining -= ch.len_utf16();
            true
        })
        .collect();
    check(
        expected == anchor.quote,
        "卡片引用与所选版本的原文不一致，请重新选择。",
    )
}
pub fn validate_body(s: &str) -> Result<()> {
    check(s.len() <= MAX_BODY, "单章大小上限为 16 MiB，请分章导入。")?;
    check(
        !s.contains(['\r', '\0']),
        "请将换行转换为 LF 并移除空字符。",
    )
}
// Notes can change the role of the entire line when the second slash
// is typed or erased. Inspect only the lines intersecting each replacement.
fn affected_lines(rope: &Rope, from: usize, to: usize) -> RopeSlice<'_> {
    let first = rope.line_to_char(rope.char_to_line(from));
    let last = rope.line_to_char(rope.char_to_line(to) + 1);
    rope.slice(first..last)
}
fn line_words(part: RopeSlice<'_>) -> u32 {
    match part.as_str() {
        Some(s) => notation::words(s),
        None => notation::words(&part.to_string()),
    }
}
fn edit(rope: &mut Rope, chapter: &mut Chapter, changes: &[Change]) -> Result<()> {
    check(
        !changes.is_empty() && changes.len() <= 100_000,
        "无效的编辑范围。",
    )?;
    let mut right = rope.len_chars();
    for change in changes.iter().rev() {
        validate_body(&change.inserted)?;
        let from = char_pos(rope, change.from)?;
        let to = from + change.removed.chars().count();
        check(to <= right, "编辑位置重叠或顺序错误。")?;
        if rope.slice(from..to) != change.removed.as_str() {
            return Err(Fault::conflict());
        }
        check(
            rope.len_bytes() - change.removed.len() + change.inserted.len() <= MAX_BODY,
            "本章已达到 16 MiB，请新建章节。",
        )?;
        // If both sides of the entire splice have no marker characters,
        // only the replacement itself can change the public word count.
        // Include both lines when deleting a newline or joining paragraphs.
        let old = affected_lines(rope, from, to);
        let plain =
            !notation::has_slash(&change.inserted) && !old.chunks().any(notation::has_slash);
        let before = if plain {
            count(&change.removed)
        } else {
            line_words(old)
        };
        rope.remove(from..to);
        rope.insert(from, &change.inserted);
        let after = if plain {
            count(&change.inserted)
        } else {
            line_words(affected_lines(
                rope,
                from,
                from + change.inserted.chars().count(),
            ))
        };
        chapter.words = chapter
            .words
            .checked_sub(before)
            .and_then(|n| n.checked_add(after))
            .unwrap_or_else(|| crate::notation::words(&rope.to_string()));
        right = from;
    }
    Ok(())
}

/// Both bulk creation and individual insertions validate the same chapter.
/// The caller checks uniqueness against its own ordered or indexed collection.
pub(crate) fn new_chapter(id: String, title: String, body: &str) -> Result<Chapter> {
    check(valid_id(&id), "章节编号无效或重复。")?;
    check(short(&title, 160), "章名需在 1 到 160 字之间。")?;
    validate_body(body)?;
    Ok(Chapter {
        id,
        title,
        words: notation::words(body),
    })
}

pub fn apply(doc: &mut Document, buffers: &mut Buffers, op: &Op) -> Result<()> {
    match op {
        Op::Describe { details } => {
            validate_details(details)?;
            doc.details.clone_from(details);
        }
        Op::Add {
            id,
            title,
            body,
            after,
        } => {
            check(doc.chapters.len() < MAX_CHAPTERS, "章节数量达到上限。")?;
            check(
                !doc.chapters.iter().any(|c| &c.id == id),
                "章节编号无效或重复。",
            )?;
            let chapter = new_chapter(id.clone(), title.clone(), body)?;
            let at = match after {
                Some(other) => index(doc, other)? + 1,
                None => doc.chapters.len(),
            };
            doc.chapters.insert(at, chapter);
            buffers.insert(id.clone(), Rope::from_str(body));
            doc.active.clone_from(id);
        }
        Op::Rename { chapter, title } => {
            let at = index(doc, chapter)?;
            check(short(title, 160), "章名需在 1 到 160 字之间。")?;
            doc.chapters[at].title.clone_from(title);
        }
        Op::Move {
            chapter,
            index: dest,
        } => {
            let at = index(doc, chapter)?;
            check((*dest as usize) < doc.chapters.len(), "章节顺序无效。")?;
            let moving = doc.chapters.remove(at);
            doc.chapters.insert(*dest as usize, moving);
        }
        Op::Remove { chapter } => {
            let at = index(doc, chapter)?;
            check(doc.chapters.len() > 1, "请至少保留一个章节。")?;
            doc.chapters.remove(at);
            buffers.remove(chapter);
            for card in doc
                .cards
                .iter_mut()
                .filter(|c| c.chapter.as_ref() == Some(chapter))
            {
                card.chapter = None;
            }
            if doc.active == *chapter {
                doc.active
                    .clone_from(&doc.chapters[at.min(doc.chapters.len() - 1)].id);
            }
        }
        Op::Visit { chapter } => {
            index(doc, chapter)?;
            doc.active.clone_from(chapter);
        }
        Op::Edit {
            chapter,
            changes,
            before,
            after,
            ..
        } => {
            let at = index(doc, chapter)?;
            let rope = buffers
                .get_mut(chapter)
                .ok_or_else(|| Fault::missing("正文"))?;
            selection(rope, before)?;
            edit(rope, &mut doc.chapters[at], changes)?;
            selection(rope, after)?;
        }
        Op::PutCard { card } => {
            check(
                valid_id(&card.id) && valid_id(&card.category),
                "卡片标识无效。",
            )?;
            check(
                short(&card.title, 120)
                    && !card.content.trim().is_empty()
                    && card.content.len() <= 128_000,
                "请填写卡片标题和内容，内容不超过 128 KB。",
            )?;
            if let Some(chapter) = &card.chapter {
                index(doc, chapter)?;
            }
            if let Some(anchor) = &card.anchor {
                check(
                    valid_id(&anchor.chapter) && anchor.quote.len() <= 16000,
                    "所选原文过长。",
                )?;
            }
            if let Some(existing) = doc.cards.iter_mut().find(|c| c.id == card.id) {
                existing.clone_from(card);
            } else {
                check(doc.cards.len() < 10000, "卡片数量达到上限。")?;
                doc.cards.push(card.as_ref().clone());
            }
        }
        Op::DeleteCard { id } => {
            let at = doc
                .cards
                .iter()
                .position(|c| c.id == *id)
                .ok_or_else(|| Fault::missing("卡片"))?;
            doc.cards.remove(at);
        }
        Op::Checkpoint { chapter, label } => {
            index(doc, chapter)?;
            check(short(label, 100), "请填写版本名称。")?;
        }
        Op::Consult {
            chapter,
            category,
            label,
            target,
            line,
            ..
        } => {
            index(doc, chapter)?;
            check(
                valid_id(category)
                    && short(label, 160)
                    && line != &Some(0)
                    && target.as_deref().is_none_or(valid_id),
                "查阅位置无效。",
            )?;
        }
        Op::Gesture {
            chapter,
            selection: sel,
            client,
            ..
        } => {
            index(doc, chapter)?;
            if let Some(client) = client {
                check(
                    valid_id(&client.view)
                        && client.fingerprint.len() == 64
                        && client.fingerprint.bytes().all(|b| b.is_ascii_hexdigit())
                        && semver::Version::parse(&client.engine).is_ok(),
                    "界面版本信息无效。",
                )?;
            }
            if let Some(sel) = sel {
                let rope = buffers.get(chapter).ok_or_else(|| Fault::missing("正文"))?;
                selection(rope, sel)?;
            }
        }
    }
    Ok(())
}

impl Snapshot {
    pub fn buffers(&self) -> Buffers {
        self.bodies
            .iter()
            .map(|(id, s)| (id.clone(), Rope::from_str(s)))
            .collect()
    }
    pub fn from_buffers(doc: Document, buffers: Buffers) -> Self {
        Self {
            doc,
            bodies: buffers
                .into_iter()
                .map(|(id, r)| (id, r.to_string()))
                .collect(),
        }
    }
}

//! Keep deliberate comments as complete, situated passages. The raw history
//! already holds the individual insertions, IME commits, deletions and undos.
//! Do not make a training example out of every unfinished prefix of one note.
use crate::{
    Result,
    archive::{Example, Source},
    model::*,
    notation::{self, units},
    projection::Surface,
    reducer::char_pos,
};
use ropey::Rope;
use serde::Serialize;
use std::collections::BTreeSet;

#[derive(Debug, PartialEq, Serialize)]
pub struct Inline {
    pub line: u32,
    #[serde(skip)]
    pub(crate) prose_through: u32,
    pub from: u32,
    pub to: u32,
    pub tags: Vec<Tag>,
}
#[derive(Debug, PartialEq, Serialize)]
pub struct Tag {
    pub kind: &'static str,
    pub name: String,
}
fn tags(s: &str) -> Vec<Tag> {
    let mut result = vec![];
    for (i, ch) in s.char_indices() {
        let kind = match ch {
            '@' | '＠' => "person",
            '#' | '＃' => "outline",
            '&' | '＆' => "world",
            '~' | '～' => "time",
            '+' | '＋' => "extra",
            _ => continue,
        };
        if s[..i].ends_with(|c: char| c.is_ascii_alphanumeric()) {
            continue;
        }
        let name: String = s[i + ch.len_utf8()..]
            .chars()
            .take_while(|c| c.is_alphanumeric() || "·_-".contains(*c))
            .take(64)
            .collect();
        if !name.is_empty() {
            result.push(Tag { kind, name })
        }
    }
    result
}

fn anchor(chapter: &str, r: &Rope, line: usize, revision: u64) -> Option<Anchor> {
    // Quote only an actual nearby line of prose. No inferred author intent.
    for n in (0..=line).rev().take(48) {
        let raw = r.line(n).to_string();
        let prefix = notation::split(&raw)
            .map_or(raw.as_str(), |s| s.0)
            .trim_end();
        if prefix.is_empty() {
            continue;
        }
        let quote = prefix
            .chars()
            .rev()
            .take(160)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect::<String>();
        let head = r.char_to_utf16_cu(r.line_to_char(n)) as u32 + units(prefix);
        let selection = Selection {
            anchor: head - units(&quote),
            head,
        };
        return Some(Anchor {
            chapter: chapter.to_owned(),
            selection,
            quote,
            revision,
            event: None,
        });
    }
    None
}
fn touches(from: u32, to: u32, start: u32, end: u32, insert: &str) -> bool {
    // Pressing Enter at the end completes the prior note. Its last actual
    // writing action remains the provenance, not the newline that follows.
    // An insertion just before the slashes belongs to the preceding prose.
    (start < to || (start == to && !insert.is_empty() && !insert.starts_with('\n'))) && end > from
}
#[derive(Default)]
pub(crate) struct Notes(Vec<Example>);
impl Notes {
    pub fn finish(&mut self) -> Vec<Example> {
        std::mem::take(&mut self.0)
    }
    pub fn observe(
        &mut self,
        source: &Source,
        chapter: &str,
        raw: &Rope,
        changes: &[Change],
        via: Input,
        surface: &Surface,
    ) -> Result<Vec<Example>> {
        let mut complete = self.finish();
        complete.retain(|v| {
            let Example::Reflection {
                inline: Some(s),
                chapter: Some(id),
                ..
            } = v
            else {
                return true;
            };
            id != chapter
                || !changes.iter().any(|c| {
                    touches(
                        s.from,
                        s.to,
                        c.from,
                        c.from + units(&c.removed),
                        &c.inserted,
                    )
                })
        });
        if !matches!(
            via,
            Input::Typing
                | Input::Composition
                | Input::Delete
                | Input::Cut
                | Input::Replace
                | Input::Comment
                | Input::Reference
        ) {
            return Ok(complete);
        }
        let mut offset = 0i64;
        let mut seen = BTreeSet::new();
        for c in changes {
            let a = (i64::from(c.from) + offset) as u32;
            let b = a + units(&c.inserted);
            offset += i64::from(b - a) - i64::from(units(&c.removed));
            let first = raw.char_to_line(char_pos(raw, a)?);
            let last = raw.char_to_line(char_pos(raw, b)?);
            for line in first..=last {
                let row = raw.line(line);
                if !row.chunks().any(notation::has_slash) {
                    continue;
                }
                let text = row.to_string();
                let row = text.strip_suffix('\n').unwrap_or(&text);
                let Some((prefix, content)) = notation::split(row) else {
                    continue;
                };
                let content = content.trim();
                if content.is_empty() {
                    continue;
                }
                let start = raw.char_to_utf16_cu(raw.line_to_char(line)) as u32;
                let from = start + units(prefix);
                let to = start + units(row);
                let trimming_tail = a == to
                    && c.inserted.is_empty()
                    && !c.removed.is_empty()
                    && !c.removed.starts_with('\n');
                if !(trimming_tail || touches(from, to, a, b, &c.inserted)) || !seen.insert(line) {
                    continue;
                }
                self.0.push(Example::Reflection {
                    source: source.clone(),
                    card: None,
                    chapter: Some(chapter.into()),
                    anchor: anchor(chapter, raw, line, source.revision),
                    title: "随文注释".into(),
                    content: content.into(),
                    inline: Some(Inline {
                        line: line as u32 + 1,
                        prose_through: surface.prose_through(chapter, line),
                        from,
                        to,
                        tags: tags(content),
                    }),
                })
            }
        }
        Ok(complete)
    }
}

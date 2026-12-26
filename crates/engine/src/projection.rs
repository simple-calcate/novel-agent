//! Project the actual sequence of revisions onto the prose a reader sees.
//! Never try to scrub each inserted string in isolation: a second slash
//! changes an entire line and a later undo can contain the private text.
//!
//! A page retains a persistent Rope and only the numbers of fully hidden
//! lines. Consecutive edits only reparse the affected paragraphs.
use crate::{
    Fault, Result,
    model::*,
    notation::{Prose, has_slash, units},
    reducer::{self, Buffers, char_pos, check},
};
use ropey::Rope;
use std::collections::BTreeMap;

#[derive(Clone)]
struct Page {
    body: Rope,
    hidden: Vec<usize>,
}
fn line_end(text: &Rope, line: usize) -> usize {
    if line + 1 < text.len_lines() {
        text.line_to_char(line + 1) - 1
    } else {
        text.len_chars()
    }
}
fn difference(start: u32, before: &str, after: &str) -> Option<Change> {
    if before == after {
        return None;
    }
    let mut front = 0;
    for (a, b) in before.chars().zip(after.chars()) {
        if a != b {
            break;
        }
        front += a.len_utf8()
    }
    let from = start + units(&before[..front]);
    let (l, r) = (&before[front..], &after[front..]);
    let mut back = 0;
    for (a, b) in l.chars().rev().zip(r.chars().rev()) {
        if a != b {
            break;
        }
        back += a.len_utf8()
    }
    Some(Change {
        from,
        removed: l[..l.len() - back].into(),
        inserted: r[..r.len() - back].into(),
    })
}
impl Page {
    fn new(text: &Rope) -> Self {
        let raw = text.to_string();
        let visible = Prose::new(&raw);
        Self {
            body: if visible.changed() {
                Rope::from_str(&visible.body)
            } else {
                text.clone()
            },
            hidden: visible.hidden,
        }
    }
    fn position(&self, source: &Rope, pos: u32) -> Result<u32> {
        if self.body.len_bytes() == source.len_bytes() {
            return Ok(pos);
        }
        let line = source.char_to_line(char_pos(source, pos)?);
        let i = self.hidden.partition_point(|&n| n < line);
        let row = line - i;
        if self.hidden.get(i) == Some(&line) {
            // A full note line belongs to the end of the preceding paragraph.
            return Ok(if row == 0 {
                0
            } else {
                self.body.char_to_utf16_cu(line_end(&self.body, row - 1)) as u32
            });
        }
        check(row < self.body.len_lines(), "正文行号超出范围。")?;
        let x = pos as usize - source.char_to_utf16_cu(source.line_to_char(line));
        let left = self.body.char_to_utf16_cu(self.body.line_to_char(row));
        Ok((left + x).min(self.body.char_to_utf16_cu(line_end(&self.body, row))) as u32)
    }
    fn selection(&self, source: &Rope, s: &Selection) -> Result<Selection> {
        Ok(Selection {
            anchor: self.position(source, s.anchor)?,
            head: self.position(source, s.head)?,
        })
    }
    fn map_changes(&self, source: &Rope, changes: &[Change]) -> Result<Vec<Change>> {
        let mut mapped = changes.to_vec();
        for change in &mut mapped {
            change.from = self.position(source, change.from)?;
        }
        Ok(mapped)
    }
    fn patch(&mut self, old: &Rope, new: &Rope, changes: &[Change]) -> Result<(Vec<Change>, u32)> {
        // A transaction uses pre-edit coordinates. Its outer complete lines
        // delimit an unchanged prefix and suffix in both revisions.
        let first = old.char_to_line(char_pos(old, changes[0].from)?);
        let last = changes.last().unwrap();
        let end = old.char_to_line(char_pos(old, last.from)? + last.removed.chars().count());
        let following = old.len_lines() - end - 1;
        let new_end = new.len_lines() - following - 1;
        let affected = new.slice(new.line_to_char(first)..line_end(new, new_end));
        let plain = !affected.chunks().any(has_slash);
        if self.body.len_bytes() == old.len_bytes() && plain {
            self.body = new.clone();
            return Ok((changes.to_vec(), first as u32 + 1));
        }
        let left = self.hidden.partition_point(|&n| n < first);
        let right = self.hidden.partition_point(|&n| n <= end);
        let ahead = first - left;
        let behind = following - (self.hidden.len() - right);
        let keep_old = end - first + 1 - (right - left);
        let start = if ahead > 0 {
            line_end(&self.body, ahead - 1)
        } else {
            0
        };
        let stop = if keep_old == 0 {
            start
        } else if ahead == 0 && behind > 0 {
            self.body.line_to_char(keep_old)
        } else {
            line_end(&self.body, ahead + keep_old - 1)
        };
        // Projection only removes characters. Equal byte lengths and
        // no hidden lines mean that every old position here is public.
        let prior = self.body.slice(start..stop);
        let was_plain = keep_old == end - first + 1
            && prior.len_bytes()
                == old.char_to_byte(line_end(old, end)) - old.char_to_byte(old.line_to_char(first))
                    + usize::from(ahead > 0 || behind > 0);
        if was_plain && plain && end == new_end {
            // Unrelated notes elsewhere in the chapter must not force a
            // full paragraph copy for each keystroke. No line indices move.
            let mapped = self.map_changes(old, changes)?;
            for c in mapped.iter().rev() {
                let from = char_pos(&self.body, c.from)?;
                self.body.remove(from..from + c.removed.chars().count());
                self.body.insert(from, &c.inserted);
            }
            return Ok((mapped, first as u32 + 1));
        }
        let new_text = affected.to_string();
        let part = Prose::new(&new_text);
        if !part.changed() && self.body.len_bytes() == old.len_bytes() {
            self.body = new.clone();
            return Ok((changes.to_vec(), first as u32 + 1));
        }
        let keep_new = new_end - first + 1 - part.hidden.len();
        let mut next = String::new();
        if keep_new > 0 {
            if ahead > 0 {
                next.push('\n')
            }
            next.push_str(&part.body);
            if ahead == 0 && behind > 0 {
                next.push('\n')
            }
        }
        // A normal edit outside all notes preserves the author's exact
        // disjoint ranges, even if the same words occur several times.
        let result = if !part.changed() && was_plain {
            self.map_changes(old, changes)?
        } else {
            difference(
                self.body.char_to_utf16_cu(start) as u32,
                &prior.to_string(),
                &next,
            )
            .into_iter()
            .collect()
        };
        if end != new_end {
            for n in &mut self.hidden[right..] {
                *n = *n - end + new_end
            }
        }
        self.hidden
            .splice(left..right, part.hidden.into_iter().map(|i| first + i));
        if !result.is_empty() {
            self.body.remove(start..stop);
            self.body.insert(start, &next)
        }
        Ok((result, first as u32 + 1))
    }
}
#[derive(Default)]
pub(crate) struct Surface(BTreeMap<String, Page>);
pub(crate) struct Rendered {
    pub op: Option<Op>,
    pub previous: Option<Rope>,
    pub current: Option<Rope>,
    pub source_line: Option<u32>,
}
impl Surface {
    /// Number of prose paragraphs through a zero-based manuscript line.
    /// Consecutive thought lines share the same boundary between paragraphs.
    pub fn prose_through(&self, chapter: &str, line: usize) -> u32 {
        let hidden = self.0[chapter].hidden.partition_point(|&n| n <= line);
        (line + 1 - hidden) as u32
    }
    pub fn new(buffers: &Buffers) -> Self {
        Self(
            buffers
                .iter()
                .map(|(id, r)| (id.clone(), Page::new(r)))
                .collect(),
        )
    }
    pub fn apply(&mut self, d: &mut Document, raw: &mut Buffers, op: &Op) -> Result<Rendered> {
        let old = if let Op::Edit { chapter, .. } = op {
            raw.get(chapter).cloned()
        } else {
            None
        };
        reducer::apply(d, raw, op)?;
        let mut previous = None;
        let mut current = None;
        let mut source_line = None;
        let op = match op {
            Op::PutCard { .. } | Op::DeleteCard { .. } | Op::Consult { .. } => None,
            Op::Add {
                id, title, after, ..
            } => {
                let page = Page::new(&raw[id]);
                let body = page.body.to_string();
                self.0.insert(id.clone(), page);
                Some(Op::Add {
                    id: id.clone(),
                    title: title.clone(),
                    after: after.clone(),
                    body,
                })
            }
            Op::Remove { chapter } => {
                self.0.remove(chapter);
                Some(op.clone())
            }
            Op::Gesture {
                chapter,
                name,
                selection: Some(sel),
                client,
            } => {
                let mapped = self.0[chapter].selection(&raw[chapter], sel)?;
                Some(Op::Gesture {
                    chapter: chapter.clone(),
                    name: *name,
                    selection: Some(mapped),
                    client: client.clone(),
                })
            }
            Op::Edit {
                chapter,
                via,
                before,
                after,
                changes,
            } => {
                let page = self
                    .0
                    .get_mut(chapter)
                    .ok_or_else(|| Fault::missing("章节"))?;
                let old = old.ok_or_else(|| Fault::missing("原稿"))?;
                let now = &raw[chapter];
                previous = Some(page.body.clone());
                let before = page.selection(&old, before)?;
                let (changes, line) = page.patch(&old, now, changes)?;
                source_line = Some(line);
                if !changes.is_empty() {
                    current = Some(page.body.clone());
                }
                let after = page.selection(now, after)?;
                (!changes.is_empty()).then(|| Op::Edit {
                    chapter: chapter.clone(),
                    before,
                    after,
                    via: *via,
                    changes,
                })
            }
            _ => Some(op.clone()),
        };
        Ok(Rendered {
            op,
            previous,
            current,
            source_line,
        })
    }
}

#[derive(Default)]
pub(crate) struct PublicLog {
    state: Option<(Document, Buffers, Surface)>,
}
impl PublicLog {
    pub fn seed(&mut self, snapshot: &Snapshot) {
        let raw = snapshot.buffers();
        let projected = Surface::new(&raw);
        self.state = Some((snapshot.doc.clone(), raw, projected))
    }
    pub fn project(&mut self, event: &mut Event) -> Result<()> {
        match &mut event.payload {
            Payload::Baseline { snapshot } => {
                self.seed(snapshot);
                snapshot.doc.cards.clear();
                for (id, page) in &self.state.as_ref().unwrap().2.0 {
                    snapshot.bodies.insert(id.clone(), page.body.to_string());
                }
            }
            Payload::Action { step } => {
                let (doc, raw, surface) = self
                    .state
                    .as_mut()
                    .ok_or_else(|| Fault::invalid("缺少原稿起点。"))?;
                if let Some(op) = surface.apply(doc, raw, &step.op)?.op {
                    step.op = op
                } else {
                    event.payload = Payload::Omitted
                }
            }
            _ => {}
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::notation::{self, words};
    #[test]
    fn shared_contract() {
        let pairs: Vec<(String, String)> =
            serde_json::from_str(include_str!("../../../tests/notation.json")).unwrap();
        for (raw, clean) in pairs {
            assert_eq!(Prose::new(&raw).body, clean, "{raw:?}");
            assert_eq!(Prose::new(&clean).body, clean);
            assert_eq!(words(&raw), reducer::count(&clean));
            let r = Rope::from_str(&raw);
            let page = Page::new(&r);
            let mut prior = 0;
            for i in 0..=r.len_chars() {
                let projected = page.position(&r, r.char_to_utf16_cu(i) as u32).unwrap();
                assert!(projected >= prior);
                char_pos(&page.body, projected).unwrap();
                prior = projected
            }
            assert_eq!(prior, units(&clean));
        }
    }
    #[test]
    fn long_prose_inside_notes_preserves_disjoint_changes_and_respects_new_boundaries() {
        let lead = "先声。\n// 不可见🚣\n／／ 不可见二\n";
        let body = "山雨🌧落下。".repeat(1300);
        let mut raw = Rope::from_str(&format!("{lead}{body}\n// 不可见三\n暮色。"));
        let mut page = Page::new(&raw);
        let mut apply = |changes: Vec<Change>| {
            let prior = raw.clone();
            let mut replay = page.body.clone();
            let splice = |text: &mut Rope, change: &Change| {
                let a = char_pos(text, change.from).unwrap();
                let b = a + change.removed.chars().count();
                assert_eq!(text.slice(a..b), change.removed.as_str());
                text.remove(a..b);
                text.insert(a, &change.inserted);
            };
            for c in changes.iter().rev() {
                splice(&mut raw, c);
            }
            let (public, source_line) = page.patch(&prior, &raw, &changes).unwrap();
            assert_eq!(source_line, 4);
            for c in public.iter().rev() {
                splice(&mut replay, c);
            }
            assert_eq!(replay, page.body);
            let full = Page::new(&raw);
            assert_eq!(full.body, page.body);
            assert_eq!(full.hidden, page.hidden);
            assert!(!replay.to_string().contains("不可见"));
            public
        };
        let change = |at: u32, from: &str, to: &str| Change {
            from: units(lead) + at,
            removed: from.into(),
            inserted: to.into(),
        };
        let middle = units("山雨🌧落下。") * 650;
        let public = apply(vec![change(2, "🌧", "骤然"), change(middle, "山雨", "雪")]);
        assert_eq!(public.len(), 2);
        assert_eq!(public[1].from, units("先声。\n") + middle);
        // The first slash is visible. Completing a mixed-width marker
        // makes the entire suffix private, even across many Rope chunks.
        let boundary = units("山雨骤然落下。");
        apply(vec![change(boundary, "", "／")]);
        apply(vec![change(boundary + 1, "", "/")]);
        assert!(apply(vec![change(middle, "", "隐藏想法")]).is_empty());
        let visible = apply(vec![change(boundary + 1, "/", "")]);
        assert!(visible.iter().any(|c| c.inserted.contains("隐藏想法")));
    }
    #[test]
    fn incremental_projection_matches_full_render_and_replays_every_step() {
        // Deterministic replacements include split/join, paired edits, undo-like
        // deletions, trailing whitespace, partial markers and astral characters.
        let mut seed = 123456u32;
        let mut random = |n: usize| {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            seed as usize % n
        };
        let choices = [
            "",
            "文",
            "\n",
            "\n\n",
            "/",
            "／",
            "。// 备注",
            " \t",
            "\n// @夕：西山\n",
            "//",
            "🐚",
            "//\n//",
            "　",
            "\u{2028}",
            "她。\n／／一\n明。",
        ];
        let mut source = Rope::from_str("// 一\n甲。 // 二\n🚣\n\n// 三\n乙");
        let mut page = Page::new(&source);
        let mut doc = Document {
            id: "book".into(),
            details: Details {
                title: "书".into(),
                genre: "故事".into(),
                cover: "ink".into(),
                goal: 0,
                synopsis: String::new(),
            },
            origin: Origin::Original,
            chapters: vec![Chapter {
                id: "a".into(),
                title: "章".into(),
                words: notation::words(&source.to_string()),
            }],
            active: "a".into(),
            cards: vec![],
        };
        let mut buffers = Buffers::from([("a".into(), source.clone())]);
        for round in 0..3500 {
            let len = source.len_chars();
            let mut positions: Vec<usize> = (0..4).map(|_| random(len + 1)).collect();
            positions.sort();
            let mut changes = vec![];
            for pair in positions.chunks(2).take(if round % 7 == 0 { 2 } else { 1 }) {
                let a = pair[0];
                let b = if len < 60 && round % 4 != 0 {
                    a
                } else {
                    pair[1]
                };
                changes.push(Change {
                    from: source.char_to_utf16_cu(a) as u32,
                    removed: source.slice(a..b).to_string(),
                    inserted: choices[random(choices.len())].into(),
                })
            }
            let sel = Selection { anchor: 0, head: 0 };
            reducer::apply(
                &mut doc,
                &mut buffers,
                &Op::Edit {
                    chapter: "a".into(),
                    via: Input::Typing,
                    changes: changes.clone(),
                    before: sel.clone(),
                    after: sel,
                },
            )
            .unwrap();
            let new = buffers["a"].clone();
            let mut replay = page.body.clone();
            let (public, _) = page.patch(&source, &new, &changes).unwrap();
            for c in public.iter().rev() {
                let a = char_pos(&replay, c.from).unwrap();
                let b = a + c.removed.chars().count();
                assert_eq!(replay.slice(a..b), c.removed.as_str());
                replay.remove(a..b);
                replay.insert(a, &c.inserted);
            }
            let rendered = Page::new(&new);
            assert_eq!(rendered.hidden, page.hidden);
            assert_eq!(
                replay,
                rendered.body,
                "at {round}, raw before {:?}, after {:?}, changes {changes:?}, public {public:?}",
                source.to_string(),
                new.to_string()
            );
            assert_eq!(page.body, rendered.body);
            assert_eq!(
                doc.chapters[0].words,
                reducer::count(&rendered.body.to_string())
            );
            let mut last = 0;
            for i in 0..=new.len_chars() {
                let pos = page.position(&new, new.char_to_utf16_cu(i) as u32).unwrap();
                assert!(pos >= last);
                char_pos(&page.body, pos).unwrap();
                last = pos;
            }
            assert_eq!(last as usize, page.body.len_utf16_cu());
            source = new
        }
    }
}

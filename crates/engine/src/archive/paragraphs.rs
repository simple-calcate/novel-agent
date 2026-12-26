//! Fold adjacent author edits over the *visible* manuscript. Untouched islands
//! stay out of the target even when the writer moves back and forth in a line.
use super::{ContextChange, Example, Rendered, SampleOptions, Source, authored, significant};
use crate::{Fault, Result, model::*, notation::units, reducer::char_pos};
use ropey::Rope;
use schemars::JsonSchema;
use serde::Serialize;
use std::ops::Range;

const GAP: u64 = 300_000;
const MAX_LINKS: usize = 8;
const MAX_PATCHES: usize = 128;

#[derive(Clone, Debug, PartialEq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct Consultation {
    pub seq: u64,
    pub at: u64,
    pub action: Use,
    pub category: String,
    pub label: String,
    pub chapter: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
}

#[derive(Debug, PartialEq, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ParagraphSpan {
    pub first_seq: u64,
    pub first_revision: u64,
    pub first_index: u32,
    pub started_at: u64,
    pub steps: u64,
    /// One-based line of prose before the first edit, excluding thought rows.
    pub line: u32,
    /// Original line numbers can reveal hidden rows. Opt in with reflections.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_line: Option<u32>,
    pub inputs: Vec<Input>,
    #[schemars(default)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub consultations: Vec<Consultation>,
    #[schemars(default)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub thoughts: Vec<u64>,
}

#[derive(Debug)]
struct Patch {
    // Both half-open intervals count UTF-16 code units, like the event stream.
    old: Range<u32>,
    new: Range<u32>,
}

#[derive(Default)]
struct Patches(Vec<Patch>);
impl Patches {
    fn original(&self, index: usize, pos: u32) -> u32 {
        match self.0[..index].last() {
            None => pos,
            Some(prev) => pos - prev.new.end + prev.old.end,
        }
    }
    fn adjust(&mut self, change: &Change) {
        let start = change.from;
        let end = start + units(&change.removed);
        let next = start + units(&change.inserted);
        let a = self.0.partition_point(|p| p.new.end < start);
        let b = self.0.partition_point(|p| p.new.start <= end);
        let left = self.0[a..b]
            .first()
            .map_or(start, |p| start.min(p.new.start));
        let right = self.0[a..b].last().map_or(end, |p| end.max(p.new.end));
        let old = self.original(a, left)..self.original(b, right);
        for p in &mut self.0[b..] {
            p.new = (p.new.start - end + next)..(p.new.end - end + next);
        }
        self.0.splice(
            a..b,
            [Patch {
                old,
                new: left..right - end + next,
            }],
        );
    }
    fn collect(self, initial: &Rope, current: &Rope) -> Vec<ContextChange> {
        self.0
            .into_iter()
            .filter_map(|p| {
                let a = initial.utf16_cu_to_char(p.old.start as usize);
                let b = initial.utf16_cu_to_char(p.old.end as usize);
                let c = current.utf16_cu_to_char(p.new.start as usize);
                let d = current.utf16_cu_to_char(p.new.end as usize);
                let removed = initial.slice(a..b).to_string();
                let inserted = current.slice(c..d).to_string();
                (removed != inserted).then(|| ContextChange {
                    from: p.old.start,
                    prefix: initial.slice(a.saturating_sub(160)..a).to_string(),
                    removed,
                    inserted,
                    suffix: initial
                        .slice(b..(b + 160).min(initial.len_chars()))
                        .to_string(),
                })
            })
            .collect()
    }
}

struct Run {
    source: Source,
    span: ParagraphSpan,
    chapter: String,
    before: Selection,
    after: Selection,
    via: Input,
    initial: Rope,
    current: Rope,
    patches: Patches,
}

impl Run {
    fn emit(self, out: &mut Vec<Example>) {
        let changes = self.patches.collect(&self.initial, &self.current);
        if changes.iter().any(|c| significant(&c.removed, &c.inserted)) {
            out.push(Example::Edit {
                source: self.source,
                chapter: self.chapter,
                before: self.before,
                after: self.after,
                via: self.via,
                span: Some(Box::new(self.span)),
                changes,
            });
        }
    }
}

fn recent(at: u64, earlier: u64) -> bool {
    at.checked_sub(earlier).is_some_and(|gap| gap < GAP)
}

#[derive(Default)]
pub(super) struct Paragraphs {
    current: Option<Run>,
    research: Vec<Consultation>,
    thoughts: Vec<Thought>,
}
struct Thought {
    seq: u64,
    at: u64,
    chapter: String,
    prose_through: u32,
}

impl Paragraphs {
    fn flush(&mut self, out: &mut Vec<Example>) {
        if let Some(run) = self.current.take() {
            run.emit(out)
        }
    }
    fn clear_links(&mut self) {
        self.research.clear();
        self.thoughts.clear();
    }
    pub(super) fn finish(&mut self) -> Vec<Example> {
        let mut out = vec![];
        self.flush(&mut out);
        self.clear_links();
        out
    }
    fn begin(
        &mut self,
        source: &Source,
        chapter: &str,
        line: u32,
        source_line: Option<u32>,
    ) -> ParagraphSpan {
        let consultations = self
            .research
            .drain(..)
            .filter(|item| recent(source.at, item.at))
            .collect();
        // Only attach a note to its own prose or the next paragraph.
        // Moving to a distant passage in the same chapter is not evidence
        // that a recent note was written for that passage.
        let mut thoughts: Vec<_> = self
            .thoughts
            .drain(..)
            .filter(|t| {
                t.chapter == chapter
                    && recent(source.at, t.at)
                    && (line == t.prose_through || line == t.prose_through + 1)
            })
            .map(|t| t.seq)
            .collect();
        thoughts.dedup();
        ParagraphSpan {
            first_seq: source.seq,
            first_revision: source.revision,
            first_index: source.index,
            started_at: source.at,
            steps: 0,
            line,
            source_line,
            inputs: Vec::new(),
            consultations,
            thoughts,
        }
    }
    fn consult(&mut self, source: &Source, op: &Op, opts: SampleOptions) {
        let Op::Consult {
            action,
            category,
            chapter,
            label,
            line,
            target,
        } = op
        else {
            return;
        };
        if !opts.include_research || !matches!(action, Use::Read | Use::Cite | Use::Return) {
            return;
        }
        // Anonymous notes use their content as a label. Never unlock it
        // via permission to include the names of reference material.
        if matches!(category.as_str(), "note" | "reason") && !opts.include_reflections {
            return;
        }
        let item = Consultation {
            seq: source.seq,
            at: source.at,
            action: *action,
            category: category.clone(),
            chapter: chapter.clone(),
            label: label.clone(),
            line: *line,
            target: target.clone(),
        };
        if let Some(last) = self.research.last_mut()
            && last.action == item.action
            && last.category == item.category
            && last.chapter == item.chapter
            && last.line == item.line
            && last.target == item.target
            && last.label == item.label
            && source
                .at
                .checked_sub(last.at)
                .is_some_and(|gap| gap < 15_000)
        {
            *last = item;
            return;
        }
        if self.research.len() == MAX_LINKS {
            self.research.remove(0);
        }
        self.research.push(item);
    }
    pub(super) fn observe(
        &mut self,
        source: Source,
        op: &Op,
        rendered: Rendered,
        notes: Vec<Example>,
        opts: SampleOptions,
    ) -> Result<Vec<Example>> {
        let mut out = Vec::new();
        if !notes.is_empty() {
            self.flush(&mut out);
            for note in &notes {
                if let Example::Reflection {
                    source,
                    inline: Some(inline),
                    chapter: Some(id),
                    ..
                } = note
                {
                    if self.thoughts.len() == MAX_LINKS {
                        self.thoughts.remove(0);
                    }
                    self.thoughts.push(Thought {
                        seq: source.seq,
                        at: source.at,
                        chapter: id.clone(),
                        prose_through: inline.prose_through,
                    });
                }
            }
            out.extend(notes);
        }
        match op {
            Op::Gesture {
                name: Gesture::Leave | Gesture::Pause | Gesture::Resume | Gesture::Open,
                ..
            } => {
                self.flush(&mut out);
                self.clear_links();
            }
            Op::Gesture { .. } => {}
            Op::Consult { .. } => {
                self.flush(&mut out);
                self.consult(&source, op, opts);
            }
            Op::Edit { via, .. } if !authored(*via) => {
                self.flush(&mut out);
                if !matches!(via, Input::Comment | Input::Indent) {
                    self.clear_links();
                }
            }
            Op::Edit { .. } => self.edit(source, rendered, opts, &mut out)?,
            _ => self.flush(&mut out),
        }
        Ok(out)
    }

    fn edit(
        &mut self,
        source: Source,
        rendered: Rendered,
        opts: SampleOptions,
        out: &mut Vec<Example>,
    ) -> Result<()> {
        let Some(Op::Edit {
            chapter,
            via,
            before,
            after,
            changes,
        }) = rendered.op
        else {
            self.flush(out);
            return Ok(());
        };
        let initial = rendered.previous.ok_or_else(|| Fault::missing("原稿"))?;
        let current = rendered.current.ok_or_else(|| Fault::missing("改稿"))?;
        let line = initial.char_to_line(char_pos(&initial, changes[0].from)?) as u32 + 1;
        let source_line = rendered.source_line.filter(|_| opts.include_reflections);
        // A replace-all or a change spanning a line break is already
        // atomic. Preserve its original ranges without expanding a group.
        if changes.len() != 1
            || changes[0].removed.contains('\n')
            || changes[0].inserted.contains('\n')
        {
            self.flush(out);
            if changes.iter().any(|c| significant(&c.removed, &c.inserted)) {
                let mut span = self.begin(&source, &chapter, line, source_line);
                span.steps = 1;
                span.inputs.push(via);
                let changes = changes
                    .iter()
                    .map(|c| super::context(&initial, c))
                    .collect::<Result<_>>()?;
                out.push(Example::Edit {
                    source,
                    chapter,
                    via,
                    before,
                    after,
                    span: Some(Box::new(span)),
                    changes,
                });
            }
            return Ok(());
        }
        if self.current.as_ref().is_some_and(|run| {
            run.chapter != chapter
                || run.span.line != line
                || !recent(source.at, run.source.at)
                || run.patches.0.len() >= MAX_PATCHES
        }) {
            self.flush(out);
        }
        if let Some(run) = self.current.as_mut() {
            run.source = source;
            run.current = current;
            run.after = after;
            run.via = via;
            run.span.steps += 1;
            if !run.span.inputs.contains(&via) {
                run.span.inputs.push(via);
            }
            run.patches.adjust(&changes[0]);
        } else {
            let mut span = self.begin(&source, &chapter, line, source_line);
            span.steps = 1;
            span.inputs.push(via);
            let mut patches = Patches::default();
            patches.adjust(&changes[0]);
            self.current = Some(Run {
                source,
                span,
                chapter,
                before,
                after,
                via,
                initial,
                current,
                patches,
            });
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn grouped_changes_preserve_disjoint_text_and_original_coordinates() {
        let old = Rope::from_str("黎明🚣渡口不等人");
        let now = Rope::from_str("黄昏🚣渡口只等她");
        let mut patches = Patches::default();
        for (from, removed, inserted) in [(8, "人", "她"), (0, "黎明", "黄昏"), (6, "不", "只")]
        {
            patches.adjust(&Change {
                from,
                removed: removed.into(),
                inserted: inserted.into(),
            });
        }
        let diff = patches.collect(&old, &now);
        let parts = diff
            .iter()
            .map(|c| (c.from, c.removed.as_str(), c.inserted.as_str()))
            .collect::<Vec<_>>();
        assert_eq!(
            parts,
            [(0, "黎明", "黄昏"), (6, "不", "只"), (8, "人", "她")]
        );
        assert_eq!(diff[2].prefix, "黎明🚣渡口不等");
    }

    #[test]
    fn replay_random_grouped_changes_against_each_starting_paragraph() {
        let mut seed = 889_010_u64;
        let mut pick = |n: usize| {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
            (seed >> 32) as usize % n
        };
        let pieces = [
            "",
            "她",
            "🚣",
            "船票",
            "灯🕯️",
            "另一个她",
            "。",
            "桥边 ",
            "e\u{301}",
        ];
        for _ in 0..100 {
            let old = Rope::from_str("清晨，海岸上还留着半艘船。🌙风起🚣夜色来临。");
            let mut current = old.clone();
            let mut patches = Patches::default();
            for _ in 0..52 {
                let a = pick(current.len_chars() + 1);
                let b = (a + pick(6)).min(current.len_chars());
                let text = pieces[pick(pieces.len())];
                let edit = Change {
                    from: current.char_to_utf16_cu(a) as u32,
                    removed: current.slice(a..b).to_string(),
                    inserted: text.into(),
                };
                patches.adjust(&edit);
                current.remove(a..b);
                current.insert(a, text);
            }
            let mut replay = old.clone();
            let mut last = old.len_utf16_cu() + 1;
            for c in patches.collect(&old, &current).into_iter().rev() {
                let a = char_pos(&old, c.from).unwrap();
                let b = a + c.removed.chars().count();
                assert!(old.char_to_utf16_cu(b) < last);
                last = c.from as usize;
                assert_eq!(old.slice(a..b), c.removed.as_str());
                assert_eq!(old.slice(..a), c.prefix.as_str());
                assert_eq!(old.slice(b..), c.suffix.as_str());
                replay.remove(a..b);
                replay.insert(a, &c.inserted);
            }
            assert_eq!(replay, current);
        }
    }
}

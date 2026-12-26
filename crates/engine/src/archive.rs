//! Offline, streaming consumer of exported event streams. It needs no access to the live DB.
//! Training pairs are candidates for review, and never guesses about an author's intent.
use crate::{
    Fault, Result,
    model::*,
    reducer::{self, Buffers, check, valid_id},
};
use crate::{
    projection::{Rendered, Surface},
    reflections::{Inline, Notes},
};
use serde::Serialize;
use std::{collections::BTreeSet, io::BufRead};
mod paragraphs;
pub use paragraphs::{Consultation, ParagraphSpan};

#[derive(Clone, Copy, Default, serde::Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct SampleOptions {
    pub include_imports: bool,
    pub include_reflections: bool,
    #[serde(default)]
    pub by_paragraph: bool,
    #[serde(default)]
    pub include_research: bool,
}

/// A reproducible join key back to the original stream, without filenames or
/// account information. Dataset splits can group on project rather than event.
#[derive(Clone, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub schema: u32,
    pub project: String,
    pub origin: Origin,
    pub epoch: u32,
    pub seq: u64,
    pub revision: u64,
    pub index: u32,
    pub session: String,
    pub at: u64,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Example {
    Edit {
        #[serde(flatten)]
        source: Source,
        chapter: String,
        via: Input,
        before: Selection,
        after: Selection,
        #[serde(skip_serializing_if = "Option::is_none")]
        span: Option<Box<ParagraphSpan>>,
        // Changes in a single transaction address the same original document.
        changes: Vec<ContextChange>,
    },
    Reflection {
        #[serde(flatten)]
        source: Source,
        #[serde(skip_serializing_if = "Option::is_none")]
        card: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        inline: Option<Inline>,
        chapter: Option<String>,
        anchor: Option<Anchor>,
        title: String,
        content: String,
    },
}

#[derive(Serialize, Debug, PartialEq)]
pub struct ContextChange {
    pub from: u32,
    pub prefix: String,
    pub removed: String,
    pub inserted: String,
    pub suffix: String,
}
#[derive(Serialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Statistics {
    pub events: u64,
    pub epochs: u32,
    pub edits: u64,
    pub omitted: u64,
    pub reflections: u64,
    pub last_seq: u64,
    pub paused: bool,
    pub words: u64,
    pub chapters: usize,
    pub samples: u64,
}
pub struct Checked {
    pub snapshot: Snapshot,
    pub stats: Statistics,
}

pub(crate) fn validate_baseline(s: &Snapshot, project: &str) -> Result<()> {
    let d = &s.doc;
    check(
        valid_id(&d.id) && d.id == project,
        "起始副本与轨迹的作品标识不匹配。",
    )?;
    reducer::validate_details(&d.details)?;
    check(
        !d.chapters.is_empty() && d.chapters.len() <= reducer::MAX_CHAPTERS,
        "起始副本的章节数量无效。",
    )?;
    let mut ids = BTreeSet::new();
    for c in &d.chapters {
        check(
            valid_id(&c.id) && ids.insert(&c.id) && reducer::short(&c.title, 160),
            "起始副本的章名或标识无效。",
        )?;
        let body = s
            .bodies
            .get(&c.id)
            .ok_or_else(|| Fault::invalid("起始副本缺少章节正文。"))?;
        reducer::validate_body(body)?;
        check(
            crate::notation::words(body) == c.words,
            "起始副本的字数不匹配。",
        )?;
    }
    check(
        ids.contains(&d.active) && s.bodies.len() == ids.len(),
        "起始副本的正文目录不匹配。",
    )?;
    check(d.cards.len() <= 10000, "卡片数量超出上限。")?;
    let mut cards = BTreeSet::new();
    for c in &d.cards {
        check(
            cards.insert(&c.id)
                && valid_id(&c.id)
                && valid_id(&c.category)
                && reducer::short(&c.title, 120)
                && !c.content.trim().is_empty()
                && c.content.len() <= 128_000
                && c.anchor
                    .as_ref()
                    .is_none_or(|a| valid_id(&a.chapter) && a.quote.len() <= 16_000)
                && c.chapter.as_ref().is_none_or(|ch| ids.contains(ch)),
            "起始副本的卡片关联无效。",
        )?;
    }
    Ok(())
}

fn context(text: &ropey::Rope, change: &Change) -> Result<ContextChange> {
    let start = reducer::char_pos(text, change.from)?;
    let end = start + change.removed.chars().count();
    check(end <= text.len_chars(), "替换范围超出正文。")?;
    Ok(ContextChange {
        from: change.from,
        prefix: text.slice(start.saturating_sub(160)..start).to_string(),
        removed: change.removed.clone(),
        inserted: change.inserted.clone(),
        suffix: text
            .slice(end..(end + 160).min(text.len_chars()))
            .to_string(),
    })
}
fn authored(via: Input) -> bool {
    matches!(
        via,
        Input::Typing
            | Input::Composition
            | Input::Cut
            | Input::Delete
            | Input::Replace
            | Input::Reference
    )
}
fn significant(removed: &str, inserted: &str) -> bool {
    removed != inserted
        && [removed, inserted].iter().any(|s| {
            s.chars()
                .any(|ch| !ch.is_whitespace() && !"/／@＠#＃&＆+＋~～".contains(ch))
        })
}

#[derive(Default)]
struct Sampler {
    notes: Notes,
    paragraphs: paragraphs::Paragraphs,
    surface: Surface,
}
impl Sampler {
    fn finish(&mut self) -> Vec<Example> {
        let mut examples = self.paragraphs.finish();
        examples.extend(self.notes.finish());
        examples
    }
}
fn candidate(
    origin: Origin,
    event: &Event,
    step: &Step,
    rendered: Rendered,
    raw: &Buffers,
    pending: &mut Sampler,
    opts: SampleOptions,
) -> Result<Vec<Example>> {
    if origin == Origin::Sample || (origin == Origin::Imported && !opts.include_imports) {
        return Ok(vec![]);
    }
    let source = Source {
        schema: 1,
        project: event.project.clone(),
        origin,
        epoch: event.epoch,
        seq: event.seq,
        revision: event.revision,
        index: event.index,
        session: event.session.clone(),
        at: step.at,
    };
    let mut result = vec![];
    if opts.include_reflections {
        match &step.op {
            Op::Edit {
                chapter,
                changes,
                via,
                ..
            } => {
                result = pending.notes.observe(
                    &source,
                    chapter,
                    &raw[chapter],
                    changes,
                    *via,
                    &pending.surface,
                )?
            }
            Op::Gesture { name, .. } if !matches!(name, Gesture::Leave | Gesture::Pause) => {}
            _ => result = pending.notes.finish(),
        }
        // Accepted for historical v1 files only. New UIs never use a separate
        // thought form and no private text enters an edit's context window.
        if let Op::PutCard { card } = &step.op
            && card.category == "reason"
        {
            result.push(Example::Reflection {
                source: source.clone(),
                card: Some(card.id.clone()),
                inline: None,
                chapter: card.chapter.clone(),
                anchor: card.anchor.clone(),
                title: card.title.clone(),
                content: card.content.clone(),
            });
        }
    }
    if opts.by_paragraph || opts.include_research {
        return pending
            .paragraphs
            .observe(source, &step.op, rendered, result, opts);
    }
    if let Some(Op::Edit {
        chapter,
        changes,
        via,
        before,
        after,
    }) = rendered.op
        && authored(via)
        && changes.iter().any(|c| significant(&c.removed, &c.inserted))
    {
        let buffer = rendered.previous.ok_or_else(|| Fault::missing("章节"))?;
        let changes = changes
            .iter()
            .map(|c| context(&buffer, c))
            .collect::<Result<_>>()?;
        result.push(Example::Edit {
            source,
            chapter,
            before,
            after,
            via,
            span: None,
            changes,
        });
    }
    Ok(result)
}

#[derive(Default)]
pub(crate) struct Stream {
    state: Option<(Document, Buffers)>,
    sampler: Sampler,
    revision: u64,
    epoch: u32,
    index: u32,
    session: String,
    request_id: String,
    stats: Statistics,
}
impl Stream {
    pub(crate) fn accept(
        &mut self,
        e: Event,
        options: Option<SampleOptions>,
    ) -> Result<Vec<Example>> {
        check(e.schema == 1, "不支持的轨迹协议。")?;
        check(
            valid_id(&e.project) && valid_id(&e.session) && valid_id(&e.request_id),
            "无效的作品、会话或请求标识。",
        )?;
        check(
            e.seq > self.stats.last_seq && e.epoch > 0 && e.revision > 0,
            "轨迹顺序不合法。",
        )?;
        if let Some((doc, _)) = &self.state {
            check(doc.id == e.project, "请一次处理同一部作品的轨迹。")?;
            if self.stats.paused {
                check(
                    matches!(e.payload, Payload::Baseline { .. })
                        && self.epoch.checked_add(1) == Some(e.epoch)
                        && e.revision > self.revision,
                    "暂停记录后需从新起点继续。",
                )?;
            } else {
                check(
                    !matches!(e.payload, Payload::Baseline { .. }) && e.epoch == self.epoch,
                    "记录段发生了意外变化。",
                )?;
                check(
                    e.revision == self.revision || self.revision.checked_add(1) == Some(e.revision),
                    "轨迹中缺少版本，或版本顺序不正确。",
                )?;
            }
        }
        if self.revision == e.revision {
            check(
                e.session == self.session
                    && e.request_id == self.request_id
                    && self.index.checked_add(1) == Some(e.index),
                "提交批次的操作顺序不正确。",
            )?;
        } else {
            check(e.index == 0, "批次缺少首条记录。")?;
        }
        let mut examples = vec![];
        match &e.payload {
            Payload::Baseline { snapshot } => {
                validate_baseline(snapshot, &e.project)?;
                if let Some((doc, _)) = &self.state {
                    check(
                        doc.origin == snapshot.doc.origin,
                        "同一作品的素材来源发生变化。",
                    )?;
                }
                let buffers = snapshot.buffers();
                if options.is_some() {
                    self.sampler.surface = Surface::new(&buffers)
                }
                self.state = Some((snapshot.doc.clone(), buffers));
                self.stats.epochs += 1;
                self.stats.paused = false;
            }
            p => {
                let (d, buffers) = self
                    .state
                    .as_mut()
                    .ok_or_else(|| Fault::invalid("缺少起始副本。"))?;
                match p {
                    Payload::Action { step } => {
                        if let Some(opts) = options {
                            if self.session != e.session {
                                examples.extend(self.sampler.finish());
                            }
                            let rendered = self.sampler.surface.apply(d, buffers, &step.op)?;
                            examples.extend(candidate(
                                d.origin,
                                &e,
                                step,
                                rendered,
                                buffers,
                                &mut self.sampler,
                                opts,
                            )?);
                        } else {
                            reducer::apply(d, buffers, &step.op)?;
                        }
                        match &step.op {
                            Op::Edit { .. } => self.stats.edits += 1,
                            Op::PutCard { card } if card.category == "reason" => {
                                self.stats.reflections += 1
                            }
                            _ => {}
                        }
                    }
                    Payload::Paused => {
                        self.stats.paused = true;
                        examples = self.sampler.finish()
                    }
                    Payload::Omitted => {
                        self.stats.omitted += 1;
                        examples = self.sampler.finish();
                    }
                    Payload::Recycled { .. } => examples = self.sampler.finish(),
                    Payload::Baseline { .. } => unreachable!(),
                }
            }
        }
        self.stats.events += 1;
        self.tally(&examples);
        self.stats.last_seq = e.seq;
        self.index = e.index;
        self.epoch = e.epoch;
        self.revision = e.revision;
        self.session = e.session;
        self.request_id = e.request_id;
        Ok(examples)
    }
    fn tally(&mut self, examples: &[Example]) {
        self.stats.samples += examples.len() as u64;
        self.stats.reflections += examples
            .iter()
            .filter(|e| {
                matches!(
                    e,
                    Example::Reflection {
                        inline: Some(_),
                        ..
                    }
                )
            })
            .count() as u64;
    }
    pub(crate) fn finish(&mut self) -> Vec<Example> {
        let examples = self.sampler.finish();
        self.tally(&examples);
        examples
    }
}

/// Each input line is checked before a corresponding sample is delivered. Callers that
/// publish a file should use a temporary file and commit it only on overall success.
pub fn read(
    reader: impl BufRead,
    options: Option<SampleOptions>,
    mut emit: impl FnMut(&Example) -> Result<()>,
) -> Result<Checked> {
    let mut stream = Stream::default();
    for (i, line) in reader.lines().enumerate() {
        let line = line?;
        let event: Event = serde_json::from_str(&line).map_err(|err| {
            Fault::invalid(format!(
                "第 {} 行的 JSONL 不符合格式，列 {}。",
                i + 1,
                err.column()
            ))
        })?;
        for example in stream
            .accept(event, options)
            .map_err(|err| Fault::invalid(format!("第 {} 行无法回放。{}", i + 1, err.message)))?
        {
            emit(&example)?;
        }
    }
    for example in stream.finish() {
        emit(&example)?;
    }
    let (doc, buffers) = stream.state.ok_or_else(|| Fault::invalid("轨迹为空。"))?;
    stream.stats.chapters = doc.chapters.len();
    stream.stats.words = doc.chapters.iter().map(|c| u64::from(c.words)).sum();
    Ok(Checked {
        snapshot: Snapshot::from_buffers(doc, buffers),
        stats: stream.stats,
    })
}

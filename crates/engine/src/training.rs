//! Local preview and file export share the same event validator, Unicode
//! context window and eligibility rules as the standalone yz-data command.
use crate::{
    Result,
    archive::{Example, ParagraphSpan, SampleOptions, Stream},
    journal,
    model::{Origin, Project},
    reducer::check,
    store,
};
use rusqlite::Connection;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct TrainingRequest {
    id: String,
    revision: u64,
    options: SampleOptions,
}

#[derive(Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Excerpt {
    Edit {
        seq: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        span: Option<Box<ParagraphSpan>>,
        parts: usize,
        prefix: String,
        removed: String,
        inserted: String,
        suffix: String,
    },
    Reflection {
        seq: u64,
        quote: String,
        content: String,
        retrospective: bool,
    },
}
#[derive(Default, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct TrainingPreview {
    events: u64,
    edits: u64,
    reflections: u64,
    edit_steps: u64,
    consultations: u64,
    excerpts: Vec<Excerpt>,
}

pub fn extract(
    db: &Connection,
    project: &Project,
    options: SampleOptions,
    mut emit: impl FnMut(Example) -> Result<()>,
) -> Result<u64> {
    check(
        project.doc.origin != Origin::Sample,
        "示例作品不生成训练候选。",
    )?;
    check(
        project.doc.origin != Origin::Imported || options.include_imports,
        "请先确认是否纳入导入稿。",
    )?;
    let mut stream = Stream::default();
    let count = journal::walk(db, &project.doc.id, true, |event| {
        for example in stream.accept(event, Some(options))? {
            emit(example)?;
        }
        Ok(())
    })?;
    for example in stream.finish() {
        emit(example)?;
    }
    Ok(count)
}

fn clip(s: &str, limit: usize) -> String {
    let mut chars = s.chars();
    let mut preview: String = chars.by_ref().take(limit).collect();
    if chars.next().is_some() {
        preview.push('…')
    }
    preview
}
pub fn preview(db: &Connection, req: TrainingRequest) -> Result<TrainingPreview> {
    let project = store::version(db, &req.id, req.revision)?;
    let mut report = TrainingPreview::default();
    let mut showed_research = false;
    let mut showed_thought = false;
    report.events = extract(db, &project, req.options, |example| {
        match example {
            Example::Edit {
                source,
                changes,
                span,
                ..
            } => {
                report.edits += 1;
                let has_research = span.as_deref().is_some_and(|s| !s.consultations.is_empty());
                let has_thought = span.as_deref().is_some_and(|s| !s.thoughts.is_empty());
                report.edit_steps += span.as_deref().map_or(1, |s| s.steps);
                report.consultations += span.as_deref().map_or(0, |s| s.consultations.len() as u64);
                // Show a representative of each kind of link that will be exported.
                if report.edits <= 2
                    || has_research && !showed_research
                    || has_thought && !showed_thought
                {
                    showed_research |= has_research;
                    showed_thought |= has_thought;
                    let c = &changes[0];
                    let prefix = c
                        .prefix
                        .chars()
                        .rev()
                        .take(32)
                        .collect::<Vec<_>>()
                        .into_iter()
                        .rev()
                        .collect();
                    report.excerpts.push(Excerpt::Edit {
                        seq: source.seq,
                        span,
                        parts: changes.len(),
                        prefix,
                        inserted: clip(&c.inserted, 80),
                        removed: clip(&c.removed, 80),
                        suffix: clip(&c.suffix, 32),
                    });
                }
            }
            Example::Reflection {
                source,
                anchor,
                content,
                ..
            } => {
                report.reflections += 1;
                if report.reflections == 1 {
                    report.excerpts.push(Excerpt::Reflection {
                        seq: source.seq,
                        quote: anchor
                            .as_ref()
                            .map(|a| clip(&a.quote, 45))
                            .unwrap_or_default(),
                        content: clip(&content, 100),
                        retrospective: anchor.is_some_and(|a| a.event.is_some()),
                    });
                }
            }
        }
        Ok(())
    })?;
    Ok(report)
}

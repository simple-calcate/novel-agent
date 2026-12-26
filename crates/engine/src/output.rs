//! Wire-independent file exports. One deferred read transaction keeps
//! all chapters and events consistent even when another process is saving elsewhere.
use crate::{Engine, Fault, Result, journal, model::*, store};
use serde::{Deserialize, Serialize};
use std::{
    io::{BufWriter, Write},
    path::Path,
};

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Txt,
    Md,
    Json,
    Jsonl,
    Samples,
    Activities,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExportFile {
    pub id: String,
    pub revision: u64,
    pub format: Format,
    pub include_cards: bool,
    pub options: Option<crate::archive::SampleOptions>,
}
impl ExportFile {
    pub fn extension(&self) -> &'static str {
        match self.format {
            Format::Txt => "txt",
            Format::Md => "md",
            Format::Json => "json",
            Format::Jsonl | Format::Samples | Format::Activities => "jsonl",
        }
    }
}

impl Engine {
    pub fn write_export(&mut self, req: ExportFile, mut writer: impl Write) -> Result<()> {
        let tx = self.runtime.db.transaction()?;
        let p = store::version(&tx, &req.id, req.revision)?;
        match req.format {
            Format::Txt | Format::Md => {
                let md = matches!(req.format, Format::Md);
                write!(
                    writer,
                    "{}{}",
                    if md { "# " } else { "" },
                    p.doc.details.title
                )?;
                for chapter in p.doc.chapters {
                    let text = store::get_body(&tx, &req.id, &chapter.id)?;
                    write!(
                        writer,
                        "\n\n{}{}\n\n{}",
                        if md { "## " } else { "" },
                        chapter.title,
                        crate::notation::Prose::new(&text).body
                    )?;
                }
            }
            Format::Json => {
                let snapshot = store::snapshot(&tx, &p.doc)?;
                serde_json::to_writer(
                    &mut writer,
                    &Backup {
                        schema: 1,
                        snapshot,
                    },
                )?;
            }
            Format::Jsonl => {
                let count = journal::walk(&tx, &req.id, req.include_cards, |event| {
                    serde_json::to_writer(&mut writer, &event)?;
                    writer.write_all(b"\n")?;
                    Ok(())
                })?;
                if count == 0 {
                    return Err(Fault::invalid("这部作品还没有可导出的轨迹。"));
                }
            }
            Format::Activities => {
                crate::activity::export(&tx, &req.id, req.include_cards, &mut writer)?
            }
            Format::Samples => {
                let mut any = false;
                crate::training::extract(&tx, &p, req.options.unwrap_or_default(), |example| {
                    serde_json::to_writer(&mut writer, &example)?;
                    writer.write_all(b"\n")?;
                    any = true;
                    Ok(())
                })?;
                if !any {
                    return Err(Fault::invalid("所选范围没有训练候选。"));
                }
            }
        }
        writer.flush()?;
        tx.commit()?;
        Ok(())
    }
}

/// Only for a destination already selected by the user. A failed write cannot leave
/// a partial document at that path, or destroy an earlier successful export.
pub fn atomic_file(path: &Path, write: impl FnOnce(&mut dyn Write) -> Result<()>) -> Result<()> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let mut temp = tempfile::NamedTempFile::new_in(parent)?;
    {
        let mut buffer = BufWriter::new(temp.as_file_mut());
        write(&mut buffer)?;
        buffer.flush()?;
    }
    temp.as_file().sync_all()?;
    temp.persist(path).map_err(|e| Fault::from(e.error))?;
    Ok(())
}

//! This binary runs entirely offline, on a deliberately exported file.
use std::{
    env,
    fs::File,
    io::{BufReader, BufWriter, Write},
    path::{Path, PathBuf},
    process::ExitCode,
};
use tempfile::NamedTempFile;
use yanzhou_engine::{
    Fault, Result,
    archive::{self, SampleOptions},
};
const HELP: &str = "使用 yz-data check 输入.jsonl\n     yz-data replay 输入.jsonl 快照.json\n     yz-data samples 输入.jsonl 样本.jsonl [--by-paragraph] [--include-research] [--include-reflections] [--include-imports]\n\n--by-paragraph 合并同段连续修改。--include-research 另附此前的查阅名称和位置，并启用按段合并。";
fn execute() -> Result<()> {
    let mut args = env::args_os().skip(1);
    let mode = args
        .next()
        .and_then(|v| v.into_string().ok())
        .unwrap_or_default();
    if mode == "--help" || mode == "-h" {
        println!("{HELP}");
        return Ok(());
    }
    if !matches!(mode.as_str(), "check" | "replay" | "samples") {
        return Err(Fault::invalid(HELP));
    }
    let input = PathBuf::from(args.next().ok_or_else(|| Fault::invalid(HELP))?);
    let destination = if mode != "check" {
        Some(PathBuf::from(
            args.next().ok_or_else(|| Fault::invalid(HELP))?,
        ))
    } else {
        None
    };
    let mut opts = SampleOptions::default();
    for flag in args {
        match (mode.as_str(), flag.to_str()) {
            ("samples", Some("--include-reflections")) => opts.include_reflections = true,
            ("samples", Some("--include-imports")) => opts.include_imports = true,
            ("samples", Some("--by-paragraph")) => opts.by_paragraph = true,
            ("samples", Some("--include-research")) => {
                opts.include_research = true;
                opts.by_paragraph = true;
            }
            _ => return Err(Fault::invalid(HELP)),
        }
    }
    let reader = BufReader::new(File::open(input)?);
    let stats = if let Some(path) = destination {
        let parent = path
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or(Path::new("."));
        let mut temp = NamedTempFile::new_in(parent)?;
        let result = {
            let mut writer = BufWriter::new(temp.as_file_mut());
            let result = archive::read(reader, (mode == "samples").then_some(opts), |sample| {
                serde_json::to_writer(&mut writer, sample)?;
                writer.write_all(b"\n")?;
                Ok(())
            })?;
            if mode == "replay" {
                serde_json::to_writer_pretty(&mut writer, &result.snapshot)?;
                writer.write_all(b"\n")?;
            }
            writer.flush()?;
            result
        };
        temp.as_file().sync_all()?;
        temp.persist_noclobber(path)
            .map_err(|e| Fault::from(e.error))?;
        result.stats
    } else {
        archive::read(reader, None, |_| Ok(()))?.stats
    };
    println!("{}", serde_json::to_string_pretty(&stats)?);
    Ok(())
}
fn main() -> ExitCode {
    match execute() {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("{err}");
            ExitCode::FAILURE
        }
    }
}

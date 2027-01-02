//! Runtime Rust rules for untrusted authors. Parsing, type checking and
//! example verification are separate from publication. The caller supplies
//! only data, never a world pointer, file handle or service locator.
//!
//! The optional native backend compiles *regenerated* Rust from the same
//! closed instruction set. No unreviewed source crosses a rustc boundary.

mod check;
mod execute;
#[cfg(feature = "native-plugins")]
mod native;

use crate::{Error, Kind, Result};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, sync::Arc};

pub const PLUGIN_API: u32 = 1;
pub const MAX_TEXT: usize = 65_536;
pub const MAX_MARKS: usize = 64;
const FUEL: usize = 2_097_152;
const SLOTS: usize = 32;
const STEP: usize = 32;
const MAX_TESTS: usize = 8;

fn bad(message: impl Into<String>) -> Error {
    Error::new(Kind::Invalid, message)
}

/// Keel identifiers used as model tool suffixes must fit in one wire name.
pub fn valid_plugin_id(id: &str) -> bool {
    (1..=32).contains(&id.len())
        && id.as_bytes()[0].is_ascii_lowercase()
        && id
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "rpc", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PluginSpec {
    pub api: u32,
    pub id: String,
    pub title: String,
    pub description: String,
    /// Rust function body, including the final i64 expression.
    pub source: String,
    pub tests: Vec<PluginCase>,
}

#[derive(Clone, Default, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "rpc", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PluginInput {
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub a: i64,
    #[serde(default)]
    pub b: i64,
    #[serde(default)]
    pub c: i64,
    #[serde(default)]
    pub d: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "rpc", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PluginCase {
    pub input: PluginInput,
    pub expect: i64,
    #[serde(default)]
    pub marks: Vec<i64>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "rpc", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PluginOutput {
    pub value: i64,
    pub marks: Vec<i64>,
}

impl PluginSpec {
    fn validate(&self) -> Result<()> {
        if self.api != PLUGIN_API {
            return Err(Error::new(Kind::Version, "插件接口版本不兼容。"));
        }
        let clean = |s: &str, n: usize| {
            !s.trim().is_empty()
                && s.chars().count() <= n
                && !s.chars().any(|c| {
                    c.is_control() || matches!(c, '\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
                })
        };
        if !valid_plugin_id(&self.id) || !clean(&self.title, 32) || !clean(&self.description, 120) {
            return Err(bad(
                "插件 ID 须为小写字母开头的 1–32 位小写字母、数字或下划线。标题限 32 字，说明限 120 字。",
            ));
        }
        if self.source.len() > 4096 || self.source.trim().is_empty() {
            return Err(bad("请提供不超过 4096 字节的 Rust 函数体。"));
        }
        if !(2..=MAX_TESTS).contains(&self.tests.len()) {
            return Err(bad("请提供 2–8 组测试，包含一个边界用例。"));
        }
        for (i, case) in self.tests.iter().enumerate() {
            if case.input.text.len() > 2048 || case.marks.len() > MAX_MARKS {
                return Err(bad("每组测试文本限 2048 字节，标记限 64 个。"));
            }
            if self.tests[..i].iter().any(|t| t.input == case.input) {
                return Err(bad("请为各组测试提供不同的输入。"));
            }
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "rpc", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum Backend {
    /// Bound, typed in-process instructions, including on mobile.
    #[default]
    Portable,
    /// Requires a host Rust toolchain and an executable temporary directory.
    #[cfg(feature = "native-plugins")]
    Native,
}

struct Verified {
    spec: PluginSpec,
    program: check::Node,
    #[cfg(feature = "native-plugins")]
    worker: Option<native::Worker>,
}

/// Only successful verification constructs this handle. Clones pin the exact
/// tested generation in memory for in-flight calls or deferred destruction.
#[derive(Clone)]
pub struct Plugin(Arc<Verified>);

impl Plugin {
    /// Test the portable program first. A native build must independently
    /// pass the same cases. No code is installed on an error.
    pub fn test(spec: PluginSpec, backend: Backend) -> Result<Self> {
        spec.validate()?;
        let program = check::compile(&spec.source)?;
        let portable = |input: &PluginInput| execute::run(&program, input);
        verify(&spec, portable)?;
        #[cfg(feature = "native-plugins")]
        let worker = if backend == Backend::Native {
            let worker = native::Worker::build(&program)?;
            verify(&spec, |input| worker.run(input))?;
            Some(worker)
        } else {
            None
        };
        #[cfg(not(feature = "native-plugins"))]
        let _ = backend;
        Ok(Self(Arc::new(Verified {
            spec,
            program,
            #[cfg(feature = "native-plugins")]
            worker,
        })))
    }
    pub fn spec(&self) -> &PluginSpec {
        &self.0.spec
    }
    pub fn backend(&self) -> Backend {
        #[cfg(feature = "native-plugins")]
        if self.0.worker.is_some() {
            return Backend::Native;
        }
        Backend::Portable
    }
    pub fn run(&self, input: &PluginInput) -> Result<PluginOutput> {
        if input.text.len() > MAX_TEXT {
            return Err(bad("单次插件输入不能超过 65536 字节。"));
        }
        #[cfg(feature = "native-plugins")]
        if let Some(worker) = &self.0.worker {
            return worker.run(input);
        }
        execute::run(&self.0.program, input)
    }
    /// No IPC, even for a plugin tested with the native backend. Useful
    /// for latency-sensitive game systems that already hold a generation.
    pub fn local(&self, input: &PluginInput) -> Result<PluginOutput> {
        if input.text.len() > MAX_TEXT {
            return Err(bad("单次插件输入不能超过 65536 字节。"));
        }
        execute::run(&self.0.program, input)
    }
}

fn verify(spec: &PluginSpec, run: impl Fn(&PluginInput) -> Result<PluginOutput>) -> Result<()> {
    for (i, case) in spec.tests.iter().enumerate() {
        let n = i + 1;
        let actual = run(&case.input).map_err(|e| bad(format!("第 {n} 组测试未通过：{e}")))?;
        if actual.value != case.expect || actual.marks != case.marks {
            return Err(bad(format!(
                "第 {n} 组测试不符，期望 {} {:?}，实际 {} {:?}。请核对逻辑和预期。",
                case.expect, case.marks, actual.value, actual.marks
            )));
        }
    }
    Ok(())
}

/// Copy-on-write at assembly time. Put a Plugins value in Live and publish
/// replacements at the frame boundary. A prepared set never mutates its base.
#[derive(Clone, Default)]
pub struct Plugins(BTreeMap<String, Slot>);

#[derive(Clone)]
struct Slot {
    active: Plugin,
    previous: Option<Plugin>,
    enabled: bool,
}
impl Plugins {
    pub fn install(&mut self, plugin: Plugin) -> Result<()> {
        let id = plugin.spec().id.clone();
        if self.0.contains_key(&id) {
            return Err(Error::new(Kind::Duplicate, "插件已存在，请显式替换。"));
        }
        self.0.insert(
            id,
            Slot {
                active: plugin,
                previous: None,
                enabled: true,
            },
        );
        Ok(())
    }
    fn slot(&mut self, id: &str) -> Result<&mut Slot> {
        self.0
            .get_mut(id)
            .ok_or_else(|| Error::new(Kind::Method, "没有这个插件。"))
    }
    pub fn replace(&mut self, plugin: Plugin) -> Result<()> {
        let slot = self.slot(&plugin.spec().id)?;
        slot.previous = Some(std::mem::replace(&mut slot.active, plugin));
        Ok(())
    }
    pub fn rollback(&mut self, id: &str) -> Result<()> {
        let slot = self.slot(id)?;
        let previous = slot
            .previous
            .as_mut()
            .ok_or_else(|| bad("没有可恢复的上一版。"))?;
        std::mem::swap(&mut slot.active, previous);
        Ok(())
    }
    pub fn enable(&mut self, id: &str, enabled: bool) -> Result<()> {
        self.slot(id)?.enabled = enabled;
        Ok(())
    }
    pub fn remove(&mut self, id: &str) -> bool {
        self.0.remove(id).is_some()
    }
    pub fn get(&self, id: &str) -> Option<&Plugin> {
        self.0.get(id).filter(|s| s.enabled).map(|s| &s.active)
    }
    pub fn iter(&self) -> impl Iterator<Item = &Plugin> {
        self.0.values().filter(|s| s.enabled).map(|s| &s.active)
    }
}

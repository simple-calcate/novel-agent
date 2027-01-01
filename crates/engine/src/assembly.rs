//! The SQLite connection belongs to the workspace, never to a generation.
//! Compile and compare plans away from the host lock. Only the final swap
//! requires exclusive access, between two whole engine requests.
use crate::{
    Engine, Fault, Input, Result, builtins,
    registry::{Plan, profile},
};
use keel_runtime::{Prepared, Ticket};
use serde::Deserialize;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
    sync::Arc,
};
use tempfile::NamedTempFile;

// Only errors reading optional module inputs are eligible for the explicit
// built-ins fallback. Do not classify database or profile write failures here.
fn module_input(name: &str, error: Fault) -> Fault {
    if error.code == "io" {
        Fault::plan(format!("无法读取模块配置 {name}。{error}"))
    } else {
        error
    }
}

fn compile(home: &Path, choices: BTreeMap<String, String>) -> Result<Plan> {
    let mut registry = builtins();
    registry
        .load(&home.join("extensions"))
        .map_err(|e| module_input("extensions", e))?;
    registry.compile_selected(choices)
}

pub(crate) fn from_disk(home: &Path) -> Result<Plan> {
    compile(
        home,
        profile(&home.join("modules.json"))
            .map_err(|e| module_input("modules.json", e))?
            .unwrap_or_default(),
    )
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Choice {
    fingerprint: String,
    module: String,
    // null explicitly restores the default. Omitting this field is an error.
    #[serde(deserialize_with = "Option::deserialize")]
    variant: Option<String>,
}

pub(crate) struct Request {
    assembly: Assembly,
    home: PathBuf,
    choice: Option<Choice>,
}

fn stale() -> Fault {
    Fault::new("stale", "模块配置已变化，请先重新加载扩展。")
}

impl Request {
    pub(crate) fn new(
        assembly: Assembly,
        home: PathBuf,
        method: &str,
        input: Input<'_>,
    ) -> Result<Self> {
        let choice = match method {
            "system.reload" => {
                crate::empty(&input.decode()?)?;
                None
            }
            "system.select" => Some(input.decode()?),
            _ => return Err(Fault::invalid("未知的模块操作。")),
        };
        Ok(Self {
            assembly,
            home,
            choice,
        })
    }

    pub(crate) fn prepare(self) -> Result<Replacement> {
        let Self {
            assembly,
            home,
            choice,
        } = self;
        let Some(choice) = choice else {
            return assembly.prepare(from_disk(&home)?);
        };
        let current = assembly.base.report();
        if choice.fingerprint != current.fingerprint {
            return Err(stale());
        }
        if !current.modules.iter().any(|m| {
            m.manifest.id == choice.module
                && !m.variants.is_empty()
                && choice
                    .variant
                    .as_ref()
                    .is_none_or(|v| m.variants.contains(v))
        }) {
            return Err(Fault::invalid("请选择这个模块已注册的实现。"));
        }
        let path = home.join("modules.json");
        let previous = profile(&path)?;
        let mut choices: BTreeMap<_, _> = current
            .modules
            .iter()
            .filter_map(|m| {
                m.variant
                    .as_ref()
                    .map(|v| (m.manifest.id.clone(), v.clone()))
            })
            .collect();
        if previous.as_ref().unwrap_or(&BTreeMap::new()) != &choices {
            return Err(stale());
        }
        if let Some(key) = choice.variant {
            choices.insert(choice.module, key);
        } else {
            choices.remove(&choice.module);
        }
        let plan = compile(&home, choices.clone())?;
        // Selection must not silently install unrelated edits on disk.
        let next = plan.report();
        if current.contributions != next.contributions
            || !current
                .modules
                .iter()
                .map(|m| &m.manifest)
                .eq(next.modules.iter().map(|m| &m.manifest))
        {
            return Err(stale());
        }
        let mut candidate = assembly.prepare(plan)?;
        let mut temp = NamedTempFile::new_in(&home)?;
        serde_json::to_writer_pretty(temp.as_file_mut(), &choices)?;
        temp.as_file().sync_all()?;
        candidate.change = Some(ProfileChange {
            path,
            previous,
            temp,
        });
        Ok(candidate)
    }
}

struct ProfileChange {
    path: PathBuf,
    previous: Option<BTreeMap<String, String>>,
    temp: NamedTempFile,
}

// Android's std::fs::File::try_lock can be unsupported. Exercise the same
// nonblocking kernel lock in the Linux test suite and Android application.
#[cfg(any(target_os = "android", target_os = "linux"))]
fn lock_profile(path: &Path) -> Result<fs::File> {
    use rustix::fs::{FlockOperation, Mode, OFlags, flock, open};
    let flags =
        OFlags::WRONLY | OFlags::CREATE | OFlags::CLOEXEC | OFlags::NOFOLLOW | OFlags::NONBLOCK;
    let file = open(path, flags, Mode::RUSR | Mode::WUSR).map_err(std::io::Error::from)?;
    let file = fs::File::from(file);
    if !file.metadata()?.is_file() {
        return Err(Fault::plan("模块锁不是普通文件。"));
    }
    flock(&file, FlockOperation::NonBlockingLockExclusive).map_err(|e| {
        if e == rustix::io::Errno::AGAIN {
            stale()
        } else {
            std::io::Error::from(e).into()
        }
    })?;
    Ok(file)
}

#[cfg(not(any(target_os = "android", target_os = "linux")))]
fn lock_profile(path: &Path) -> Result<fs::File> {
    if fs::symlink_metadata(path).is_ok_and(|m| !m.is_file()) {
        return Err(Fault::plan("模块锁不是普通文件。"));
    }
    let lock = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(path)?;
    lock.try_lock().map_err(|e| match e {
        fs::TryLockError::WouldBlock => stale(),
        fs::TryLockError::Error(e) => e.into(),
    })?;
    Ok(lock)
}

impl ProfileChange {
    fn commit(self) -> Result<()> {
        // Serialize the compare-and-replace across independent application
        // processes. The lock has its own inode so renaming the profile is safe.
        let _lock = lock_profile(&self.path.with_extension("lock"))?;
        if profile(&self.path)? != self.previous {
            return Err(stale());
        }
        if self.previous.is_some() {
            self.temp.persist(self.path)
        } else {
            self.temp.persist_noclobber(self.path)
        }
        .map_err(|e| Fault::from(e.error))?;
        Ok(())
    }
}

pub(crate) fn categories(plan: &Plan) -> BTreeSet<String> {
    plan.report()
        .contributions
        .cards
        .iter()
        .map(|c| c.id.clone())
        .collect()
}

/// Can be sent to a worker. Never holds a database handle or a manuscript.
pub struct Assembly {
    base: Arc<Plan>,
    ticket: Ticket<Plan>,
}

/// Immutable candidate plus all derived state for this exact generation.
pub struct Replacement {
    ticket: Ticket<Plan>,
    plan: Prepared<Plan>,
    categories: BTreeSet<String>,
    change: Option<ProfileChange>,
}

impl Assembly {
    pub fn prepare(self, plan: Plan) -> Result<Replacement> {
        if !self.base.same_interface(&plan) {
            return Err(Fault::plan("新模块改变了运行中的接口，请重启后再装配。"));
        }
        Ok(Replacement {
            ticket: self.ticket,
            change: None,
            categories: categories(&plan),
            plan: Prepared::new(plan),
        })
    }
}

impl Engine {
    pub fn assembly(&self) -> Assembly {
        Assembly {
            base: self.plan.snapshot(),
            ticket: self.plan.ticket(),
        }
    }
    /// An older concurrent job can never overwrite a newer generation.
    pub fn activate(&mut self, candidate: Replacement) -> Result<Arc<Plan>> {
        if let Some(change) = candidate.change {
            if !self.plan.is_current(&candidate.ticket) {
                return Err(stale());
            }
            // Exclusive engine access guarantees the validated ticket remains
            // current between a successful rename and the in-memory swap.
            change.commit()?;
        }
        let previous = self
            .plan
            .publish_prepared(candidate.ticket, candidate.plan)?;
        self.runtime.categories = candidate.categories;
        self.builtin_only = false;
        Ok(previous)
    }

    /// Bind once, then pass native structs without JSON, lookups or downcasts.
    /// The exclusive borrow prevents activation during a batch.
    pub fn bind<I: 'static, O: 'static>(
        &mut self,
        name: &str,
    ) -> Result<impl FnMut(I) -> Result<O> + '_> {
        let method = self.plan.current().native::<I, O>(name)?;
        let runtime = &mut self.runtime;
        Ok(move |input| method(runtime, input))
    }
}

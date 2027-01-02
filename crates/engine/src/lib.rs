//! 砚舟. The same host-independent runtime powers the desktop and loopback transports.
#![forbid(unsafe_code)]
mod activity;
pub mod archive;
pub mod assembly;
mod error;
mod followups;
mod growth;
mod journal;
mod keyframes;
mod library;
pub mod model;
pub mod modules;
pub mod notation;
pub mod output;
mod plugins;
mod projection;
mod publication;
pub mod reducer;
mod reflections;
pub mod registry;
mod search;
mod store;
mod topics;
mod training;
pub use error::{Fault, Result};
use keel_runtime::Live;
pub use keel_runtime::rpc::Input;
use registry::{Plan, Runtime};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::sync::Mutex;
use std::{
    fs,
    path::{Path, PathBuf},
};

pub use modules::builtins;

fn empty(input: &Value) -> Result<()> {
    if input.as_object().is_none_or(|o| !o.is_empty()) {
        Err(Fault::invalid("系统接口只接受空对象。"))
    } else {
        Ok(())
    }
}

pub struct Engine {
    plan: Live<Plan>,
    runtime: Runtime,
    workspace: String,
    builtin_only: bool,
}
impl Engine {
    pub fn plan(&self) -> &Plan {
        self.plan.current()
    }
    pub fn memory(samples: bool) -> Result<Self> {
        Self::from_plan(
            builtins().compile()?,
            Connection::open_in_memory()?,
            samples,
        )
    }
    pub fn open(dir: &Path) -> Result<Self> {
        Self::open_with(dir, assembly::from_disk(dir)?)
    }
    fn open_with(dir: &Path, plan: Plan) -> Result<Self> {
        fs::create_dir_all(dir)?;
        Self::from_plan(plan, Connection::open(dir.join("studio.sqlite3"))?, true)
    }
    pub fn from_plan(plan: Plan, mut db: Connection, samples: bool) -> Result<Self> {
        store::init(&mut db)?;
        let workspace = library::prepare(&mut db, samples)?;
        let categories = assembly::categories(&plan);
        Ok(Self {
            plan: Live::new(plan),
            runtime: Runtime { db, categories },
            workspace,
            builtin_only: false,
        })
    }
    pub fn call(&mut self, method: &str, params: Value) -> Result<Value> {
        if matches!(method, "system.boot" | "system.schema") {
            empty(&params)?;
        }
        match method {
            "system.boot" => {
                let mut boot = json!({"workspace":self.workspace,"plan":self.plan().report()});
                if self.builtin_only {
                    boot["builtinOnly"] = json!(true);
                }
                Ok(boot)
            }
            "system.schema" => Ok(self.plan().schemas()),
            _ => self.plan.current().call(&mut self.runtime, method, params),
        }
    }
}

/// Keep a failed startup visible to the UI. After the user repairs an extension,
/// a fresh boot request retries the plan. Live changes require explicit reload.
pub struct Host {
    home: PathBuf,
    engine: Result<Engine>,
}
impl Host {
    pub fn new(home: PathBuf) -> Self {
        Self {
            engine: Engine::open(&home),
            home,
        }
    }
    pub fn engine(&mut self) -> Result<&mut Engine> {
        self.engine.as_mut().map_err(|e| e.clone())
    }
    /// Native update preflight only. Do not expose a file-writing route to
    /// extensions, the HTTP transport or the writing assistant.
    pub fn prepare_update(&mut self, backup: bool) -> Result<()> {
        fn check(db: &Connection) -> Result<()> {
            let status: String = db.query_row("PRAGMA quick_check(1)", [], |row| row.get(0))?;
            if status != "ok" {
                return Err(Fault::new(
                    "update_database",
                    "书房完整性检查未通过，已停止更新。请先备份原始书房。",
                ));
            }
            Ok(())
        }
        let home = self.home.clone();
        let db = &self.engine()?.runtime.db;
        check(db)?;
        if backup {
            let copy = tempfile::NamedTempFile::new_in(&home)?.into_temp_path();
            let path = copy
                .to_str()
                .ok_or_else(|| Fault::invalid("无法读取书房路径。"))?;
            db.execute("VACUUM INTO ?1", [path])?;
            check(&Connection::open_with_flags(
                path,
                rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
            )?)?;
            fs::OpenOptions::new().write(true).open(path)?.sync_all()?;
            copy.persist(home.join("pre-update.sqlite3"))
                .map_err(|e| Fault::from(e.error))?;
        }
        Ok(())
    }
    fn ensure_live(&mut self, method: &str) -> Result<&mut Engine> {
        if self.engine.is_err() && method == "system.boot" {
            self.engine = Engine::open(&self.home);
        }
        self.engine()
    }
    fn reload_request(&mut self, method: &str, params: Input<'_>) -> Result<assembly::Request> {
        assembly::Request::new(self.engine()?.assembly(), self.home.clone(), method, params)
    }
    pub fn call(&mut self, method: &str, params: Value) -> Result<Value> {
        if method == "system.recover" {
            empty(&params)?;
            // An explicit fallback is available only after failed assembly.
            // Never mask a storage error, replace a running plan or change files.
            if self.engine.as_ref().is_err_and(|e| e.code == "plan") {
                let mut engine = Engine::open_with(&self.home, builtins().compile()?)?;
                engine.builtin_only = true;
                self.engine = Ok(engine);
            }
            return self.engine()?.call("system.boot", json!({}));
        }
        if matches!(method, "system.reload" | "system.select") {
            let candidate = self
                .reload_request(method, Input::Value(params))?
                .prepare()?;
            self.engine()?.activate(candidate)?;
            return self.engine()?.call("system.boot", json!({}));
        }
        self.ensure_live(method)?.call(method, params)
    }

    /// Shared native and loopback boundary. Ordinary requests go straight
    /// from the host input to the DTO and from the result to the wire.
    pub fn dispatch(
        shared: &Mutex<Self>,
        method: &str,
        params: Input<'_>,
        out: &mut Vec<u8>,
    ) -> Result<()> {
        let lock = || {
            shared
                .lock()
                .map_err(|_| Fault::new("internal", "引擎已停止，请重新启动。"))
        };
        match method {
            "system.reload" | "system.select" => {
                let request = lock()?.reload_request(method, params)?;
                // No engine lock while reading untrusted files, resolving the
                // graph, building schemas or comparing the old and new API.
                let candidate = request.prepare()?;
                let (retired, boot) = {
                    let mut guard = lock()?;
                    let engine = guard.engine()?;
                    let retired = engine.activate(candidate)?;
                    (retired, engine.call("system.boot", json!({}))?)
                };
                drop(retired);
                serde_json::to_writer(out, &boot)?;
            }
            "system.boot" | "system.schema" | "system.recover" => {
                let result = lock()?.call(method, params.decode()?)?;
                serde_json::to_writer(out, &result)?;
            }
            _ => {
                let mut guard = lock()?;
                let engine = guard.engine()?;
                let job = engine
                    .plan
                    .current()
                    .start(&mut engine.runtime, method, params, out)?;
                drop(guard);
                if let Some(run) = job {
                    run(out)?;
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod update_tests {
    use super::*;
    #[test]
    fn update_backup_captures_committed_wal_and_is_not_in_the_rpc_api() {
        let dir = tempfile::tempdir().unwrap();
        let mut host = Host::new(dir.path().into());
        let snap = dir.path().join("pre-update.sqlite3");
        assert!(host.call("prepare_update", json!({})).is_err());
        host.prepare_update(false).unwrap();
        assert!(!snap.exists());
        let db = &host.engine().unwrap().runtime.db;
        db.execute_batch(
            "CREATE TABLE update_fixture(value TEXT); INSERT INTO update_fixture VALUES('first');",
        )
        .unwrap();
        let saved = || {
            let copy =
                Connection::open_with_flags(&snap, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
                    .unwrap();
            copy.query_row("SELECT value FROM update_fixture", [], |row| {
                row.get::<_, String>(0)
            })
            .unwrap()
        };
        host.prepare_update(true).unwrap();
        assert_eq!(saved(), "first");
        host.engine()
            .unwrap()
            .runtime
            .db
            .execute_batch("UPDATE update_fixture SET value='second';")
            .unwrap();
        assert_eq!(saved(), "first");
        host.prepare_update(true).unwrap();
        assert_eq!(saved(), "second");
    }
}

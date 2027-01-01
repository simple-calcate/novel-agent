//! 砚舟. The same host-independent runtime powers the desktop and loopback transports.
#![forbid(unsafe_code)]
mod activity;
pub mod archive;
mod error;
mod followups;
mod growth;
mod journal;
mod keyframes;
mod library;
pub mod model;
pub mod notation;
pub mod output;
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
use model::*;
use registry::{Manifest, Module, Plan, Registry, Runtime};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Arc,
};

#[derive(Debug)]
struct TextService;
impl TextService {
    fn commit(&self, runtime: &mut Runtime, b: Batch) -> Result<Ack> {
        store::commit(&mut runtime.db, b, &runtime.categories)
    }
}
pub fn builtins() -> Registry {
    let mut reg = Registry::default();
    let api = &["api.register"];
    reg.register(
        Module::new(
            Manifest::new("local.store", "本地存储").asks("storage.open"),
            |b| b.provide(TextService),
        ),
        &["storage.open"],
    );
    reg.register(
        Module::new(
            Manifest::new("books", "作品与章节")
                .depends("local.store", "^1")
                .asks("api.register"),
            |b| {
                b.route("book.list", |ctx, _: Empty| store::list(&ctx.db))?;
                b.route("book.create", |ctx, input| {
                    store::create(&mut ctx.db, input)
                })?;
                b.route("book.restore", |ctx, input| {
                    store::restore(&mut ctx.db, input)
                })?;
                b.route("book.open", |ctx, input: Id| ctx.project(&input.id))?;
                b.query("book.desk", library::desk)?;
                b.query("book.snapshot", |db, input: Version| {
                    let p = store::version(db, &input.id, input.revision)?;
                    store::snapshot(db, &p.doc)
                })?;
                b.route("book.trash", |ctx, input| store::trash(&mut ctx.db, input))?;
                b.route("book.erase", |ctx, input| store::erase(&mut ctx.db, input))?;
                b.route("chapter.read", |ctx, input| ctx.read(input))
            },
        ),
        api,
    );
    reg.register(
        Module::new(
            Manifest::new("cards", "灵感与设定")
                .depends("books", "^1")
                .asks("cards.contribute")
                .asks("api.register"),
            |b| {
                b.query("card.list", |db, _: Empty| library::all_cards(db))?;
                let cards = [
                    (
                        "idea",
                        "灵感",
                        "记下一个画面、一句对白，或一个还没想明白的问题。",
                    ),
                    (
                        "outline",
                        "大纲",
                        "这一章有什么转折？人物的选择会改变什么？",
                    ),
                    (
                        "person",
                        "人物",
                        "愿望、弱点、隐瞒的事，以及人物之间的关系。",
                    ),
                    (
                        "world",
                        "世界观",
                        "记录地点、规则、年代，或在故事里反复出现的意象。",
                    ),
                    ("time", "时间线", "何时发生？谁在场？这件事又引出了什么？"),
                ]
                .into_iter()
                .map(|(id, label, prompt)| CardGroup {
                    id: id.into(),
                    label: label.into(),
                    prompt: prompt.into(),
                })
                .collect();
                b.contribute(Contributions {
                    cards,
                    snippets: vec![],
                })
            },
        ),
        &["cards.contribute", "api.register"],
    );
    reg.register(
        Module::new(
            Manifest::new("manuscript", "正文编辑")
                .depends("local.store", "^1")
                .depends("cards", "^1")
                .asks("api.register"),
            |b| {
                b.query("manuscript.notes", notation::notes)?;
                let text: Arc<TextService> = b.resolve("local.store")?;
                b.route("manuscript.commit", move |ctx, batch| {
                    text.commit(ctx, batch)
                })
            },
        ),
        api,
    );
    reg.register(
        Module::new(
            Manifest::new("history", "创作轨迹")
                .depends("manuscript", "^1")
                .asks("api.register"),
            |b| {
                b.route("history.record", |ctx, input| {
                    store::recording(&mut ctx.db, input)
                })?;
                b.route("history.clear", |ctx, input| {
                    store::purge(&mut ctx.db, input)
                })?;
                b.query("history.list", journal::history)?;
                b.query("history.replay", journal::replay)?;
                b.query("history.inspect", journal::inspect)?;
                b.query("history.passage", journal::passage)?;
                b.query("history.export", journal::export)
            },
        ),
        api,
    );
    reg.register(
        Module::new(
            Manifest::new("search", "全文检索")
                .depends("books", "^1")
                .asks("api.register"),
            |b| b.query("library.search", search::library),
        ),
        api,
    );
    reg.register(
        Module::new(
            Manifest::new("templates", "写作模板")
                .depends("manuscript", "^1")
                .asks("snippets.contribute"),
            |b| {
                b.contribute(Contributions {
                    cards: vec![],
                    snippets: vec![
                        Snippet {
                            title: "场景分隔".into(),
                            body: "\n\n　　　　＊　＊　＊\n\n".into(),
                        },
                        Snippet {
                            title: "场景提纲".into(),
                            body: "// 地点与时间：\n// 出场人物：\n// 目标：\n// 冲突：\n// 转折："
                                .into(),
                        },
                    ],
                })
            },
        ),
        &["snippets.contribute"],
    );
    reg.register(
        Module::new(
            Manifest::new("training", "训练样本预览")
                .depends("history", "^1")
                .asks("api.register"),
            |b| b.query("training.preview", training::preview),
        ),
        api,
    );
    reg.register(
        Module::new(
            Manifest::new("growth", "写作足迹")
                .depends("manuscript", "^1")
                .asks("api.register"),
            |b| {
                b.query("growth.summary", growth::summary)?;
                b.query("growth.day", growth::day)?;
                b.route("growth.configure", |ctx, input| {
                    growth::configure(&mut ctx.db, input)
                })
            },
        ),
        api,
    );
    reg.register(
        Module::new(
            Manifest::new("publication", "章节发布")
                .depends("manuscript", "^1")
                .asks("api.register"),
            |b| {
                b.query("publication.prepare", publication::prepare)?;
                b.query("publication.list", publication::list)?;
                b.route("publication.mark", |ctx, input| {
                    publication::mark(&mut ctx.db, input)
                })
            },
        ),
        api,
    );
    reg.register(
        Module::new(
            Manifest::new("assistant", "小鹭 · 写作助手")
                .depends("manuscript", "^1")
                .depends("cards", "^1")
                .depends("search", "^1")
                .depends("history", "^1")
                .asks("api.register"),
            |b| {
                b.query("assistant.tools", |_, _: Empty| {
                    Ok(yanzhou_assistant::catalog())
                })?;
                b.query("assistant.search", search::passages)?;
                b.query("assistant.followups", followups::list)?;
                b.query("assistant.topics", topics::list)?;
                b.query("assistant.recall", topics::read)?;
                b.query("assistant.lookup", topics::search)?;
                b.route("assistant.checkpoint", |ctx, input| {
                    topics::save(&mut ctx.db, input)
                })?;
                b.route("assistant.remember", |ctx, input| {
                    followups::save(&mut ctx.db, input)
                })
            },
        ),
        api,
    );
    reg
}

pub struct Engine {
    plan: Plan,
    runtime: Runtime,
    workspace: String,
}
impl Engine {
    pub fn plan(&self) -> &Plan {
        &self.plan
    }
    pub fn memory(samples: bool) -> Result<Self> {
        Self::from_plan(
            builtins().compile()?,
            Connection::open_in_memory()?,
            samples,
        )
    }
    pub fn open(dir: &Path) -> Result<Self> {
        let mut registry = builtins();
        registry.load(&dir.join("extensions"))?;
        let plan = registry.compile()?;
        fs::create_dir_all(dir)?;
        Self::from_plan(plan, Connection::open(dir.join("studio.sqlite3"))?, true)
    }
    pub fn from_plan(plan: Plan, mut db: Connection, samples: bool) -> Result<Self> {
        store::init(&mut db)?;
        let workspace = library::prepare(&mut db, samples)?;
        let categories = plan
            .report()
            .contributions
            .cards
            .iter()
            .map(|c| c.id.clone())
            .collect();
        Ok(Self {
            plan,
            runtime: Runtime { db, categories },
            workspace,
        })
    }
    pub fn call(&mut self, method: &str, params: Value) -> Result<Value> {
        match method {
            "system.boot" | "system.schema" if params.as_object().is_none_or(|o| !o.is_empty()) => {
                Err(Fault::invalid("系统接口只接受空对象。"))
            }
            "system.boot" => Ok(json!({"workspace":self.workspace,"plan":self.plan.report()})),
            "system.schema" => Ok(self.plan.schemas()),
            _ => {
                let endpoint = self
                    .plan
                    .endpoints
                    .get(method)
                    .ok_or_else(|| Fault::new("method", "当前装配计划没有这个接口。"))?;
                (endpoint.run)(&mut self.runtime, params)
            }
        }
    }
}

/// Keep a failed startup visible to the UI. After the user repairs an extension,
/// a fresh boot request will retry the entire plan. A running plan never changes.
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
    pub fn call(&mut self, method: &str, params: Value) -> Result<Value> {
        if self.engine.is_err() && method == "system.boot" {
            self.engine = Engine::open(&self.home);
        }
        self.engine()?.call(method, params)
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

//! A book owns its own tools. Keel owns parsing, verification and execution.
//! The only persistent representation is bounded Rust source + examples.
//! No access tokens, transcript, manuscript input or executable paths.
use crate::{
    Fault, Result,
    model::Id,
    reducer::check,
    registry::{Binder, Query},
    topics::available,
};
use keel_runtime::{
    plugins::{Backend, Plugin, PluginInput, PluginOutput, PluginSpec, valid_plugin_id},
    valid_id,
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use std::{
    collections::VecDeque,
    sync::{
        Arc, Mutex, MutexGuard,
        atomic::{AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};
use uuid::Uuid;

const PER_BOOK: usize = 8;
const WARM: usize = 8;
const PENDING: usize = 4;
const TTL: Duration = Duration::from_secs(300);

macro_rules! dto {
    ($name:ident { $($field:ident : $ty:ty),* $(,)? }) => {
        #[derive(Clone, Deserialize, Serialize, JsonSchema)]
        #[serde(deny_unknown_fields, rename_all = "camelCase")]
        struct $name { $($field: $ty),* }
    }
}
dto!(PluginInfo {
    key: String,
    title: String,
    description: String,
    revision: String,
    client: String,
    enabled: bool,
    pause: bool,
    previous: bool,
    tests: usize
});
dto!(PluginRef {
    id: String,
    key: String,
    revision: String
});
dto!(PluginTest { id:String, client:String, base:Option<String>, spec:PluginSpec, test_only:Option<bool> });
dto!(PluginReceipt {
    ticket: Option<String>,
    key: String,
    tests: usize,
    backend: Backend
});
dto!(PluginPublish {
    id: String,
    client: String,
    ticket: String
});
dto!(PluginCall { target:PluginRef, input:PluginInput, client:Option<String>, pause:bool });
dto!(PluginResult {
    output: PluginOutput,
    backend: Backend
});
dto!(PluginChange { target:PluginRef, action:PluginAction, client:Option<String> });
#[derive(Clone, Copy, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
enum PluginAction {
    Enable,
    Disable,
    OnPause,
    OffPause,
    Connect,
    Disconnect,
    Remove,
}

struct Entry {
    info: PluginInfo,
    spec: PluginSpec,
    previous: Option<String>,
}
fn stale() -> Fault {
    Fault::new(
        "stale",
        "插件已变更、停用或测试已过期。请重新查看本书插件。",
    )
}
fn list(db: &Connection, id: Id) -> Result<Vec<PluginInfo>> {
    available(db, &id.id)?;
    let mut stmt=db.prepare_cached("SELECT name,revision,client,enabled,pause,previous IS NOT NULL,
        json_extract(spec,'$.title'),json_extract(spec,'$.description'),json_array_length(spec,'$.tests')
        FROM assistant_plugins WHERE project=?1 ORDER BY name")?;
    let rows = stmt.query_map([id.id], |r| {
        Ok(PluginInfo {
            key: r.get(0)?,
            revision: r.get(1)?,
            client: r.get(2)?,
            enabled: r.get(3)?,
            pause: r.get(4)?,
            previous: r.get(5)?,
            title: r.get(6)?,
            description: r.get(7)?,
            tests: r.get(8)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}
fn read(db: &Connection, id: &str, key: &str) -> Result<Option<Entry>> {
    available(db, id)?;
    check(valid_plugin_id(key), "无效的插件标识。")?;
    let row = db.query_row("SELECT revision,client,enabled,pause,spec,previous FROM assistant_plugins WHERE project=?1 AND name=?2",
        [id,key],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get::<_,String>(4)?,r.get::<_,Option<String>>(5)?))).optional()?;
    let Some((revision, client, enabled, pause, spec, previous)) = row else {
        return Ok(None);
    };
    let spec: PluginSpec = serde_json::from_str(&spec)?;
    check(spec.id == key, "插件数据不匹配。")?;
    let info = PluginInfo {
        key: key.to_string(),
        title: spec.title.clone(),
        description: spec.description.clone(),
        tests: spec.tests.len(),
        revision,
        client,
        enabled,
        pause,
        previous: previous.is_some(),
    };
    Ok(Some(Entry {
        info,
        spec,
        previous,
    }))
}
fn current(db: &Connection, target: &PluginRef) -> Result<Entry> {
    read(db, &target.id, &target.key)?
        .filter(|e| e.info.revision == target.revision)
        .ok_or_else(stale)
}
fn base(
    db: &Connection,
    id: &str,
    key: &str,
    client: &str,
    rev: Option<&str>,
    reverting: bool,
) -> Result<Option<String>> {
    // Only our own rollback route can mint a candidate for a disconnected tool.
    check(
        valid_id(client) || (reverting && client.is_empty() && rev.is_some()),
        "请先连接本次使用的模型。",
    )?;
    match (read(db, id, key)?, rev) {
        (None, None) => {
            let n: usize = db.query_row(
                "SELECT count(*) FROM assistant_plugins WHERE project=?1",
                [id],
                |r| r.get(0),
            )?;
            check(
                n < PER_BOOK,
                "本书最多启用或保留 8 个插件，请先移除不再使用的插件。",
            )?;
            Ok(db
                .query_row(
                    "SELECT revision FROM assistant_plugin_epoch WHERE project=?1",
                    [id],
                    |r| r.get(0),
                )
                .optional()?)
        }
        (Some(e), Some(r)) if e.info.revision == r && e.info.client == client && e.info.enabled => {
            Ok(None)
        }
        _ => Err(stale()),
    }
}

struct Candidate {
    receipt: PluginReceipt,
    book: String,
    client: String,
    base: Option<String>,
    epoch: Option<String>,
    reverting: bool,
    created: Instant,
    plugin: Plugin,
}
#[derive(Default)]
struct Cache {
    pending: VecDeque<Candidate>,
    // Random revisions change even on disable, rollback and re-enable.
    loaded: VecDeque<(String, Plugin)>,
}
impl Cache {
    fn put(&mut self, revision: String, plugin: Plugin) {
        self.loaded.retain(|(id, _)| id != &revision);
        self.loaded.push_front((revision, plugin));
        self.loaded.truncate(WARM);
    }
}
#[derive(Default)]
struct Workshop {
    cache: Mutex<Cache>,
    compiling: AtomicUsize,
}

impl Workshop {
    fn lock(&self) -> Result<MutexGuard<'_, Cache>> {
        self.cache
            .lock()
            .map_err(|_| Fault::invalid("插件服务已停止，请重新加载模块。"))
    }
    fn build(&self, spec: PluginSpec) -> Result<Plugin> {
        struct Permit<'a>(&'a AtomicUsize);
        impl Drop for Permit<'_> {
            fn drop(&mut self) {
                self.0.fetch_sub(1, Ordering::Release);
            }
        }
        let jobs = self.compiling.fetch_add(1, Ordering::Acquire);
        let _permit = Permit(&self.compiling);
        check(jobs < 2, "已有插件在测试，请稍后再试。")?;
        // Failed tests are terminal. Only a missing compiler or a platform
        // without worker support may select the portable implementation.
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        match Plugin::test(spec.clone(), Backend::Native) {
            Ok(plugin) => return Ok(plugin),
            Err(e) if e.kind == keel_runtime::Kind::Binding => (),
            Err(e) => return Err(e.into()),
        }
        Ok(Plugin::test(spec, Backend::Portable)?)
    }
    fn stage(
        &self,
        req: PluginTest,
        epoch: Option<String>,
        reverting: bool,
    ) -> Result<PluginReceipt> {
        let safe = |n: &i64| n.unsigned_abs() <= 9_007_199_254_740_991;
        for case in &req.spec.tests {
            let i = &case.input;
            check(
                [&i.a, &i.b, &i.c, &i.d, &case.expect]
                    .into_iter()
                    .chain(&case.marks)
                    .all(safe),
                "插件测试超出界面可精确表示的整数范围。",
            )?;
        }
        let plugin = self.build(req.spec)?;
        let receipt = PluginReceipt {
            ticket: (!req.test_only.unwrap_or(false)).then(|| Uuid::new_v4().to_string()),
            key: plugin.spec().id.clone(),
            tests: plugin.spec().tests.len(),
            backend: plugin.backend(),
        };
        if receipt.ticket.is_none() {
            return Ok(receipt);
        }
        let mut cache = self.lock()?;
        cache.pending.retain(|c| c.created.elapsed() < TTL);
        cache.pending.push_front(Candidate {
            receipt: receipt.clone(),
            book: req.id,
            client: req.client,
            base: req.base,
            epoch,
            reverting,
            created: Instant::now(),
            plugin,
        });
        cache.pending.truncate(PENDING);
        Ok(receipt)
    }
    fn publish(&self, db: &mut Connection, req: PluginPublish) -> Result<PluginInfo> {
        let staged = {
            let mut cache = self.lock()?;
            let position = cache
                .pending
                .iter()
                .position(|c| {
                    c.receipt.ticket.as_ref() == Some(&req.ticket)
                        && c.book == req.id
                        && c.client == req.client
                })
                .ok_or_else(stale)?;
            cache.pending.remove(position).ok_or_else(stale)?
        };
        if staged.created.elapsed() >= TTL {
            return Err(stale());
        }
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let key = &staged.receipt.key;
        if base(
            &tx,
            &req.id,
            key,
            &req.client,
            staged.base.as_deref(),
            staged.reverting,
        )? != staged.epoch
        {
            return Err(stale());
        }
        let rev = Uuid::new_v4().to_string();
        let spec = serde_json::to_string(staged.plugin.spec())?;
        tx.execute(
            "INSERT INTO assistant_plugins(project,name,revision,client,enabled,pause,spec)
            VALUES(?1,?2,?3,?4,1,0,?5)
            ON CONFLICT(project,name) DO UPDATE SET revision=excluded.revision,
                previous=assistant_plugins.spec,spec=excluded.spec,pause=0",
            params![req.id, key, rev, req.client, spec],
        )?;
        let info = read(&tx, &req.id, key)?.ok_or_else(stale)?.info;
        tx.commit()?;
        if let Ok(mut cache) = self.lock() {
            if let Some(old) = staged.base {
                cache.loaded.retain(|(r, _)| r != &old);
            }
            cache.put(rev, staged.plugin);
        }
        Ok(info)
    }
    fn run(&self, entry: Entry, input: PluginInput) -> Result<PluginResult> {
        let hit = self
            .lock()?
            .loaded
            .iter()
            .find(|(r, p)| *r == entry.info.revision && p.spec() == &entry.spec)
            .map(|(_, p)| p.clone());
        let plugin = if let Some(p) = hit {
            p
        } else {
            let plugin = self.build(entry.spec)?;
            self.lock()?.put(entry.info.revision, plugin.clone());
            plugin
        };
        let output = plugin.run(&input)?;
        check(
            std::iter::once(&output.value)
                .chain(&output.marks)
                .all(|n| n.unsigned_abs() <= 9_007_199_254_740_991),
            "插件输出超出界面可精确表示的整数范围。",
        )?;
        Ok(PluginResult {
            output,
            backend: plugin.backend(),
        })
    }
    fn change(&self, db: &mut Connection, req: PluginChange) -> Result<Vec<PluginInfo>> {
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let target = req.target;
        let mut info = current(&tx, &target)?.info;
        use PluginAction::*;
        match req.action {
            Enable => info.enabled = true,
            Disable => {
                info.enabled = false;
                info.pause = false;
            }
            OnPause => {
                check(info.enabled, "请先启用插件。")?;
                info.pause = true;
            }
            OffPause => info.pause = false,
            Connect => {
                let client = req
                    .client
                    .filter(|c| valid_id(c))
                    .ok_or_else(|| Fault::invalid("请先连接模型。"))?;
                info.client = client;
            }
            Disconnect => info.client.clear(),
            Remove => {
                tx.execute(
                    "DELETE FROM assistant_plugins WHERE project=?1 AND name=?2",
                    [&target.id, &target.key],
                )?;
                tx.execute(
                    "INSERT INTO assistant_plugin_epoch(project,revision) VALUES(?1,?2)
                    ON CONFLICT(project) DO UPDATE SET revision=excluded.revision",
                    params![target.id, Uuid::new_v4().to_string()],
                )?;
            }
        }
        let revision = Uuid::new_v4().to_string();
        if !matches!(req.action, Remove) {
            tx.execute("UPDATE assistant_plugins SET revision=?3,client=?4,enabled=?5,pause=?6 WHERE project=?1 AND name=?2",
                params![target.id,target.key,revision,info.client,info.enabled,info.pause])?;
        }
        let items = list(
            &tx,
            Id {
                id: target.id.clone(),
            },
        )?;
        tx.commit()?;
        if let Ok(mut cache) = self.lock() {
            cache
                .pending
                .retain(|c| c.book != target.id || c.receipt.key != target.key);
            if let Some(index) = cache.loaded.iter().position(|(r, _)| r == &target.revision)
                && let Some((_, plugin)) = cache.loaded.remove(index)
                && info.enabled
                && !matches!(req.action, Remove)
            {
                cache.put(revision, plugin);
            }
        }
        Ok(items)
    }
}

pub fn register(b: &mut Binder<'_>) -> Result<()> {
    // One cache per assembled workspace. Reload invalidates unpublished work.
    let workshop = Arc::new(Workshop::default());
    b.query("assistant.plugins", list)?;
    b.query("assistant.pluginSource", |db, target: PluginRef| {
        Ok(current(db, &target)?.spec)
    })?;
    let tester = workshop.clone();
    b.task("assistant.pluginTest", move |ctx, req: PluginTest| {
        let tx = ctx.db.transaction()?;
        let epoch = base(
            &tx,
            &req.id,
            &req.spec.id,
            &req.client,
            req.base.as_deref(),
            false,
        )?;
        tx.commit()?;
        let tester = tester.clone();
        Ok(move || tester.stage(req, epoch, false))
    })?;
    let publisher = workshop.clone();
    b.route("assistant.pluginPublish", move |ctx, req| {
        publisher.publish(&mut ctx.db, req)
    })?;
    let runner = workshop.clone();
    b.task("assistant.pluginRun", move |ctx, req: PluginCall| {
        let tx = ctx.db.transaction()?;
        let entry = current(&tx, &req.target)?;
        if !entry.info.enabled
            || (req.pause && !entry.info.pause)
            || req
                .client
                .as_ref()
                .is_some_and(|c| c.is_empty() || *c != entry.info.client)
        {
            return Err(stale());
        }
        tx.commit()?;
        let runner = runner.clone();
        Ok(move || runner.run(entry, req.input))
    })?;
    let revert = workshop.clone();
    b.task("assistant.pluginRevert", move |ctx, target: PluginRef| {
        let tx = ctx.db.transaction()?;
        let entry = current(&tx, &target)?;
        let spec: PluginSpec = serde_json::from_str(
            &entry
                .previous
                .ok_or_else(|| Fault::invalid("未保留上一版。"))?,
        )?;
        check(spec.id == target.key, "上一版与当前插件不匹配。")?;
        let epoch = base(
            &tx,
            &target.id,
            &target.key,
            &entry.info.client,
            Some(&target.revision),
            true,
        )?;
        tx.commit()?;
        let revert = revert.clone();
        Ok(move || {
            revert.stage(
                PluginTest {
                    id: target.id,
                    client: entry.info.client,
                    base: Some(target.revision),
                    spec,
                    test_only: None,
                },
                epoch,
                true,
            )
        })
    })?;
    b.route("assistant.pluginChange", move |ctx, req| {
        workshop.change(&mut ctx.db, req)
    })
}

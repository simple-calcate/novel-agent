//! Two-phase registration. The dependency graph is discarded after typed services
//! have been injected and each endpoint has been bound. Disk extensions are data only.
use crate::{
    Fault, Result,
    model::*,
    reducer::{short, valid_id},
};
use schemars::{JsonSchema, schema_for};
use semver::{Version, VersionReq};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    any::Any,
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    fs,
    path::Path,
    sync::Arc,
    time::Instant,
};

pub const API_VERSION: u32 = 1;
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Manifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub api: u32,
    pub requires: BTreeMap<String, String>,
    pub capabilities: BTreeSet<String>,
}
impl Manifest {
    pub fn new(id: &str, name: &str) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            version: "1.0.0".into(),
            api: API_VERSION,
            requires: BTreeMap::new(),
            capabilities: BTreeSet::new(),
        }
    }
    pub fn depends(mut self, id: &str, requirement: &str) -> Self {
        self.requires.insert(id.into(), requirement.into());
        self
    }
    pub fn asks(mut self, capability: &str) -> Self {
        self.capabilities.insert(capability.into());
        self
    }
}
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Resolved {
    #[serde(flatten)]
    pub manifest: Manifest,
    pub methods: Vec<String>,
    pub micros: u64,
}
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub api: u32,
    pub version: String,
    pub fingerprint: String,
    pub modules: Vec<Resolved>,
    pub contributions: Contributions,
    pub micros: u64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Extension {
    manifest: Manifest,
    contributions: Contributions,
}

type Setup = Box<dyn FnOnce(&mut Binder) -> Result<()> + Send>;
type Service = Arc<dyn Any + Send + Sync>;
type Handler = Box<dyn Fn(&mut Runtime, Value) -> Result<Value> + Send + Sync>;
pub(crate) struct Endpoint {
    pub run: Handler,
    pub schema: Value,
}

/// Trusted Rust modules can register handlers and supply one typed service per module.
/// An external JSON file cannot install a handler or issue database commands.
pub struct Module {
    manifest: Manifest,
    setup: Setup,
}
impl Module {
    pub fn new(
        meta: Manifest,
        setup: impl FnOnce(&mut Binder) -> Result<()> + Send + 'static,
    ) -> Self {
        Self {
            manifest: meta,
            setup: Box::new(setup),
        }
    }
}

pub struct Runtime {
    pub(crate) db: rusqlite::Connection,
    pub(crate) categories: BTreeSet<String>,
}
impl Runtime {
    pub fn project(&self, id: &str) -> Result<Project> {
        crate::store::open(&self.db, id)
    }
    pub fn read(&self, query: Read) -> Result<Body> {
        let tx = self.db.unchecked_transaction()?;
        let body = crate::store::read(&tx, query)?;
        tx.commit()?;
        Ok(body)
    }
}
pub struct Binder<'a> {
    meta: &'a Manifest,
    services: &'a mut BTreeMap<String, Service>,
    endpoints: &'a mut HashMap<String, Endpoint>,
    contributions: &'a mut ExtensionPoints,
    methods: Vec<String>,
}
impl Binder<'_> {
    // Bind built-in, multi-statement reads to one SQLite snapshot. A separate
    // application instance may write to a WAL database during this request.
    pub(crate) fn query<I, O>(
        &mut self,
        name: &str,
        handler: impl Fn(&rusqlite::Connection, I) -> Result<O> + Send + Sync + 'static,
    ) -> Result<()>
    where
        I: DeserializeOwned + JsonSchema + 'static,
        O: Serialize + JsonSchema + 'static,
    {
        self.route(name, move |ctx, input| {
            let tx = ctx.db.transaction()?;
            let out = handler(&tx, input)?;
            tx.commit()?;
            Ok(out)
        })
    }
    pub fn provide<T: Send + Sync + 'static>(&mut self, service: T) -> Result<()> {
        if self.services.contains_key(&self.meta.id) {
            return Err(Fault::plan(format!("{} 重复提供服务。", self.meta.id)));
        }
        self.services
            .insert(self.meta.id.clone(), Arc::new(service));
        Ok(())
    }
    pub fn resolve<T: Send + Sync + 'static>(&self, id: &str) -> Result<Arc<T>> {
        if !self.meta.requires.contains_key(id) {
            return Err(Fault::plan(format!("{} 没有声明依赖 {id}。", self.meta.id)));
        }
        self.services
            .get(id)
            .cloned()
            .and_then(|s| s.downcast::<T>().ok())
            .ok_or_else(|| Fault::plan(format!("{} 无法获得 {id} 的指定服务类型。", self.meta.id)))
    }
    fn capability(&self, id: &str) -> Result<()> {
        if !self.meta.capabilities.contains(id) {
            return Err(Fault::plan(format!("{} 没有声明能力 {id}。", self.meta.id)));
        }
        Ok(())
    }
    pub fn route<I, O>(
        &mut self,
        name: &str,
        handler: impl Fn(&mut Runtime, I) -> Result<O> + Send + Sync + 'static,
    ) -> Result<()>
    where
        I: DeserializeOwned + JsonSchema + 'static,
        O: Serialize + JsonSchema + 'static,
    {
        self.capability("api.register")?;
        if !valid_id(name) || name.starts_with("system.") || self.endpoints.contains_key(name) {
            return Err(Fault::plan(format!(
                "{} 的接口 {name} 重复、保留或无效。",
                self.meta.id
            )));
        }
        let schema = json!({"module":self.meta.id,"params":schema_for!(I),"result":schema_for!(O)});
        let run = Box::new(move |runtime: &mut Runtime, raw: Value| {
            let req: I = serde_json::from_value(raw)
                .map_err(|e| Fault::invalid(format!("参数不符合接口定义（{e}）")))?;
            Ok(serde_json::to_value(handler(runtime, req)?)?)
        });
        self.endpoints.insert(name.into(), Endpoint { run, schema });
        self.methods.push(name.into());
        Ok(())
    }
    pub fn contribute(&mut self, c: Contributions) -> Result<()> {
        if !c.cards.is_empty() {
            self.capability("cards.contribute")?;
        }
        if !c.snippets.is_empty() {
            self.capability("snippets.contribute")?;
        }
        self.contributions.add(c)
    }
}

// Keep uniqueness indexes only during assembly. Stage a whole contribution
// before publishing it, even when a module handles a registration error.
#[derive(Default)]
struct ExtensionPoints {
    cards: Vec<CardGroup>,
    snippets: Vec<Snippet>,
    card_ids: HashSet<String>,
    titles: HashSet<String>,
}
impl ExtensionPoints {
    fn add(&mut self, c: Contributions) -> Result<()> {
        let mut new_cards = HashSet::new();
        let mut new_titles = HashSet::new();
        for group in &c.cards {
            if !valid_id(&group.id)
                || !short(&group.label, 16)
                || group.prompt.len() > 1024
                || self.card_ids.contains(&group.id)
                || !new_cards.insert(group.id.clone())
            {
                return Err(Fault::plan(format!("卡片类型 {} 无效或重复。", group.id)));
            }
        }
        for s in &c.snippets {
            if !short(&s.title, 60)
                || s.body.is_empty()
                || s.body.len() > 64_000
                || s.body.contains(['\0', '\r'])
                || self.titles.contains(&s.title)
                || !new_titles.insert(s.title.clone())
            {
                return Err(Fault::plan(format!("模板 {} 无效或重名。", s.title)));
            }
        }
        self.card_ids.extend(new_cards);
        self.titles.extend(new_titles);
        self.cards.extend(c.cards);
        self.snippets.extend(c.snippets);
        Ok(())
    }
}
pub struct Plan {
    report: Report,
    pub(crate) endpoints: HashMap<String, Endpoint>,
}
impl Plan {
    pub fn report(&self) -> &Report {
        &self.report
    }
    pub fn schemas(&self) -> Value {
        let methods: BTreeMap<_, _> = self
            .endpoints
            .iter()
            .map(|(name, ep)| (name, &ep.schema))
            .collect();
        json!({"api":API_VERSION,"methods":methods})
    }
}

struct Pending {
    module: Module,
    version: Version,
    remaining: usize,
}

// Every blocked node has a blocked dependency. Following the first such edge
// must revisit a node. Discard the path leading up to the actual cycle.
fn dependency_cycle<'a>(pending: &'a BTreeMap<String, Pending>, mut id: &'a str) -> Fault {
    let mut path = Vec::new();
    let mut seen = HashMap::new();
    loop {
        if let Some(start) = seen.insert(id, path.len()) {
            path.push(id);
            return Fault::plan(format!("存在循环依赖，{}。", path[start..].join(" → ")));
        }
        path.push(id);
        id = pending[id]
            .module
            .manifest
            .requires
            .keys()
            .find(|dependency| pending.contains_key(*dependency))
            .expect("blocked module has an unresolved dependency");
    }
}

#[derive(Default)]
pub struct Registry {
    entries: Vec<(Module, BTreeSet<String>)>,
}
impl Registry {
    pub fn register(&mut self, module: Module, grants: &[&str]) -> &mut Self {
        self.entries
            .push((module, grants.iter().map(|s| String::from(*s)).collect()));
        self
    }
    pub fn load(&mut self, dir: &Path) -> Result<()> {
        if !dir.try_exists()? {
            return Ok(());
        }
        let mut files = fs::read_dir(dir)?
            .map(|e| e.map(|x| x.path()))
            .collect::<std::io::Result<Vec<_>>>()?;
        files.sort();
        let mut staged = Self::default();
        for path in files
            .into_iter()
            .filter(|p| p.extension().is_some_and(|e| e == "json"))
        {
            let meta = fs::symlink_metadata(&path)?;
            if !meta.is_file() || meta.len() > 256 * 1024 {
                return Err(Fault::plan(format!(
                    "扩展 {} 不是普通文件或超过 256 KiB。",
                    path.display()
                )));
            }
            let ext: Extension = serde_json::from_slice(&fs::read(&path)?)
                .map_err(|e| Fault::plan(format!("无法读取扩展 {}（{e}）", path.display())))?;
            if !ext.manifest.id.starts_with("ext.") || ext.manifest.id.len() == 4 {
                return Err(Fault::plan("外部扩展必须使用 ext. 前缀。"));
            }
            staged.register(
                Module::new(ext.manifest, move |b| b.contribute(ext.contributions)),
                &["cards.contribute", "snippets.contribute"],
            );
        }
        self.entries.extend(staged.entries);
        Ok(())
    }

    fn resolve(self) -> Result<Vec<Module>> {
        let mut pending = BTreeMap::new();
        for (module, grants) in self.entries {
            let m = &module.manifest;
            if !valid_id(&m.id) || !short(&m.name, 60) || m.api != API_VERSION {
                return Err(Fault::plan(format!(
                    "模块 {} 的标识、名称或 API 不兼容。",
                    m.id
                )));
            }
            if let Some(cap) = m.capabilities.difference(&grants).next() {
                return Err(Fault::plan(format!("模块 {} 未获授权使用 {cap}。", m.id)));
            }
            let v = Version::parse(&m.version)
                .map_err(|_| Fault::plan(format!("{} 的版本号无效。", m.id)))?;
            if pending.contains_key(&m.id) {
                return Err(Fault::plan(format!("重复模块 {}。", m.id)));
            }
            pending.insert(
                m.id.clone(),
                Pending {
                    version: v,
                    remaining: m.requires.len(),
                    module,
                },
            );
        }
        let mut dependents: HashMap<String, Vec<String>> = HashMap::new();
        let mut ready = BTreeSet::new();
        for node in pending.values() {
            let m = &node.module.manifest;
            if node.remaining == 0 {
                ready.insert(m.id.clone());
            }
            for (id, req) in &m.requires {
                let v = &pending
                    .get(id)
                    .ok_or_else(|| Fault::plan(format!("{} 缺少依赖 {id}。", m.id)))?
                    .version;
                if !VersionReq::parse(req).is_ok_and(|r| r.matches(v)) {
                    return Err(Fault::plan(format!(
                        "{} 需要 {id} {req}，已安装 {v}。",
                        m.id
                    )));
                }
                dependents.entry(id.clone()).or_default().push(m.id.clone());
            }
        }
        // Process every edge once. Newly ready modules compete with existing
        // ones in the same lexicographic order, independent of registration.
        let mut order = Vec::with_capacity(pending.len());
        while let Some(id) = ready.pop_first() {
            let node = pending.remove(&id).expect("ready module");
            order.push(node.module);
            for child in dependents.remove(&id).unwrap_or_default() {
                let node = pending.get_mut(&child).expect("dependent module");
                node.remaining -= 1;
                if node.remaining == 0 {
                    ready.insert(child);
                }
            }
        }
        if let Some((id, _)) = pending.first_key_value() {
            return Err(dependency_cycle(&pending, id));
        }
        Ok(order)
    }

    pub fn compile(self) -> Result<Plan> {
        let start = Instant::now();
        let order = self.resolve()?;
        let mut modules = Vec::with_capacity(order.len());
        let mut services = BTreeMap::new();
        let mut endpoints = HashMap::new();
        let mut contributions = ExtensionPoints::default();
        for module in order {
            let begin = Instant::now();
            let mut binder = Binder {
                meta: &module.manifest,
                services: &mut services,
                endpoints: &mut endpoints,
                contributions: &mut contributions,
                methods: vec![],
            };
            (module.setup)(&mut binder)?;
            let methods = binder.methods;
            modules.push(Resolved {
                manifest: module.manifest,
                methods,
                micros: begin.elapsed().as_micros() as u64,
            });
        }
        let contributions = Contributions {
            cards: contributions.cards,
            snippets: contributions.snippets,
        };
        let contract: Vec<_> = modules.iter().map(|m| (&m.manifest, &m.methods)).collect();
        let schemas: BTreeMap<_, _> = endpoints
            .iter()
            .map(|(name, ep)| (name, &ep.schema))
            .collect();
        // serde_json's map implementation can vary with Cargo features pulled
        // in by desktop and web hosts. Canonicalize object order in both.
        let mut canonical = serde_json::to_value((contract, &contributions, schemas))?;
        canonical.sort_all_objects();
        let fingerprint = format!("{:x}", Sha256::digest(serde_json::to_vec(&canonical)?));
        let report = Report {
            api: API_VERSION,
            version: env!("CARGO_PKG_VERSION").into(),
            modules,
            contributions,
            fingerprint,
            micros: start.elapsed().as_micros() as u64,
        };
        Ok(Plan { report, endpoints })
    }
}

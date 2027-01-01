//! Host-specific assembly policy. Keel owns the graph, services, contracts and dispatch.
//! SQLite, writing contributions and the data-only extension directory stay here.
use crate::{Fault, Result, model::*, reducer::short};
pub use keel_runtime::{API_VERSION, Manifest, Resolved};
use keel_runtime::{
    rpc::{Api, Extensions, Router},
    valid_id,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::{
    collections::{BTreeMap, BTreeSet, HashSet},
    fs,
    io::Read as _,
    path::Path,
};

pub type Target = Router<Runtime, Fault, ExtensionPoints>;
pub type Module = keel_runtime::Module<Target>;
pub type Binder<'a> = keel_runtime::Binder<'a, Target>;
pub type Plan = Api<Runtime, Fault, Contributions>;
pub type Report = keel_runtime::rpc::Report<Contributions>;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Extension {
    manifest: Manifest,
    contributions: Contributions,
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
pub(crate) trait Query {
    fn query<I, O>(
        &mut self,
        name: &str,
        handler: impl Fn(&rusqlite::Connection, I) -> Result<O> + Send + Sync + 'static,
    ) -> Result<()>
    where
        I: DeserializeOwned + JsonSchema + 'static,
        O: Serialize + JsonSchema + 'static;
}
impl Query for Binder<'_> {
    // Bind built-in, multi-statement reads to one SQLite snapshot. A separate
    // application instance may write to a WAL database during this request.
    fn query<I, O>(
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
}
// Keep uniqueness indexes only during assembly. Stage a whole contribution
// before publishing it, even when a module handles a registration error.
#[derive(Default)]
pub struct ExtensionPoints {
    cards: Vec<CardGroup>,
    snippets: Vec<Snippet>,
    card_ids: HashSet<String>,
    titles: HashSet<String>,
}
impl Extensions<Fault> for ExtensionPoints {
    const VERSION: &'static str = env!("CARGO_PKG_VERSION");
    type Data = Contributions;

    fn finish(self) -> Contributions {
        Contributions {
            cards: self.cards,
            snippets: self.snippets,
        }
    }

    fn add(&mut self, owner: &Manifest, c: Contributions) -> Result<()> {
        if !c.cards.is_empty() {
            owner.require("cards.contribute")?;
        }
        if !c.snippets.is_empty() {
            owner.require("snippets.contribute")?;
        }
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
#[derive(Default)]
pub struct Registry(keel_runtime::Registry<Target>);
impl Registry {
    pub fn register(&mut self, module: Module, grants: &[&str]) -> &mut Self {
        self.0.register(module, grants);
        self
    }
    pub fn replace(&mut self, module: Module) -> Result<()> {
        self.0.replace(module)
    }
    pub fn compile(self) -> Result<Plan> {
        self.0.compile()
    }
    pub fn compile_profile(self, path: &Path) -> Result<Plan> {
        let selection: Selection = read_json(path)?;
        self.compile_selected(selection.0)
    }
    pub fn compile_selected(self, choices: BTreeMap<String, String>) -> Result<Plan> {
        self.0.compile_selected(choices)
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
            let ext: Extension = read_json(&path)?;
            if !ext.manifest.id.starts_with("ext.") || ext.manifest.id.len() == 4 {
                return Err(Fault::plan("外部扩展必须使用 ext. 前缀。"));
            }
            staged.register(
                Module::new(ext.manifest, move |b| b.contribute(ext.contributions)),
                &["cards.contribute", "snippets.contribute"],
            );
        }
        self.0.extend(staged.0);
        Ok(())
    }
}

pub(crate) fn profile(path: &Path) -> Result<Option<BTreeMap<String, String>>> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(Some(read_json::<Selection>(path)?.0)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

fn read_json<T: DeserializeOwned>(path: &Path) -> Result<T> {
    const LIMIT: u64 = 256 * 1024;
    let label = path.file_name().unwrap_or_default().to_string_lossy();
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_file() || meta.len() > LIMIT {
        return Err(Fault::plan(format!(
            "扩展 {label} 不是普通文件或超过 256 KiB。"
        )));
    }
    // Bound the read even if an editor grows a file after metadata().
    let mut data = Vec::with_capacity(meta.len() as usize);
    fs::File::open(path)?
        .take(LIMIT + 1)
        .read_to_end(&mut data)?;
    if data.len() as u64 > LIMIT {
        return Err(Fault::plan(format!("扩展 {label} 超过 256 KiB。")));
    }
    serde_json::from_slice(&data).map_err(|e| Fault::plan(format!("无法读取扩展 {label}（{e}）")))
}

// Never let a duplicate JSON key silently replace a previous selection.
struct Selection(BTreeMap<String, String>);
impl<'de> Deserialize<'de> for Selection {
    fn deserialize<D: serde::Deserializer<'de>>(input: D) -> std::result::Result<Self, D::Error> {
        struct Choices;
        impl<'de> serde::de::Visitor<'de> for Choices {
            type Value = Selection;
            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("模块名到实现名的映射")
            }
            fn visit_map<M: serde::de::MapAccess<'de>>(
                self,
                mut map: M,
            ) -> std::result::Result<Selection, M::Error> {
                let mut choices = BTreeMap::new();
                while let Some((name, variant)) = map.next_entry::<String, String>()? {
                    if !valid_id(&name)
                        || !valid_id(&variant)
                        || choices.insert(name, variant).is_some()
                    {
                        return Err(serde::de::Error::custom("模块选择无效或重复。"));
                    }
                }
                Ok(Selection(choices))
            }
        }
        input.deserialize_map(Choices)
    }
}

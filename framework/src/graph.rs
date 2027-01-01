use crate::{API_VERSION, Error, Kind, valid_id};
use semver::{Version, VersionReq};
#[cfg(feature = "rpc")]
use serde::{Deserialize, Serialize};
use std::{
    any::{Any, TypeId},
    collections::{BTreeMap, BTreeSet, HashMap, hash_map::Entry},
    sync::Arc,
    time::Instant,
};

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(
    feature = "rpc",
    derive(Serialize, Deserialize),
    serde(deny_unknown_fields, rename_all = "camelCase")
)]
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
    pub fn require(&self, capability: &str) -> crate::Result<()> {
        if !self.capabilities.contains(capability) {
            return Err(Error::new(
                Kind::Permission,
                format!("{} 没有声明能力 {capability}。", self.id),
            ));
        }
        Ok(())
    }
}

#[derive(Clone, Debug)]
#[cfg_attr(feature = "rpc", derive(Serialize))]
pub struct Resolved {
    #[cfg_attr(feature = "rpc", serde(flatten))]
    pub manifest: Manifest,
    #[cfg_attr(feature = "rpc", serde(skip_serializing_if = "Option::is_none"))]
    pub variant: Option<String>,
    /// Sorted alternatives. The default implementation is always available.
    #[cfg_attr(feature = "rpc", serde(skip_serializing_if = "Vec::is_empty"))]
    pub variants: Vec<String>,
    pub methods: Vec<String>,
    pub micros: u64,
}

/// A host-defined assembly target. Build a private staging area, then freeze
/// it into an immutable program. No setup runs before graph validation.
pub trait Assembly: Default + Sized {
    type Output;
    type Error: From<Error>;
    fn finish(self, modules: Vec<Resolved>, started: Instant) -> Result<Self::Output, Self::Error>;
}

type Setup<A> = Box<dyn FnOnce(&mut Binder<A>) -> Result<(), <A as Assembly>::Error> + Send>;
type Services = HashMap<String, HashMap<TypeId, Arc<dyn Any + Send + Sync>>>;

/// A linked module. Installers are trusted code. Keep them side-effect-free:
/// rejecting a later install discards the staged result, not external I/O.
pub struct Module<A: Assembly> {
    manifest: Manifest,
    setup: Setup<A>,
    variants: Vec<(String, Setup<A>)>,
}
impl<A: Assembly> Module<A> {
    pub fn new(
        meta: Manifest,
        setup: impl FnOnce(&mut Binder<A>) -> Result<(), A::Error> + Send + 'static,
    ) -> Self {
        Self {
            manifest: meta,
            setup: Box::new(setup),
            variants: Vec::new(),
        }
    }
    /// Offer another precompiled installer with the same declared identity,
    /// version, dependencies and grants. No variant code executes on selection.
    pub fn variant(
        mut self,
        key: &str,
        setup: impl FnOnce(&mut Binder<A>) -> Result<(), A::Error> + Send + 'static,
    ) -> Self {
        self.variants.push((key.into(), Box::new(setup)));
        self
    }
    fn select(&mut self, choice: Option<&String>) -> crate::Result<()> {
        if choice.is_none() && self.variants.is_empty() {
            return Ok(());
        }
        let id = &self.manifest.id;
        self.variants.sort_unstable_by(|a, b| a.0.cmp(&b.0));
        let mut previous = None;
        for (key, _) in &self.variants {
            if !valid_id(key) || previous == Some(key) {
                return Err(Error::new(
                    Kind::Manifest,
                    format!("{id} 的实现标识 {key} 无效或重复。"),
                ));
            }
            previous = Some(key);
        }
        if let Some(key) = choice {
            let index = self
                .variants
                .binary_search_by(|v| v.0.cmp(key))
                .map_err(|_| Error::new(Kind::Binding, format!("{id} 没有提供 {key} 实现。")))?;
            std::mem::swap(&mut self.setup, &mut self.variants[index].1);
        }
        Ok(())
    }
}

/// Exists only during installation. Services are keyed by provider and
/// concrete type. Newtypes can distinguish two services of the same shape.
pub struct Binder<'a, A: Assembly> {
    pub(crate) meta: &'a Manifest,
    services: &'a mut Services,
    pub(crate) target: &'a mut A,
    pub(crate) methods: Vec<String>,
}
impl<A: Assembly> Binder<'_, A> {
    pub fn manifest(&self) -> &Manifest {
        self.meta
    }
    pub fn provide<T: Send + Sync + 'static>(&mut self, service: T) -> Result<(), A::Error> {
        let provider = self.services.entry(self.meta.id.clone()).or_default();
        match provider.entry(TypeId::of::<T>()) {
            Entry::Vacant(entry) => {
                entry.insert(Arc::new(service));
                Ok(())
            }
            Entry::Occupied(_) => {
                Err(Error::new(Kind::Service, format!("{} 重复提供服务。", self.meta.id)).into())
            }
        }
    }
    pub fn resolve<T: Send + Sync + 'static>(&self, id: &str) -> Result<Arc<T>, A::Error> {
        if !self.meta.requires.contains_key(id) {
            return Err(Error::new(
                Kind::Dependency,
                format!("{} 没有声明依赖 {id}。", self.meta.id),
            )
            .into());
        }
        self.services
            .get(id)
            .and_then(|store| store.get(&TypeId::of::<T>()))
            .cloned()
            .and_then(|s| s.downcast::<T>().ok())
            .ok_or_else(|| {
                Error::new(
                    Kind::Service,
                    format!("{} 无法获得 {id} 的指定服务类型。", self.meta.id),
                )
                .into()
            })
    }
    /// Mount a custom host contribution. Check the requested capability and
    /// record the export only after accepted. The host validates its payload.
    pub fn bind(
        &mut self,
        capability: &str,
        name: &str,
        install: impl FnOnce(&mut A, &Manifest) -> Result<(), A::Error>,
    ) -> Result<(), A::Error> {
        self.meta.require(capability)?;
        if !valid_id(name) {
            return Err(Error::new(
                Kind::Binding,
                format!("{} 的接口 {name} 无效。", self.meta.id),
            )
            .into());
        }
        install(self.target, self.meta)?;
        self.methods.push(name.into());
        Ok(())
    }
}

pub struct Registry<A: Assembly> {
    entries: Vec<(Module<A>, BTreeSet<String>)>,
}
impl<A: Assembly> Default for Registry<A> {
    fn default() -> Self {
        Self {
            entries: Vec::new(),
        }
    }
}
impl<A: Assembly> Registry<A> {
    pub fn register(&mut self, module: Module<A>, grants: &[&str]) -> &mut Self {
        self.entries
            .push((module, grants.iter().map(|s| String::from(*s)).collect()));
        self
    }
    pub fn add(
        &mut self,
        manifest: Manifest,
        grants: &[&str],
        setup: impl FnOnce(&mut Binder<A>) -> Result<(), A::Error> + Send + 'static,
    ) -> &mut Self {
        self.register(Module::new(manifest, setup), grants)
    }
    /// Replace a linked installer by ID. Preserve the host's original grants.
    /// The entire new graph still has to pass compile(), including dependents.
    pub fn replace(&mut self, next: Module<A>) -> Result<(), A::Error> {
        let id = &next.manifest.id;
        let mut matches = self
            .entries
            .iter_mut()
            .filter(|(m, _)| m.manifest.id == *id);
        let Some((slot, _)) = matches.next() else {
            return Err(Error::new(Kind::Dependency, format!("找不到要替换的模块 {id}。")).into());
        };
        if matches.next().is_some() {
            return Err(Error::new(Kind::Duplicate, format!("重复模块 {id}。")).into());
        }
        *slot = next;
        Ok(())
    }
    pub fn extend(&mut self, staged: Self) {
        self.entries.extend(staged.entries);
    }

    pub fn compile(self) -> Result<A::Output, A::Error> {
        self.compile_selected(BTreeMap::new())
    }
    /// Choose trusted linked variants by module ID. Unknown choices fail the
    /// entire graph before any initializer, with no fallback to another module.
    pub fn compile_selected(
        self,
        mut choices: BTreeMap<String, String>,
    ) -> Result<A::Output, A::Error> {
        let start = Instant::now();
        let order = self.resolve(&choices)?;
        let mut modules = Vec::with_capacity(order.len());
        let mut services = Services::new();
        let mut target = A::default();
        for module in order {
            let begin = Instant::now();
            let mut binder = Binder {
                meta: &module.manifest,
                services: &mut services,
                target: &mut target,
                methods: vec![],
            };
            (module.setup)(&mut binder)?;
            let methods = binder.methods;
            modules.push(Resolved {
                variant: choices.remove(&module.manifest.id),
                variants: module.variants.into_iter().map(|v| v.0).collect(),
                manifest: module.manifest,
                methods,
                micros: begin.elapsed().as_micros() as u64,
            });
        }
        target.finish(modules, start)
    }

    fn resolve(self, choices: &BTreeMap<String, String>) -> crate::Result<Vec<Module<A>>> {
        let mut pending = BTreeMap::new();
        for (mut module, grants) in self.entries {
            module.select(choices.get(&module.manifest.id))?;
            let m = &module.manifest;
            if !valid_id(&m.id)
                || m.name.trim().is_empty()
                || m.name.contains(['\n', '\r', '\0'])
                || m.name.chars().count() > 60
                || m.api != API_VERSION
                || m.capabilities.iter().any(|cap| !valid_id(cap))
            {
                return Err(Error::new(
                    Kind::Manifest,
                    format!("模块 {} 的标识、名称、能力或 API 不兼容。", m.id),
                ));
            }
            if let Some(cap) = m.capabilities.difference(&grants).next() {
                return Err(Error::new(
                    Kind::Permission,
                    format!("模块 {} 未获授权使用 {cap}。", m.id),
                ));
            }
            let version = Version::parse(&m.version)
                .map_err(|_| Error::new(Kind::Version, format!("{} 的版本号无效。", m.id)))?;
            if pending.contains_key(&m.id) {
                return Err(Error::new(Kind::Duplicate, format!("重复模块 {}。", m.id)));
            }
            pending.insert(
                m.id.clone(),
                Pending {
                    version,
                    remaining: m.requires.len(),
                    module,
                },
            );
        }
        if let Some(id) = choices.keys().find(|id| !pending.contains_key(*id)) {
            return Err(Error::new(
                Kind::Dependency,
                format!("实现选择指向了未知模块 {id}。"),
            ));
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
                    .ok_or_else(|| {
                        Error::new(Kind::Dependency, format!("{} 缺少依赖 {id}。", m.id))
                    })?
                    .version;
                if !VersionReq::parse(req).is_ok_and(|r| r.matches(v)) {
                    return Err(Error::new(
                        Kind::Version,
                        format!("{} 需要 {id} {req}，已安装 {v}。", m.id),
                    ));
                }
                dependents.entry(id.clone()).or_default().push(m.id.clone());
            }
        }
        // One visit per edge. Newly ready modules immediately compete with
        // previously ready modules, independent of registration order.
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
}

struct Pending<A: Assembly> {
    module: Module<A>,
    version: Version,
    remaining: usize,
}

// Every blocked node has a blocked dependency. Follow edges iteratively to
// avoid stack overflow. Report the cycle, excluding nodes leading to it.
fn dependency_cycle<'a, A: Assembly>(
    pending: &'a BTreeMap<String, Pending<A>>,
    mut id: &'a str,
) -> Error {
    let mut path = Vec::new();
    let mut seen = HashMap::new();
    loop {
        if let Some(start) = seen.insert(id, path.len()) {
            path.push(id);
            return Error::new(
                Kind::Cycle,
                format!("存在循环依赖，{}。", path[start..].join(" → ")),
            );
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

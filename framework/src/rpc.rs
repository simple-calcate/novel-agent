//! Optional typed RPC target. One registration produces a native function,
//! an adapter for JSON transports and a canonical interface description.
//! Hosts own their error type, mutable state and contribution policy.
mod handler;

use crate::{API_VERSION, Assembly, Binder, Error, Kind, Manifest, Resolved};
pub use handler::{Deferred, Input, Native};
use handler::{Endpoint, Handler, format_error};
use schemars::{JsonSchema, schema_for};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    any::{Any, TypeId},
    collections::{BTreeMap, HashMap},
    sync::Arc,
    time::Instant,
};

/// Contributions are host-defined data. Validate all capabilities and check
/// for collisions before mutating the staging area.
pub trait Extensions<E>: Default {
    const VERSION: &'static str;
    type Data: Serialize;
    fn add(&mut self, owner: &Manifest, data: Self::Data) -> Result<(), E>;
    fn finish(self) -> Self::Data;
}

impl<E> Extensions<E> for () {
    const VERSION: &'static str = env!("CARGO_PKG_VERSION");
    type Data = ();
    fn add(&mut self, _: &Manifest, _: ()) -> Result<(), E> {
        Ok(())
    }
    fn finish(self) {}
}

#[derive(Serialize, Clone)]
pub struct Report<C> {
    pub api: u32,
    pub version: String,
    pub fingerprint: String,
    pub modules: Vec<Resolved>,
    pub contributions: C,
    pub micros: u64,
}

// Field order matches the canonical key order. Large subtrees can be
// serialized by reference and shared between routes using the same DTO.
#[derive(Serialize)]
struct Contract {
    module: String,
    params: Arc<Value>,
    result: Arc<Value>,
}

type Routes<S, E> = HashMap<String, Box<dyn Endpoint<S, E>>>;
type Contracts = BTreeMap<String, Contract>;

pub struct Router<S, E = Error, X = ()> {
    extensions: X,
    routes: Routes<S, E>,
    contracts: Contracts,
    types: HashMap<TypeId, Arc<Value>>,
}
impl<S, E, X: Default> Default for Router<S, E, X> {
    fn default() -> Self {
        Self {
            extensions: X::default(),
            routes: HashMap::new(),
            contracts: BTreeMap::new(),
            types: HashMap::new(),
        }
    }
}
impl<S, E, X> Router<S, E, X> {
    fn schema<T: JsonSchema + 'static>(&mut self) -> Arc<Value> {
        self.types
            .entry(TypeId::of::<T>())
            .or_insert_with(|| {
                let mut schema = schema_for!(T).to_value();
                schema.sort_all_objects();
                Arc::new(schema)
            })
            .clone()
    }
}

impl<S: 'static, E: From<Error> + 'static, X: Extensions<E>> Binder<'_, Router<S, E, X>> {
    pub fn route<I, O>(
        &mut self,
        name: &str,
        handler: impl Fn(&mut S, I) -> Result<O, E> + Send + Sync + 'static,
    ) -> Result<(), E>
    where
        I: DeserializeOwned + JsonSchema + 'static,
        O: Serialize + JsonSchema + 'static,
    {
        self.register_handler(name, Handler(Box::new(handler), None))
    }

    /// Snapshot inputs under the host lock. The returned, owned calculation
    /// may then run after unlocking. Native and synchronous callers still
    /// receive exactly the same typed result.
    pub fn task<I, O, J>(
        &mut self,
        name: &str,
        prepare: impl Fn(&mut S, I) -> Result<J, E> + Send + Sync + 'static,
    ) -> Result<(), E>
    where
        I: DeserializeOwned + JsonSchema + 'static,
        O: Serialize + JsonSchema + 'static,
        J: FnOnce() -> Result<O, E> + Send + 'static,
    {
        let sync = Arc::new(prepare);
        let start = sync.clone();
        self.register_handler(
            name,
            Handler(
                Box::new(move |s, input| sync(s, input)?()),
                Some(Box::new(move |s, input| {
                    let job = start(s, input)?;
                    Ok(Box::new(move |out| handler::append(out, job()?)))
                })),
            ),
        )
    }

    fn register_handler<I, O>(&mut self, name: &str, entry: Handler<S, E, I, O>) -> Result<(), E>
    where
        I: DeserializeOwned + JsonSchema + 'static,
        O: Serialize + JsonSchema + 'static,
    {
        self.bind("api.register", name, |target, meta| {
            if name.starts_with("system.") || target.routes.contains_key(name) {
                return Err(Error::new(
                    Kind::Binding,
                    format!("{} 的接口 {name} 重复或保留。", meta.id),
                )
                .into());
            }
            let contract = Contract {
                module: meta.id.clone(),
                params: target.schema::<I>(),
                result: target.schema::<O>(),
            };
            target.routes.insert(name.into(), Box::new(entry));
            target.contracts.insert(name.into(), contract);
            Ok(())
        })
    }

    pub fn contribute(&mut self, data: X::Data) -> Result<(), E> {
        self.target.extensions.add(self.meta, data)
    }
}

fn canonical(data: impl Serialize) -> crate::Result<Value> {
    let mut value = serde_json::to_value(data).map_err(format_error)?;
    value.sort_all_objects();
    Ok(value)
}

impl<S: 'static, E: From<Error> + 'static, X: Extensions<E>> Assembly for Router<S, E, X> {
    type Output = Api<S, E, X::Data>;
    type Error = E;
    fn finish(self, modules: Vec<Resolved>, started: Instant) -> Result<Self::Output, E> {
        let contributions = self.extensions.finish();
        let bindings = modules
            .iter()
            .map(|m| (&m.manifest, &m.methods))
            .collect::<Vec<_>>();
        // Hash the canonical tuple. Do not hash timing, registration order,
        // implementation addresses, hash table order or host serde features.
        let canonical = (
            canonical(bindings)?,
            canonical(&contributions)?,
            &self.contracts,
        );
        // Keep v1 fingerprints stable for applications with no overrides.
        let variants: BTreeMap<_, _> = modules
            .iter()
            .filter_map(|m| m.variant.as_ref().map(|v| (&m.manifest.id, v)))
            .collect();
        let bytes = if variants.is_empty() {
            serde_json::to_vec(&canonical)
        } else {
            serde_json::to_vec(&(canonical, variants))
        }
        .map_err(format_error)?;
        let fingerprint = format!("{:x}", Sha256::digest(&bytes));
        let report = Report {
            api: API_VERSION,
            version: X::VERSION.into(),
            modules,
            contributions,
            fingerprint,
            micros: started.elapsed().as_micros() as u64,
        };
        Ok(Api {
            report,
            routes: self.routes,
            contracts: self.contracts,
        })
    }
}

/// The graph, service registry and type cache are gone after assembly.
/// Only the handlers and their read-only metadata survive.
pub struct Api<S, E = Error, C = ()> {
    report: Report<C>,
    routes: Routes<S, E>,
    contracts: Contracts,
}
impl<S: 'static, E: From<Error> + 'static, C> Api<S, E, C> {
    pub fn report(&self) -> &Report<C> {
        &self.report
    }
    /// A running client can tolerate a different provider, but not changes
    /// to its method names, request shapes or response shapes.
    pub fn same_interface(&self, other: &Self) -> bool {
        self.contracts.len() == other.contracts.len()
            && self
                .contracts
                .iter()
                .zip(&other.contracts)
                .all(|((name, a), (other_name, b))| {
                    name == other_name && a.params == b.params && a.result == b.result
                })
    }
    pub fn schemas(&self) -> Value {
        json!({"api":API_VERSION, "methods":self.contracts})
    }
    fn endpoint(&self, method: &str) -> Result<&dyn Endpoint<S, E>, E> {
        self.routes
            .get(method)
            .map(Box::as_ref)
            .ok_or_else(|| Error::new(Kind::Method, "当前装配计划没有这个接口。").into())
    }

    pub fn native<I: 'static, O: 'static>(&self, method: &str) -> Result<&Native<S, E, I, O>, E> {
        let erased: &dyn Any = self.endpoint(method)?;
        let handler = erased
            .downcast_ref::<Handler<S, E, I, O>>()
            .ok_or_else(|| {
                Error::new(
                    Kind::Binding,
                    format!("接口 {method} 的输入或输出类型不匹配。"),
                )
            })?;
        Ok(&*handler.0)
    }

    pub fn call(&self, state: &mut S, method: &str, input: Value) -> Result<Value, E> {
        self.endpoint(method)?.call(state, Input::Value(input))
    }

    /// Ordinary endpoints append immediately. Tasks return an owned job
    /// which the host must run once, outside its critical section.
    pub fn start(
        &self,
        state: &mut S,
        method: &str,
        input: Input<'_>,
        out: &mut Vec<u8>,
    ) -> Result<Option<Deferred<E>>, E> {
        self.endpoint(method)?.start(state, input, out)
    }

    /// Append just the encoded result; the host supplies framing, if any.
    /// On failure the buffer stays unchanged. Handler effects are host-owned.
    pub fn encode(
        &self,
        state: &mut S,
        method: &str,
        input: Input<'_>,
        out: &mut Vec<u8>,
    ) -> Result<(), E> {
        self.endpoint(method)?.encode(state, input, out)
    }
}

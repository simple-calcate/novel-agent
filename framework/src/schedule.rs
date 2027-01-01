//! In-process execution for fixed ticks, rendering or batch data transforms.
//! A step processes a whole world/batch, never one indirect call per entity.
use crate::{Assembly, Binder, Error, Kind, Resolved, Result};
use std::{
    collections::{BTreeMap, HashSet},
    ops::Range,
    time::Instant,
};

type System<W> = Box<dyn Fn(&mut W) + Send + Sync>;

/// An ordered key (often a small enum) gives phases explicit priority.
/// Within one phase dependency order is preserved, then each module's
/// installation order. World data may be thread-local.
pub struct Pipeline<W, P = u16> {
    phases: BTreeMap<P, Vec<(String, System<W>)>>,
    names: HashSet<String>,
}

impl<W, P> Default for Pipeline<W, P> {
    fn default() -> Self {
        Self {
            phases: BTreeMap::new(),
            names: HashSet::new(),
        }
    }
}

impl<W, P: Ord> Binder<'_, Pipeline<W, P>> {
    pub fn system(
        &mut self,
        phase: P,
        name: &str,
        step: impl Fn(&mut W) + Send + Sync + 'static,
    ) -> Result<()> {
        self.bind("system.register", name, |target, _| {
            if !target.names.insert(name.into()) {
                return Err(Error::new(Kind::Duplicate, format!("重复系统 {name}。")));
            }
            target
                .phases
                .entry(phase)
                .or_default()
                .push((name.into(), Box::new(step)));
            Ok(())
        })
    }
}

impl<W, P: Ord> Assembly for Pipeline<W, P> {
    type Output = Schedule<W, P>;
    type Error = Error;
    fn finish(self, modules: Vec<Resolved>, _: Instant) -> Result<Self::Output> {
        let mut steps = Vec::with_capacity(self.names.len());
        let mut names = Vec::with_capacity(self.names.len());
        let mut phases = Vec::with_capacity(self.phases.len());
        for (phase, systems) in self.phases {
            let start = steps.len();
            for (name, run) in systems {
                names.push(name);
                steps.push(run);
            }
            phases.push((phase, start..steps.len()));
        }
        Ok(Schedule {
            modules,
            steps: steps.into_boxed_slice(),
            names: names.into_boxed_slice(),
            phases: phases.into_boxed_slice(),
        })
    }
}

/// The hot path walks a contiguous list of bound functions. No runtime
/// downcast, registry, clock read, lock, allocation or serialization.
/// Phase boundaries and human-readable identifiers stay off the hot path.
pub struct Schedule<W, P = u16> {
    modules: Vec<Resolved>,
    steps: Box<[System<W>]>,
    names: Box<[String]>,
    phases: Box<[(P, Range<usize>)]>,
}

impl<W, P> Schedule<W, P> {
    pub fn modules(&self) -> &[Resolved] {
        &self.modules
    }
    /// Actual execution order, which may differ from module installation order.
    pub fn systems(&self) -> &[String] {
        &self.names
    }
    /// Bind once per generation to run e.g. fixed simulation and variable
    /// rendering at independent rates. A phase cannot outlive its schedule.
    pub fn phase(&self, key: &P) -> Option<BoundPhase<'_, W>>
    where
        P: Ord,
    {
        let index = self.phases.binary_search_by(|p| p.0.cmp(key)).ok()?;
        let range = &self.phases[index].1;
        Some(BoundPhase {
            steps: &self.steps[range.clone()],
            names: &self.names[range.clone()],
        })
    }
    /// Run every phase in order, once.
    #[inline]
    pub fn run(&self, world: &mut W) {
        run_steps(&self.steps, world);
    }
}

/// Borrowed contiguous portion of a compiled schedule. Resolving the phase
/// is a one-time binary search. Running it does no lookup.
#[must_use]
pub struct BoundPhase<'a, W> {
    steps: &'a [System<W>],
    names: &'a [String],
}
impl<W> BoundPhase<'_, W> {
    pub fn systems(&self) -> &[String] {
        self.names
    }
    #[inline]
    pub fn run(&self, world: &mut W) {
        run_steps(self.steps, world);
    }
}

#[inline]
fn run_steps<W>(steps: &[System<W>], world: &mut W) {
    for step in steps {
        step(world);
    }
}

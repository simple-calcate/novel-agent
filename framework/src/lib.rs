//! Keel separates assembly from execution. Modules inject typed services at
//! startup. The target decides what survives (e.g. a compact frame schedule).
//! No process-wide service locator and no application dependencies.
//!
//! ```
//! use keel_runtime::{Live, Manifest, Pipeline, Registry, Result};
//! #[derive(Default)]
//! struct World { position: i32 }
//!
//! fn assemble(speed: i32) -> Result<keel_runtime::Schedule<World>> {
//!     let mut modules = Registry::<Pipeline<World>>::default();
//!     modules.add(Manifest::new("motion", "Motion")
//!         .asks("system.register"), &["system.register"], move |b| {
//!         b.system(0, "motion.advance", move |world| world.position += speed)
//!     });
//!     modules.compile()
//! }
//! let mut game = Live::new(assemble(2)?);
//! let mut world = World::default();
//! game.current().run(&mut world);
//! let ticket = game.ticket();
//! let fast = assemble(4)?; // can run on a background thread
//! game.publish(ticket, fast)?; // between frames
//! game.current().run(&mut world);
//! assert_eq!(world.position, 6);
//! # Ok::<(), keel_runtime::Error>(())
//! ```
#![forbid(unsafe_code)]

mod fixed;
mod graph;
mod live;
#[cfg(feature = "plugins")]
pub mod plugins;
#[cfg(feature = "rpc")]
pub mod rpc;
mod schedule;

pub use fixed::{FixedClock, Steps};
pub use graph::{Assembly, Binder, Manifest, Module, Registry, Resolved};
pub use live::{Live, Prepared, Ticket};
pub use schedule::{BoundPhase, Pipeline, Schedule};

pub const API_VERSION: u32 = 1;
pub type Result<T> = std::result::Result<T, Error>;

/// Machine-readable categories let hosts translate or classify a failure.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[non_exhaustive]
pub enum Kind {
    Manifest,
    Duplicate,
    Permission,
    Dependency,
    Version,
    Cycle,
    Service,
    Binding,
    Stale,
    Method,
    Invalid,
    Format,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Error {
    pub kind: Kind,
    pub message: String,
}

impl Error {
    pub fn new(kind: Kind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }
}
impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}
impl std::error::Error for Error {}

/// Names are case-sensitive, ASCII and limited to 80 bytes.
pub fn valid_id(id: &str) -> bool {
    (1..=80).contains(&id.len())
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_-.".contains(&c))
}

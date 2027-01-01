use crate::{Error, Kind, Result};
use std::sync::{Arc, Weak};

/// A version of a specific live instance. Holding a ticket does not retain
/// resources from an old generation. The weak identity prevents ABA.
pub struct Ticket<T>(Weak<T>);

/// A fresh generation. The private pointer prevents reusing an old snapshot
/// as the current generation, even when rolling back to the same content.
pub struct Prepared<T>(Arc<T>);
impl<T> Prepared<T> {
    pub fn new(value: T) -> Self {
        Self(Arc::new(value))
    }
    pub fn get(&self) -> &T {
        &self.0
    }
}

/// Only an exclusive owner can publish, at a host-defined safe point. Keep
/// mutable state (world, database, etc.) outside the replaceable object.
/// No lock, reference count change or generation check on current().
pub struct Live<T> {
    active: Arc<T>,
}

impl<T> Live<T> {
    pub fn new(value: T) -> Self {
        Self {
            active: Arc::new(value),
        }
    }
    #[inline]
    pub fn current(&self) -> &T {
        &self.active
    }
    /// Give an in-flight job an owned reference to its exact implementation.
    pub fn snapshot(&self) -> Arc<T> {
        self.active.clone()
    }
    pub fn ticket(&self) -> Ticket<T> {
        Ticket(Arc::downgrade(&self.active))
    }
    pub fn is_current(&self, ticket: &Ticket<T>) -> bool {
        std::ptr::eq(ticket.0.as_ptr(), Arc::as_ptr(&self.active))
    }
    /// Publish an already assembled replacement. Return the old generation
    /// for deferred destruction, e.g. away from a game loop or mutex.
    pub fn publish_prepared(&mut self, ticket: Ticket<T>, next: Prepared<T>) -> Result<Arc<T>> {
        if !self.is_current(&ticket) {
            return Err(Error::new(Kind::Stale, "装配计划已被替换，请重新装配。"));
        }
        Ok(std::mem::replace(&mut self.active, next.0))
    }
    pub fn publish(&mut self, ticket: Ticket<T>, next: T) -> Result<Arc<T>> {
        self.publish_prepared(ticket, Prepared::new(next))
    }
}

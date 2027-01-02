use crate::{Error, Kind};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::Value;
use std::any::Any;

/// Pre-parsed input for value-based IPC, or the original JSON request bytes.
pub enum Input<'a> {
    Value(Value),
    Bytes(&'a [u8]),
}
impl Input<'_> {
    pub fn decode<I: DeserializeOwned>(self) -> crate::Result<I> {
        match self {
            Self::Value(raw) => serde_json::from_value(raw),
            Self::Bytes(raw) => serde_json::from_slice(raw),
        }
        .map_err(|e| Error::new(Kind::Invalid, format!("参数不符合接口定义（{e}）")))
    }
}

pub(super) fn format_error(e: serde_json::Error) -> Error {
    Error::new(Kind::Format, format!("数据格式不正确（{e}）"))
}

/// A route resolved once for a native caller. Holds the same implementation
/// used by both transports. Its borrow cannot outlive the program.
pub type Native<S, E, I, O> = dyn Fn(&mut S, I) -> Result<O, E> + Send + Sync;
/// A self-contained job. No reference to the mutable host or the request
/// buffer can escape preparation.
pub type Deferred<E> = Box<dyn FnOnce(&mut Vec<u8>) -> Result<(), E> + Send>;
pub(super) type Prepare<S, E, I> = dyn Fn(&mut S, I) -> Result<Deferred<E>, E> + Send + Sync;

pub(super) trait Endpoint<S, E>: Any + Send + Sync {
    fn call(&self, state: &mut S, input: Input<'_>) -> Result<Value, E>;
    fn encode(&self, state: &mut S, input: Input<'_>, out: &mut Vec<u8>) -> Result<(), E>;
    fn start(
        &self,
        state: &mut S,
        input: Input<'_>,
        out: &mut Vec<u8>,
    ) -> Result<Option<Deferred<E>>, E>;
}

pub(super) struct Handler<S, E, I, O>(
    pub Box<Native<S, E, I, O>>,
    pub Option<Box<Prepare<S, E, I>>>,
);

pub(super) fn append<E: From<Error>>(out: &mut Vec<u8>, result: impl Serialize) -> Result<(), E> {
    let start = out.len();
    if let Err(error) = serde_json::to_writer(&mut *out, &result) {
        out.truncate(start);
        return Err(format_error(error).into());
    }
    Ok(())
}

impl<S: 'static, E: From<Error> + 'static, I: DeserializeOwned + 'static, O: Serialize + 'static>
    Endpoint<S, E> for Handler<S, E, I, O>
{
    fn call(&self, state: &mut S, input: Input<'_>) -> Result<Value, E> {
        let result = self.0(state, input.decode()?)?;
        Ok(serde_json::to_value(result).map_err(format_error)?)
    }

    fn encode(&self, state: &mut S, input: Input<'_>, out: &mut Vec<u8>) -> Result<(), E> {
        append(out, self.0(state, input.decode()?)?)
    }

    fn start(
        &self,
        state: &mut S,
        input: Input<'_>,
        out: &mut Vec<u8>,
    ) -> Result<Option<Deferred<E>>, E> {
        if let Some(prepare) = &self.1 {
            return prepare(state, input.decode()?).map(Some);
        }
        self.encode(state, input, out)?;
        Ok(None)
    }
}

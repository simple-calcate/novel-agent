//! Optional integer time accumulator for a fixed-rate simulation. The host
//! supplies elapsed wall time; replay can bypass this and run exact ticks.
use crate::{Error, Kind, Result};
use std::time::Duration;

const BASE: u128 = 1_000_000_000;

/// Logical steps to run before rendering the next frame.
#[must_use]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Steps {
    pub count: u32,
    /// Complete ticks discarded due to the host's catch-up limit.
    pub skipped: u128,
    /// Presentation only. The accumulator itself stays in integer units.
    pub alpha: f64,
}

/// Keep a fraction of a tick in billionths, avoiding the cumulative error
/// of rounding 1/60 second to a whole number of nanoseconds.
#[derive(Clone, Debug)]
pub struct FixedClock {
    rate: u32,
    limit: u32,
    remainder: u32,
}
impl FixedClock {
    pub fn new(hz: u32, max_steps: u32) -> Result<Self> {
        if hz == 0 || max_steps == 0 {
            return Err(Error::new(
                Kind::Invalid,
                "更新频率和单帧步数上限必须为正数。",
            ));
        }
        Ok(Self {
            rate: hz,
            limit: max_steps,
            remainder: 0,
        })
    }
    pub fn advance(&mut self, elapsed: Duration) -> Steps {
        // Even Duration::MAX (94 bits of nanoseconds) times u32::MAX fits.
        let scaled = elapsed.as_nanos() * u128::from(self.rate) + u128::from(self.remainder);
        let steps = scaled / BASE;
        self.remainder = (scaled % BASE) as u32;
        let count = steps.min(u128::from(self.limit)) as u32;
        Steps {
            count,
            skipped: steps - u128::from(count),
            alpha: f64::from(self.remainder) / BASE as f64,
        }
    }
}

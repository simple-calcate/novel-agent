//! Headless, fixed-tick simulation. One implementation per batch, not per
//! entity. Compare with the same steps called directly, including a swap.
use keel_runtime::{FixedClock, Live, Manifest, Pipeline, Prepared, Registry, Result, Schedule};
use std::{
    hint::black_box,
    time::{Duration, Instant},
};

#[derive(Clone, Copy)]
struct Rules {
    gravity: i32,
    bounce: i32,
}

const EARTH: Rules = Rules {
    gravity: 7,
    bounce: 8,
};
const MOON: Rules = Rules {
    gravity: 2,
    bounce: 9,
};
const SWITCH: u32 = 240;
const TICKS: u32 = 600;
const GRANTS: &[&str] = &["system.register"];

#[derive(Clone, Debug, Eq, PartialEq)]
struct World {
    // Integer subpixels; rendering can interpolate separately.
    heights: Vec<i32>,
    speeds: Vec<i32>,
    tick: u32,
    contacts: u64,
}
impl World {
    fn new(n: usize) -> Self {
        Self {
            heights: (0..n).map(|i| 1000 + (i % 13000) as i32).collect(),
            speeds: (0..n).map(|i| (i % 250) as i32).collect(),
            tick: 0,
            contacts: 0,
        }
    }
}
fn gravity(world: &mut World, amount: i32) {
    for speed in &mut world.speeds {
        *speed -= amount;
    }
}
fn integrate(world: &mut World) {
    for (y, vy) in world.heights.iter_mut().zip(&world.speeds) {
        *y += vy;
    }
}
fn bounce(world: &mut World, restitution: i32) {
    for (y, vy) in world.heights.iter_mut().zip(&mut world.speeds) {
        if *y < 0 {
            *y = 0;
            *vy = -*vy * restitution / 10;
            world.contacts += 1;
        }
    }
    world.tick += 1;
}

#[derive(Eq, PartialEq, Ord, PartialOrd)]
enum Phase {
    Motion,
    Collision,
}

// Precompile common levels and pick the implementation only at assembly.
// Modded coefficients still work without compilation. Never branch on the
// level inside an entity loop. Benchmarks include both paths.
fn assemble(rules: Rules, specialize: bool) -> Result<Schedule<World, Phase>> {
    let mut app = Registry::<Pipeline<World, Phase>>::default();
    app.add(
        Manifest::new("floor", "Floor")
            .depends("rules", "^1")
            .asks("system.register"),
        GRANTS,
        move |b| {
            let coefficient = b.resolve::<Rules>("rules")?.bounce;
            let name = "floor.bounce";
            match coefficient {
                n if specialize && n == EARTH.bounce => {
                    b.system(Phase::Collision, name, |w| bounce(w, EARTH.bounce))
                }
                n if specialize && n == MOON.bounce => {
                    b.system(Phase::Collision, name, |w| bounce(w, MOON.bounce))
                }
                _ => b.system(Phase::Collision, name, move |world| {
                    bounce(world, coefficient)
                }),
            }
        },
    );
    app.add(
        Manifest::new("move", "Integrate")
            .depends("weight", "^1")
            .asks("system.register"),
        GRANTS,
        |b| b.system(Phase::Motion, "move.integrate", integrate),
    );
    app.add(
        Manifest::new("weight", "Gravity")
            .depends("rules", "^1")
            .asks("system.register"),
        GRANTS,
        move |b| {
            let acceleration = b.resolve::<Rules>("rules")?.gravity;
            let name = "weight.apply";
            match acceleration {
                n if specialize && n == EARTH.gravity => {
                    b.system(Phase::Motion, name, |w| gravity(w, EARTH.gravity))
                }
                n if specialize && n == MOON.gravity => {
                    b.system(Phase::Motion, name, |w| gravity(w, MOON.gravity))
                }
                _ => b.system(Phase::Motion, name, move |world| {
                    gravity(world, acceleration)
                }),
            }
        },
    );
    app.add(Manifest::new("rules", "Level"), &[], move |b| {
        b.provide(rules)
    });
    app.compile()
}

fn play(world: &mut World, elapsed: Duration) -> Result<()> {
    let mut game = Live::new(assemble(EARTH, true)?);
    let ticket = game.ticket();
    let mut level = Some(std::thread::spawn(move || {
        assemble(MOON, true).map(|s| (ticket, Prepared::new(s)))
    }));
    let mut clock = FixedClock::new(60, 8)?;
    while world.tick < TICKS {
        let frame = clock.advance(elapsed);
        assert_eq!(frame.skipped, 0);
        for _ in 0..frame.count {
            if world.tick == SWITCH {
                let (ticket, next) = level.take().unwrap().join().unwrap()?;
                game.publish_prepared(ticket, next)?;
            }
            game.current().run(world);
            if world.tick == TICKS {
                break;
            }
        }
    }
    Ok(())
}

fn direct(world: &mut World, rules: Rules) {
    gravity(world, rules.gravity);
    integrate(world);
    bounce(world, rules.bounce);
}

fn measure(initial: &World, ticks: usize, mut tick: impl FnMut(&mut World)) -> (f64, World) {
    let mut world = initial.clone();
    let start = Instant::now();
    for _ in 0..ticks {
        tick(black_box(&mut world));
    }
    (start.elapsed().as_secs_f64() * 1e9 / ticks as f64, world)
}

fn main() -> Result<()> {
    let initial = World::new(16_384);
    let mut reference = initial.clone();
    for i in 0..TICKS {
        direct(&mut reference, if i < SWITCH { EARTH } else { MOON });
    }
    for ms in [7, 16, 33] {
        let mut world = initial.clone();
        play(&mut world, Duration::from_millis(ms))?;
        assert_eq!(world, reference);
    }
    println!(
        "{} ticks, {} bodies, {} contacts, rule switch at {}, all replays match",
        TICKS,
        initial.heights.len(),
        reference.contacts,
        SWITCH
    );

    // A single entity makes fixed dispatch overhead visible. The two
    // larger worlds show how the same three calls amortize across a batch.
    for (count, ticks) in [(1, 1_500_000), (256, 50_000), (16_384, 1_200)] {
        benchmark(count, ticks)?;
    }
    Ok(())
}

fn benchmark(count: usize, ticks: usize) -> Result<()> {
    let initial = World::new(count);
    let plan = Live::new(assemble(EARTH, true)?);
    let custom = Live::new(assemble(EARTH, false)?);
    let mut samples = [vec![], vec![], vec![]];
    for round in 0..13 {
        let mut previous = None;
        for i in 0..3 {
            let variant = (round + i) % 3;
            let (duration, final_world) = match variant {
                0 => measure(&initial, ticks, |w| direct(w, EARTH)),
                1 => measure(&initial, ticks, |w| plan.current().run(w)),
                _ => measure(&initial, ticks, |w| custom.current().run(w)),
            };
            if let Some(prev) = previous.replace(final_world) {
                assert_eq!(Some(prev), previous);
            }
            if round > 0 {
                samples[variant].push(duration);
            }
        }
    }
    let [direct, specialized, custom] = samples.map(|mut v| {
        v.sort_unstable_by(f64::total_cmp);
        (v[5] + v[6]) / 2.0
    });
    println!(
        "{count} bodies, median ns/tick (12 batches of {ticks}): direct {direct:.2}, Keel presets {specialized:.2}, Keel custom {custom:.2}"
    );
    Ok(())
}

#[test]
fn replay_across_variable_frames_and_replacement() {
    let mut world = World::new(513);
    let mut reference = world.clone();
    play(&mut world, Duration::from_millis(17)).unwrap();
    for i in 0..TICKS {
        direct(&mut reference, if i < SWITCH { EARTH } else { MOON });
    }
    assert_eq!(world, reference);
}

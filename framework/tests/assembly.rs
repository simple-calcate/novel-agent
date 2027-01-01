use keel_runtime::{Kind, Live, Manifest, Pipeline, Prepared, Registry, Schedule};
use std::sync::{Arc, Weak};

type Trace = Vec<u8>;
type App = Registry<Pipeline<Trace>>;
const GRANTS: &[&str] = &["system.register"];

fn system(id: &str) -> Manifest {
    Manifest::new(id, id).asks("system.register")
}

fn program(value: u8) -> Schedule<Trace> {
    let mut r = App::default();
    r.add(system("driver"), GRANTS, move |b| {
        b.system(0, "push", move |log| log.push(value))
    });
    r.compile().unwrap()
}

#[test]
fn providers_are_typed_and_one_shot_and_phases_are_stable() {
    for reverse in [true, false] {
        let mut r = App::default();
        let dependencies = |r: &mut App| {
            r.add(system("z"), GRANTS, |b| {
                b.provide(9u8)?;
                b.provide(3u64)?;
                assert_eq!(b.provide(5u8).unwrap_err().kind, Kind::Service);
                b.system(2, "post", |w| w.push(5))?;
                b.system(1, "pre", |w| w.push(2))
            });
        };
        if reverse {
            dependencies(&mut r);
        }
        r.add(system("a").depends("z", "^1"), GRANTS, |b| {
            let n = *b.resolve::<u8>("z")?;
            let m = *b.resolve::<u64>("z")?;
            b.system(1, "add", move |w| w.push(n))?;
            b.system(1, "add2", move |w| w.push(m as u8))?;
            b.system(0, "input", |w| w.push(1))
        });
        if !reverse {
            dependencies(&mut r);
        }
        let plan = r.compile().unwrap();
        assert_eq!(plan.modules()[0].manifest.id, "z");
        let mut world = vec![];
        plan.run(&mut world);
        assert_eq!(world, [1, 2, 9, 3, 5]);
    }
}

#[test]
fn no_installer_runs_for_an_invalid_graph() {
    for (modules, kind) in [
        (vec![system("a").depends("b", "*")], Kind::Dependency),
        (vec![system("a").depends("a", "^1")], Kind::Cycle),
        (vec![system("a"), system("a")], Kind::Duplicate),
        (
            vec![system("a"), system("b").depends("a", "2")],
            Kind::Version,
        ),
        (vec![system("a").asks("network")], Kind::Permission),
        (vec![system("invalid module")], Kind::Manifest),
        (
            vec![Manifest {
                api: 5,
                ..system("a")
            }],
            Kind::Manifest,
        ),
    ] {
        let mut r = App::default();
        r.add(system("0"), GRANTS, |_| panic!("setup ran early"));
        for module in modules {
            r.add(module, GRANTS, |_| panic!("invalid graph"));
        }
        assert_eq!(r.compile().err().unwrap().kind, kind);
    }
}

#[test]
fn missing_grants_aliases_or_types_do_not_create_partial_programs() {
    let mut r = App::default();
    r.add(Manifest::new("x", "x"), GRANTS, |b| {
        b.system(0, "x", |_| {})
    });
    assert_eq!(r.compile().err().unwrap().kind, Kind::Permission);
    let mut r = App::default();
    r.add(system("x"), GRANTS, |b| b.system(0, "step", |_| {}));
    r.add(system("y"), GRANTS, |b| b.system(1, "step", |_| {}));
    assert_eq!(r.compile().err().unwrap().kind, Kind::Duplicate);
    for declared in [false, true] {
        let mut r = App::default();
        r.add(system("a"), GRANTS, |b| b.provide(100u8));
        let meta = if declared {
            system("b").depends("a", "^1")
        } else {
            system("b")
        };
        r.add(meta, GRANTS, |b| b.resolve::<String>("a").map(drop));
        assert_eq!(
            r.compile().err().unwrap().kind,
            if declared {
                Kind::Service
            } else {
                Kind::Dependency
            }
        );
    }
}

#[test]
fn late_install_failure_releases_staged_resources() {
    let mut r = App::default();
    let owner = Arc::new(());
    let observed: Weak<()> = Arc::downgrade(&owner);
    r.add(system("x"), GRANTS, move |b| {
        b.provide(owner.clone())?;
        b.system(0, "step", move |_| {
            let _ = &owner;
        })
    });
    r.add(system("y"), GRANTS, |b| b.system(1, "step", |_| {}));
    assert!(r.compile().is_err());
    assert!(observed.upgrade().is_none());
}

#[test]
fn swap_preserves_inflight_readers_and_rejects_stale_or_foreign_updates() {
    let mut live = Live::new(program(1));
    let queued = live.ticket();
    let late = live.ticket();
    let foreign = Live::new(program(4)).ticket();
    let frame = live.snapshot();
    let old = Arc::downgrade(&frame);
    let next = std::thread::spawn(move || (queued, Prepared::new(program(2))));
    let mut world = vec![];
    live.current().run(&mut world);
    let (ticket, plan) = next.join().unwrap();
    let retired = live.publish_prepared(ticket, plan).unwrap();
    drop(retired);
    live.current().run(&mut world);
    frame.run(&mut world);
    drop(frame);
    assert!(old.upgrade().is_none());
    assert_eq!(
        live.publish(late, program(3)).err().unwrap().kind,
        Kind::Stale
    );
    assert_eq!(
        live.publish(foreign, program(4)).err().unwrap().kind,
        Kind::Stale
    );
    live.current().run(&mut world);
    assert_eq!(world, [1, 2, 1, 2]);
}

#[test]
fn a_replacement_cannot_raise_its_grants_or_break_dependency_versions() {
    use keel_runtime::Module;
    let mut r = App::default();
    r.add(system("x"), GRANTS, |_| panic!("original replaced"));
    let missing = r.replace(Module::new(system("z"), |_| Ok(()))).unwrap_err();
    assert_eq!(missing.kind, Kind::Dependency);
    r.replace(Module::new(system("x").asks("network"), |_| {
        panic!("new capability")
    }))
    .unwrap();
    assert_eq!(r.compile().err().unwrap().kind, Kind::Permission);
    let mut r = App::default();
    r.add(system("x"), GRANTS, |_| Ok(()));
    r.add(system("y").depends("x", "^1"), GRANTS, |_| {
        panic!("wrong version")
    });
    r.replace(Module::new(
        Manifest {
            version: "2.0.0".into(),
            ..system("x")
        },
        |_| Ok(()),
    ))
    .unwrap();
    assert_eq!(r.compile().err().unwrap().kind, Kind::Version);
}

#[test]
fn fixed_clock_has_no_drift_and_bounds_stalls_without_carrying_backlog() {
    use keel_runtime::FixedClock;
    use std::time::Duration;
    let mut clock = FixedClock::new(60, 8).unwrap();
    let count: u32 = (0..100_000)
        .map(|_| clock.advance(Duration::from_millis(1)).count)
        .sum();
    assert_eq!(count, 6000);
    let pause = clock.advance(Duration::from_millis(1005));
    assert_eq!((pause.count, pause.skipped, pause.alpha), (8, 52, 0.3));
    let resume = clock.advance(Duration::from_millis(12));
    assert_eq!((resume.count, resume.skipped, resume.alpha), (1, 0, 0.02));
    assert!(FixedClock::new(0, 1).is_err());
    assert!(FixedClock::new(1, 0).is_err());
    let extreme = FixedClock::new(u32::MAX, 1).unwrap().advance(Duration::MAX);
    assert_eq!(extreme.count, 1);
    assert!(extreme.skipped > 0 && extreme.alpha < 1.0);
}

#[test]
fn profiles_choose_only_linked_variants_before_setup() {
    use keel_runtime::Module;
    let app = || {
        let mut r = App::default();
        r.register(
            Module::new(system("motion"), |b| {
                b.system(0, "apply", |w: &mut Trace| w.push(1))
            })
            .variant("other-mode", |_| panic!("must not initialize"))
            .variant("alt", |b| b.system(0, "apply", |w| w.push(2))),
            GRANTS,
        );
        r
    };
    let mut log = vec![];
    app().compile().unwrap().run(&mut log);
    let alternate = app()
        .compile_selected([("motion".into(), "alt".into())].into())
        .unwrap();
    assert_eq!(alternate.modules()[0].variant.as_deref(), Some("alt"));
    assert_eq!(alternate.modules()[0].variants, ["alt", "other-mode"]);
    alternate.run(&mut log);
    assert_eq!(log, [1, 2]);
    for (name, variant) in [("motion", "other"), ("unknown", "alt")] {
        let mut r = app();
        r.add(system("0"), GRANTS, |_| {
            panic!("a bad profile must fail before installation")
        });
        assert!(
            r.compile_selected([(name.into(), variant.into())].into())
                .is_err()
        );
    }
    let mut duplicate = App::default();
    duplicate.register(
        Module::new(system("x"), |_| panic!("bad profile"))
            .variant("a", |_| Ok(()))
            .variant("a", |_| Ok(())),
        GRANTS,
    );
    assert_eq!(duplicate.compile().err().unwrap().kind, Kind::Manifest);
}

#[test]
fn frame_input_fixed_simulation_and_display_can_run_at_independent_rates() {
    use keel_runtime::{FixedClock, Module};
    use std::{rc::Rc, time::Duration};

    #[derive(PartialEq, Eq, PartialOrd, Ord)]
    enum Phase {
        Input,
        Tick,
        Present,
        Missing,
    }

    // A thread-local handle may stay in the world while the program is
    // assembled elsewhere and its handlers remain Send + Sync.
    #[derive(Default)]
    struct World {
        input: u32,
        x: u32,
        v: u32,
        rendered: Vec<u32>,
        _local: Rc<()>,
    }
    let mut registry = Registry::<Pipeline<World, Phase>>::default();
    registry.register(
        Module::new(system("game").depends("rules", "^1"), |b| {
            b.system(Phase::Present, "render", |w: &mut World| {
                w.rendered.push(w.x)
            })?;
            b.system(Phase::Tick, "move", |w| w.x += w.v)?;
            b.system(Phase::Input, "input", |w| w.input += 1)
        }),
        GRANTS,
    );
    registry.add(system("rules"), GRANTS, |b| {
        b.system(Phase::Tick, "accelerate", |w| w.v += w.input)
    });
    let schedule = std::thread::spawn(move || registry.compile())
        .join()
        .unwrap()
        .unwrap();
    assert_eq!(
        schedule.systems(),
        ["input", "accelerate", "move", "render"]
    );
    let input = schedule.phase(&Phase::Input).unwrap();
    let simulate = schedule.phase(&Phase::Tick).unwrap();
    let draw = schedule.phase(&Phase::Present).unwrap();
    assert!(schedule.phase(&Phase::Missing).is_none());
    assert_eq!(simulate.systems(), ["accelerate", "move"]);
    let mut world = World::default();
    let mut clock = FixedClock::new(60, 4).unwrap();
    for ms in [5, 12, 33] {
        input.run(&mut world);
        for _ in 0..clock.advance(Duration::from_millis(ms)).count {
            simulate.run(&mut world);
        }
        draw.run(&mut world);
    }
    assert_eq!(world.rendered, [0, 2, 15]);
    assert_eq!(world.input, 3);
    let empty = Registry::<Pipeline<World, Phase>>::default()
        .compile()
        .unwrap();
    assert!(empty.phase(&Phase::Tick).is_none());
    empty.run(&mut world);
    assert_eq!(world.x, 15);
}

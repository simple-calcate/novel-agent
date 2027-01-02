//! A headless game consuming runtime-authored Rust without the writing app,
//! a database, a model SDK or an RPC layer. A real agent can deserialize the
//! same PluginSpec from a tool call. World effects stay in trusted Rust.
use keel_runtime::{
    Live, Prepared, Result,
    plugins::{Backend, PLUGIN_API, Plugin, PluginCase, PluginInput, PluginSpec, Plugins},
};
use std::{hint::black_box, time::Instant};

fn input(level: i64, players: i64) -> PluginInput {
    PluginInput {
        a: level,
        b: players,
        ..Default::default()
    }
}
fn rules(source: &str, expected: [i64; 2]) -> PluginSpec {
    PluginSpec {
        id: "wave".into(),
        api: PLUGIN_API,
        title: "增援规则".into(),
        description: "a 为关卡数，b 为玩家数，返回下一波的增援数量".into(),
        source: source.into(),
        tests: [input(1, 1), input(4, 2)]
            .into_iter()
            .zip(expected)
            .map(|(input, expect)| PluginCase {
                input,
                expect,
                marks: vec![],
            })
            .collect(),
    }
}

fn main() -> Result<()> {
    #[cfg(feature = "native-plugins")]
    let backend = Backend::Native;
    #[cfg(not(feature = "native-plugins"))]
    let backend = Backend::Portable;
    let mut set = Plugins::default();
    set.install(Plugin::test(rules("a + b", [2, 6]), backend)?)?;
    let mut live = Live::new(set);
    let pending = live.ticket();
    let inflight = live.snapshot();
    let mut next = live.current().clone();
    let job = std::thread::spawn(move || -> Result<_> {
        // A failed candidate does not replace the live rule. The host may
        // give the failure back to the author or agent for another attempt.
        let failed = Plugin::test(rules("a * b", [3, 10]), backend);
        assert!(failed.is_err());
        let candidate = Plugin::test(rules("(a * 2 + b).min(40)", [3, 10]), backend)?;
        // The game owns its own checks, independent of submitted tests.
        assert_eq!(candidate.run(&input(999, 3))?.value, 40);
        next.replace(candidate)?;
        Ok(Prepared::new(next))
    });
    let mut spawned = 0;
    let mut advance = |set: &Plugins| -> Result<()> {
        let rule = set.get("wave").unwrap();
        let count = rule.run(&input(4, 2))?.value.clamp(0, 40);
        // One decision per wave. The host owns the loop over entities.
        spawned += count;
        Ok(())
    };
    advance(live.current())?;
    let ready = job.join().expect("builder stopped")?;
    live.publish_prepared(pending, ready)?;
    advance(live.current())?;
    assert_eq!(inflight.get("wave").unwrap().run(&input(4, 2))?.value, 6);
    let mut restored = live.current().clone();
    restored.rollback("wave")?;
    live.publish(live.ticket(), restored)?;
    advance(live.current())?;
    assert_eq!(spawned, 22);
    println!("{backend:?} | waves 6 → 10 → 6 | total {spawned}");

    let handle = live.current().get("wave").unwrap();
    let params = input(4, 2);
    for local in [true, false] {
        let n = if local { 100_000 } else { 2_000 };
        let start = Instant::now();
        for _ in 0..n {
            let input = black_box(&params);
            let result = if local {
                handle.local(input)?
            } else {
                handle.run(input)?
            };
            assert_eq!(black_box(result.value), 6);
        }
        println!(
            "{} | {} ns/call, {n} calls, excluding compilation",
            if local {
                "bound local"
            } else {
                "configured backend"
            },
            start.elapsed().as_nanos() / n
        );
    }
    Ok(())
}

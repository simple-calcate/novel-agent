//! A complete linked extension using a typed service, registered in reverse order.
use rusqlite::Connection;
use schemars::JsonSchema;
use serde::Serialize;
use serde_json::json;
use yanzhou_engine::{
    Engine, Result, builtins,
    model::Id,
    registry::{Manifest, Module},
};

struct Pace(u64);

#[derive(Serialize, JsonSchema)]
struct Estimate {
    words: u64,
    minutes: u64,
}

fn main() -> Result<()> {
    let mut modules = builtins();
    modules.register(
        Module::new(
            Manifest::new("estimate", "预计阅读时长")
                .depends("books", "^1")
                .depends("pace", "^1")
                .asks("api.register"),
            |binder| {
                let pace = binder.resolve::<Pace>("pace")?;
                binder.route("estimate.reading", move |ctx, input: Id| {
                    let doc = ctx.project(&input.id)?.doc;
                    let words: u64 = doc.chapters.iter().map(|c| u64::from(c.words)).sum();
                    Ok(Estimate {
                        words,
                        minutes: words.div_ceil(pace.0),
                    })
                })
            },
        ),
        &["api.register"],
    );
    modules.register(
        Module::new(Manifest::new("pace", "个人阅读速度"), |binder| {
            binder.provide(Pace(400))
        }),
        &[],
    );
    let plan = modules.compile()?;
    let mut engine = Engine::from_plan(plan, Connection::open_in_memory()?, true)?;
    let result = engine.call("estimate.reading", json!({"id":"sample-1"}))?;
    println!("{result}");
    Ok(())
}

//! End-to-end core workload. Real local file, full durability, 100 x 10,000 characters.
//! Run via cargo run --locked --release -p yanzhou-engine --example workload
//! Set YZ_MIXED=1 to write between thought rows and check both coordinates.
use serde_json::json;
use std::time::Instant;
use yanzhou_engine::Engine;
fn main() {
    let dir = tempfile::Builder::new()
        .prefix("yz-workload-")
        .tempdir_in(".")
        .unwrap();
    let mut engine = Engine::open(dir.path()).unwrap();
    let fragment = "天边落下一轮明月。风".repeat(1000);
    assert_eq!(fragment.chars().count(), 10000);
    let mixed = std::env::var("YZ_MIXED").is_ok_and(|s| s == "1");
    let prelude = if mixed {
        "雾起了。\n// @沈砚：不谙水性。\n／／ #相遇：只听见橹声。🚣\n"
    } else {
        ""
    };
    let offset = prelude.encode_utf16().count() as u64;
    let body = if mixed {
        format!("{prelude}{fragment}\n// 这里先停一停。")
    } else {
        fragment
    };
    let chapters = (1..=100)
        .map(|i| json!({"title":format!("第{i}章"),"body":body}))
        .collect::<Vec<_>>();
    let start = Instant::now();
    let p=engine.call("book.create",json!({"details":{"title":"性能用例","genre":"长篇","cover":"ink","goal":0,"synopsis":""},
        "chapters":chapters,"origin":"original","recording":true})).unwrap();
    let create_ms = start.elapsed().as_millis();
    let id = &p["doc"]["id"];
    let chapter = &p["doc"]["active"];
    let mut measures = Vec::new();
    let ops = std::env::var("YZ_BATCHES")
        .ok()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(500)
        .max(10);
    for i in 0..ops {
        let steps = (0..4)
            .map(|j| {
                let at = offset + i * 4 + j;
                json!({"at":at+1,"op":{"type":"edit","chapter":chapter,"via":"typing",
                "changes":[{"from":at,"removed":"","inserted":"潮"}],
                "before":{"anchor":at,"head":at},"after":{"anchor":at+1,"head":at+1}}})
            })
            .collect::<Vec<_>>();
        let batch = json!({"id":id,"revision":i+1,"session":"bench","requestId":format!("r{i}"),"steps":steps});
        let start = Instant::now();
        engine.call("manuscript.commit", batch).unwrap();
        measures.push(start.elapsed().as_micros());
    }
    measures.sort_unstable();
    let history = engine
        .call("history.list", json!({"id":id,"limit":1}))
        .unwrap();
    let seq = &history["items"][0]["seq"];
    let start = Instant::now();
    let snap = engine
        .call("history.replay", json!({"id":id,"seq":seq}))
        .unwrap();
    let replay_ms = start.elapsed().as_millis();
    let expected = engine
        .call("book.snapshot", json!({"id":id,"revision":ops+1}))
        .unwrap();
    assert_eq!(snap, expected);
    let start = Instant::now();
    let preview = engine
        .call(
            "training.preview",
            json!({"id":id,"revision":ops+1, "options":{
                "includeImports":false, "includeReflections":mixed, "byParagraph":true
            }}),
        )
        .unwrap();
    let preview_ms = start.elapsed().as_millis();
    assert_eq!(preview["edits"], 1);
    assert_eq!(preview["editSteps"], ops * 4);
    let excerpt = &preview["excerpts"][0];
    assert_eq!(excerpt["span"]["line"], if mixed { 2 } else { 1 });
    assert_eq!(excerpt["span"]["steps"], ops * 4);
    assert_eq!(excerpt["prefix"], if mixed { "雾起了。\n" } else { "" });
    if mixed {
        assert_eq!(excerpt["span"]["sourceLine"], 4);
        assert!(!excerpt.to_string().contains("沈砚"));
    }
    println!(
        "1,000,000 characters, {} edits, {} durable commits, {} ms to create, p50 {} μs, p95 {} μs, p99 {} μs, {} ms to replay & materialize the full manuscript.",
        ops * 4,
        ops,
        create_ms,
        measures[measures.len() / 2],
        measures[measures.len() * 95 / 100],
        measures[measures.len() * 99 / 100],
        replay_ms
    );
    println!(
        "Checked {} edits and previewed 1 paragraph sample in {} ms.",
        ops * 4,
        preview_ms
    );
}

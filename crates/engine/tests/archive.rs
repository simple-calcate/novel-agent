use serde_json::{Value, json};
use std::io::Cursor;
use std::process::Command;
use yanzhou_engine::{
    Engine,
    archive::{self, Example, SampleOptions},
    model::Snapshot,
};

fn fixture(include: bool) -> (String, Snapshot) {
    let mut e = Engine::memory(false).unwrap();
    let mut p=e.call("book.create",json!({
        "origin":"original","recording":true,"chapters":[{"title":"第一章","body":"夜🚣渡口"}],
        "details":{"title":"照月","cover":"jade","genre":"奇幻","goal":10000,"synopsis":""}
    })).unwrap();
    let id = p["doc"]["id"].clone();
    let c = p["doc"]["active"].clone();
    let sel = json!({"anchor":3,"head":5});
    let op = |via: &str, from: usize, removed: &str, inserted: &str| {
        json!({
            "type":"edit","chapter":c,"via":via,"changes":[{"from":from,"removed":removed,"inserted":inserted}],
            "before":sel,"after":sel
        })
    };
    let reason = json!({"type":"putCard","card":{"id":"c","chapter":c,"title":"时令","content":"用月色点明时间",
        "updatedAt":1230,"category":"reason","anchor":{"chapter":c,"revision":2,"quote":"渡口","selection":sel}}});
    let commit = |e: &mut Engine, revision: u64, k: &str, ops: Vec<Value>| {
        let steps = ops
            .into_iter()
            .enumerate()
            .map(|(i, op)| json!({"at":1230+i,"op":op}))
            .collect::<Vec<_>>();
        e.call(
            "manuscript.commit",
            json!({"id":id,"revision":revision,"requestId":k,"session":"s","steps":steps}),
        )
        .unwrap()
    };
    commit(
        &mut e,
        1,
        "one",
        vec![op("composition", 0, "夜", "月"), op("paste", 5, "", " ——")],
    );
    commit(&mut e, 2, "two", vec![reason]);
    e.call(
        "history.record",
        json!({"id":id,"revision":3,"enabled":false}),
    )
    .unwrap();
    commit(&mut e, 4, "quiet", vec![op("typing", 0, "月", "雪")]);
    e.call(
        "history.record",
        json!({"id":id,"revision":5,"enabled":true}),
    )
    .unwrap();
    commit(&mut e, 6, "three", vec![op("replace", 3, "渡口", "江畔")]);
    let mut text = String::new();
    let mut after = 0;
    loop {
        let r = e
            .call(
                "history.export",
                json!({"id":id,"revision":7,"after":after,"limit":2,"includeCards":include}),
            )
            .unwrap();
        for row in r["events"].as_array().unwrap() {
            after = row["seq"].as_u64().unwrap();
            text.push_str(&row.to_string());
            text.push('\n');
        }
        if r["more"] == false {
            break;
        }
    }
    p = e
        .call("book.snapshot", json!({"id":id,"revision":7}))
        .unwrap();
    if !include {
        p["doc"]["cards"] = json!([])
    }
    (text, serde_json::from_value(p).unwrap())
}
#[test]
fn private_and_redacted_streams_replay_exactly_with_multiple_epochs() {
    for include in [true, false] {
        let (text, expected) = fixture(include);
        let mut samples = vec![];
        let opts = SampleOptions {
            include_imports: false,
            include_reflections: true,
            ..SampleOptions::default()
        };
        let checked = archive::read(Cursor::new(text), Some(opts), |sample| {
            samples.push(serde_json::to_value(sample).unwrap());
            Ok(())
        })
        .unwrap();
        assert_eq!(checked.snapshot, expected);
        assert_eq!(checked.stats.epochs, 2);
        assert_eq!(checked.stats.edits, 3);
        assert_eq!(checked.stats.omitted, u64::from(!include));
        assert_eq!(samples.len(), if include { 3 } else { 2 });
        assert_eq!(samples[0]["changes"][0]["suffix"], "🚣渡口");
        assert_eq!(samples.last().unwrap()["changes"][0]["prefix"], "雪🚣");
        assert_eq!(samples.last().unwrap()["changes"][0]["suffix"], " ——");
        if include {
            assert_eq!(samples[1]["kind"], "reflection");
        }
    }
}
#[test]
fn provenance_filters_and_bad_streams_are_checked() {
    let (text, _) = fixture(true);
    let source = |origin: &str| {
        text.replace(
            "\"origin\":\"original\"",
            &format!("\"origin\":\"{origin}\""),
        )
    };
    for origin in ["imported", "sample"] {
        let checked = archive::read(
            Cursor::new(source(origin)),
            Some(SampleOptions::default()),
            |_| panic!(),
        )
        .unwrap();
        assert_eq!(checked.stats.samples, 0);
    }
    let imports = archive::read(
        Cursor::new(source("imported")),
        Some(SampleOptions {
            include_imports: true,
            include_reflections: false,
            ..SampleOptions::default()
        }),
        |sample| {
            assert!(matches!(sample, Example::Edit { .. }));
            Ok(())
        },
    )
    .unwrap();
    assert_eq!(imports.stats.samples, 2);
    let lines = text.lines().collect::<Vec<_>>();
    for bad in [
        lines[1..].join("\n"),
        format!("{}\n{}", lines[0], text),
        text.replace("\"removed\":\"夜\"", "\"removed\":\"火\""),
        text.replace("\"schema\":1", "\"schema\":2"),
        text.replace("\"index\":1", "\"index\":4"),
        format!("{text}{{\"truncated\":"),
    ] {
        assert!(archive::read(Cursor::new(bad), None, |_| Ok(())).is_err());
    }
}
#[test]
fn cli_does_not_publish_partial_files_or_clobber_a_destination() {
    let root = tempfile::tempdir().unwrap();
    let (text, expected) = fixture(true);
    let input = root.path().join("记录.jsonl");
    let output = root.path().join("还原.json");
    let run = || {
        Command::new(env!("CARGO_BIN_EXE_yz-data"))
            .arg("replay")
            .arg(&input)
            .arg(&output)
            .output()
            .unwrap()
    };
    std::fs::write(&input, format!("{text}BAD")).unwrap();
    assert!(!run().status.success());
    assert!(!output.exists());
    std::fs::write(&input, text).unwrap();
    assert!(run().status.success());
    assert_eq!(
        serde_json::from_slice::<Snapshot>(&std::fs::read(&output).unwrap()).unwrap(),
        expected
    );
    std::fs::write(&output, "已有文件").unwrap();
    assert!(!run().status.success());
    assert_eq!(std::fs::read_to_string(&output).unwrap(), "已有文件");
}

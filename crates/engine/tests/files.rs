use serde_json::{Value, json};
use std::io::Cursor;
use yanzhou_engine::{
    Engine, Fault, archive,
    model::Snapshot,
    output::{ExportFile, Format, atomic_file},
};
fn make() -> (Engine, String) {
    let mut e = Engine::memory(false).unwrap();
    let p = e
        .call(
            "book.create",
            json!({
                "origin":"original", "recording":true,
                "details":{"title":"春海","genre":"短篇","goal":0,"cover":"ink","synopsis":""},
                "chapters":[{"title":"引子","body":"江🚣水\n云"},{"title":"尾声","body":"白帆"}]
            }),
        )
        .unwrap();
    let id = p["doc"]["id"].as_str().unwrap().to_owned();
    let chapter = p["doc"]["chapters"][1]["id"].clone();
    e.call("manuscript.commit",json!({"id":id,"revision":1,"session":"s","requestId":"a","steps":[
        {"at":5,"op":{"type":"visit","chapter":chapter}},
        {"at":6,"op":{"type":"putCard","card":{"id":"r","title":"色彩","category":"reason","content":"点染留白","chapter":chapter,"updatedAt":6}}}
    ]})).unwrap();
    (e, id)
}
fn write(e: &mut Engine, id: &str, format: Format, include_cards: bool) -> String {
    let mut w = vec![];
    e.write_export(
        ExportFile {
            id: id.to_owned(),
            revision: 2,
            format,
            include_cards,
            options: None,
        },
        &mut w,
    )
    .unwrap();
    String::from_utf8(w).unwrap()
}
#[test]
fn streamed_output_preserves_order_and_privacy_across_formats() {
    let (mut e, id) = make();
    assert_eq!(
        write(&mut e, &id, Format::Md, false),
        "# 春海\n\n## 引子\n\n江🚣水\n云\n\n## 尾声\n\n白帆"
    );
    assert_eq!(
        write(&mut e, &id, Format::Txt, false),
        "春海\n\n引子\n\n江🚣水\n云\n\n尾声\n\n白帆"
    );
    let public = write(&mut e, &id, Format::Jsonl, false);
    let private = write(&mut e, &id, Format::Jsonl, true);
    assert!(!public.contains("点染留白"));
    assert!(private.contains("点染留白"));
    let snap = archive::read(Cursor::new(private), None, |_| Ok(()))
        .unwrap()
        .snapshot;
    assert_eq!(
        snap,
        serde_json::from_value::<Snapshot>(
            e.call("book.snapshot", json!({"id":id,"revision":2}))
                .unwrap()
        )
        .unwrap()
    );
}
#[test]
fn restore_is_a_new_work_with_the_original_cards_and_linked_chapters() {
    let (mut e, id) = make();
    let backup: Value = serde_json::from_str(&write(&mut e, &id, Format::Json, true)).unwrap();
    let original = &backup["snapshot"];
    let restore = json!({"backup":backup,"details":original["doc"]["details"],"recording":false});
    let mut bad = restore.clone();
    bad["backup"]["snapshot"]["doc"]["chapters"][0]["words"] = json!(999);
    assert!(e.call("book.restore", bad).is_err());
    assert_eq!(
        e.call("book.list", json!({}))
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        1
    );
    let copy = e.call("book.restore", restore).unwrap();
    assert_ne!(copy["doc"]["id"], id);
    assert_eq!(copy["doc"]["active"], original["doc"]["active"]);
    assert_eq!(copy["doc"]["cards"], original["doc"]["cards"]);
    assert_eq!(copy["doc"]["origin"], "imported");
    assert_eq!(copy["recording"], false);
    assert_eq!(
        e.call(
            "book.snapshot",
            json!({"id":copy["doc"]["id"],"revision":1})
        )
        .unwrap()["bodies"],
        original["bodies"]
    );
}
#[test]
fn incomplete_writes_cannot_replace_previous_exports() {
    let dir = tempfile::tempdir().unwrap();
    let dest = dir.path().join("原稿.txt");
    std::fs::write(&dest, "原稿").unwrap();
    assert!(
        atomic_file(&dest, |file| {
            file.write_all(b"partial")?;
            Err(Fault::invalid("cancelled"))
        })
        .is_err()
    );
    assert_eq!(std::fs::read_to_string(&dest).unwrap(), "原稿");
    atomic_file(&dest, |file| Ok(file.write_all("定稿".as_bytes())?)).unwrap();
    assert_eq!(std::fs::read_to_string(&dest).unwrap(), "定稿");
}

#[test]
fn sample_download_matches_offline_tool_and_pins_the_previewed_revision() {
    use yanzhou_engine::archive::SampleOptions;
    let (mut engine, id) = make();
    let current = engine.call("book.open", json!({"id":id})).unwrap();
    let chapter = &current["doc"]["active"];
    engine
        .call(
            "manuscript.commit",
            json!({"id":id,"revision":2,"session":"s","requestId":"b","steps":[
                {"at":9,"op":{"type":"edit","chapter":chapter,"via":"composition",
                    "changes":[{"from":1,"removed":"帆","inserted":"🚣舟"}],
                    "before":{"anchor":1,"head":2},"after":{"anchor":4,"head":4}}}
            ]}),
        )
        .unwrap();
    let version = 3;
    let request = |format, include| ExportFile {
        id: id.clone(),
        revision: version,
        format,
        include_cards: include,
        options: Some(SampleOptions {
            include_imports: false,
            include_reflections: include,
            ..SampleOptions::default()
        }),
    };
    let dir = tempfile::tempdir().unwrap();
    for include in [true, false] {
        let preview=engine.call("training.preview",json!({
            "id":id,"revision":version,"options":{"includeImports":false,"includeReflections":include}
        })).unwrap();
        assert_eq!(preview["edits"], 1);
        assert_eq!(preview["reflections"], u64::from(include));
        assert_eq!(preview.to_string().contains("点染留白"), include);
        let mut raw = vec![];
        let mut direct = vec![];
        engine
            .write_export(request(Format::Jsonl, true), &mut raw)
            .unwrap();
        engine
            .write_export(request(Format::Samples, include), &mut direct)
            .unwrap();
        let src = dir.path().join("轨迹.jsonl");
        let dest = dir.path().join(format!("候选-{include}.jsonl"));
        std::fs::write(&src, raw).unwrap();
        let mut command = std::process::Command::new(env!("CARGO_BIN_EXE_yz-data"));
        command.arg("samples").arg(&src).arg(&dest);
        if include {
            command.arg("--include-reflections");
        }
        let result = command.output().unwrap();
        assert!(result.status.success());
        assert_eq!(direct, std::fs::read(dest).unwrap());
        let text = String::from_utf8(direct).unwrap();
        assert_eq!(text.contains("点染留白"), include);
        assert!(text.contains("🚣舟"));
    }
    engine
        .call(
            "history.record",
            json!({"id":id,"revision":version,"enabled":false}),
        )
        .unwrap();
    let mut out = vec![];
    assert_eq!(
        engine
            .write_export(request(Format::Samples, true), &mut out)
            .unwrap_err()
            .code,
        "conflict"
    );
    assert!(out.is_empty());
}

#[test]
fn sample_and_import_guards_are_enforced_on_the_rust_side() {
    let mut engine = Engine::memory(true).unwrap();
    let mut out = vec![];
    let project = engine.call("book.open", json!({"id":"sample-1"})).unwrap();
    let sample = json!({"id":"sample-1","revision":project["revision"],"options":{"includeImports":true,"includeReflections":true}});
    assert!(engine.call("training.preview", sample.clone()).is_err());
    let mut file = sample;
    file["format"] = json!("samples");
    file["includeCards"] = json!(true);
    assert!(
        engine
            .write_export(serde_json::from_value(file).unwrap(), &mut out)
            .is_err()
    );
    let p = engine
        .call(
            "book.create",
            json!({
                "details":{"title":"春海","cover":"jade","genre":"短篇","synopsis":"","goal":0},
                "origin":"imported","recording":true,"chapters":[{"title":"一","body":"小岛"}]
            }),
        )
        .unwrap();
    let req = json!({"id":p["doc"]["id"],"revision":1,"options":{"includeImports":false,"includeReflections":false}});
    assert!(engine.call("training.preview", req.clone()).is_err());
    let mut accepted = req;
    accepted["options"]["includeImports"] = json!(true);
    assert_eq!(
        engine.call("training.preview", accepted).unwrap()["edits"],
        0
    );
}

use serde_json::{Value, json};
use std::io::Cursor;
use yanzhou_engine::{
    Engine,
    archive::{self, SampleOptions},
    output::{ExportFile, Format},
};

fn details() -> Value {
    json!({"title":"舟","genre":"小说","cover":"ink","goal":0,"synopsis":""})
}
fn edit(chapter: &str, at: usize, deleted: &str, text: &str, via: &str) -> Value {
    let p = at + text.encode_utf16().count();
    json!({"type":"edit","chapter":chapter,"via":via,
        "changes":[{"from":at,"removed":deleted,"inserted":text}],
        "before":{"anchor":at,"head":at},"after":{"anchor":p,"head":p}})
}
fn batch(id: &str, rev: u64, request: &str, ops: Vec<Value>) -> Value {
    let steps: Vec<_> = ops
        .into_iter()
        .enumerate()
        .map(|(i, op)| json!({"at":1000+i,"op":op}))
        .collect();
    json!({"id":id,"revision":rev,"requestId":request,"session":"a","steps":steps})
}
#[test]
fn first_ink_creates_one_durable_work_and_can_be_retried() {
    let mut e = Engine::memory(false).unwrap();
    let mut b = batch(
        "fresh",
        0,
        "start",
        vec![
            json!({"type":"gesture","chapter":"opening","name":"open"}),
            edit("opening", 0, "", "山🚣水", "composition"),
            edit("opening", 4, "", "\n// 先写山", "typing"),
        ],
    );
    b["firstPage"] =
        json!({"details":details(),"chapter":"opening","title":"第一章","recording":true});
    let mut bad = b.clone();
    bad["steps"][2]["op"]["changes"][0]["from"] = json!(2);
    assert!(e.call("manuscript.commit", bad).is_err());
    assert_eq!(e.call("book.list", json!({})).unwrap(), json!([]));
    let ack = e.call("manuscript.commit", b.clone()).unwrap();
    assert_eq!(ack["words"]["opening"], 3);
    assert_eq!(ack["revision"], 2);
    assert_eq!(e.call("manuscript.commit", b.clone()).unwrap(), ack);
    b["requestId"] = json!("duplicate");
    assert!(e.call("manuscript.commit", b).is_err());
    assert_eq!(
        e.call("book.list", json!({}))
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        1
    );
    let history = e
        .call(
            "history.export",
            json!({"id":"fresh","revision":2,"after":0,"limit":20,"includeCards":true}),
        )
        .unwrap();
    assert_eq!(history["events"].as_array().unwrap().len(), 4);
    assert_eq!(
        history["events"][0]["payload"]["snapshot"]["bodies"]["opening"],
        ""
    );
    assert_eq!(
        history["events"][1]["payload"]["step"]["op"]["name"],
        "open"
    );
}

fn write(e: &mut Engine, id: &str, revision: u64, format: Format, private: bool) -> String {
    let mut output = Vec::new();
    e.write_export(
        ExportFile {
            id: id.into(),
            revision,
            format,
            include_cards: private,
            options: Some(SampleOptions {
                include_imports: false,
                include_reflections: private,
                ..SampleOptions::default()
            }),
        },
        &mut output,
    )
    .unwrap();
    String::from_utf8(output).unwrap()
}
#[test]
fn every_export_path_agrees_on_notes_and_unicode_coordinates() {
    let mut e = Engine::memory(false).unwrap();
    let opening = "// 隐藏开场\n雾🚣。 // 不揭底\n小艇。";
    let p = e
        .call(
            "book.create",
            json!({"details":details(),"recording":true,"origin":"original",
        "chapters":[{"title":"清晨","body":opening}]}),
        )
        .unwrap();
    let id = p["doc"]["id"].as_str().unwrap();
    let chapter = p["doc"]["active"].as_str().unwrap();
    let mut offset = opening.encode_utf16().count();
    let mut ops = vec![];
    for (text, via) in [
        ("\n// ", "comment"),
        ("@沈砚：", "typing"),
        ("不识水", "composition"),
        ("性。", "typing"),
        ("\n", "typing"),
        ("沉默", "typing"),
        ("。", "typing"),
        ("／／保密", "typing"),
    ] {
        ops.push(edit(chapter, offset, "", text, via));
        offset += text.encode_utf16().count();
    }
    ops.push(json!({"type":"gesture","chapter":chapter,"name":"select","selection":{"anchor":offset,"head":1}}));
    ops.push(edit(chapter, offset - 4, "／／保密", "", "undo"));
    ops.push(edit(chapter, offset - 4, "", "／／保密", "redo"));
    ops.push(
        json!({"type":"add","id":"c2","title":"深夜","after":chapter,"body":"／／ 后章机密\n星。"}),
    );
    e.call("manuscript.commit", batch(id, 1, "changes", ops))
        .unwrap();
    let notes = e.call("manuscript.notes", json!({"id":id})).unwrap();
    assert_eq!(notes["notes"].as_array().unwrap().len(), 5);
    assert_eq!(notes["notes"][2]["text"], "@沈砚：不识水性。");
    assert_eq!(
        notes["notes"][2]["from"],
        opening.encode_utf16().count() + 1
    );
    let txt = write(&mut e, id, 2, Format::Txt, false);
    assert_eq!(txt, "舟\n\n清晨\n\n雾🚣。\n小艇。\n沉默。\n\n深夜\n\n星。");
    let backup: Value = serde_json::from_str(&write(&mut e, id, 2, Format::Json, false)).unwrap();
    for private in [true, false] {
        let file = write(&mut e, id, 2, Format::Jsonl, private);
        let mut after = 0;
        let mut paged = vec![];
        loop {
            let page = e
                .call(
                    "history.export",
                    json!({"id":id,"revision":2,"after":after,"limit":2,"includeCards":private}),
                )
                .unwrap();
            for row in page["events"].as_array().unwrap() {
                paged.push(row.clone());
                after = row["seq"].as_u64().unwrap();
            }
            if page["more"] == false {
                break;
            }
        }
        assert_eq!(
            paged,
            file.lines()
                .map(|line| serde_json::from_str::<Value>(line).unwrap())
                .collect::<Vec<_>>()
        );
        let check = archive::read(Cursor::new(&file), None, |_| Ok(())).unwrap();
        if private {
            assert_eq!(
                serde_json::to_value(check.snapshot).unwrap(),
                backup["snapshot"]
            )
        } else {
            assert_eq!(check.snapshot.bodies[chapter], "雾🚣。\n小艇。\n沉默。");
            assert_eq!(check.snapshot.bodies["c2"], "星。");
            for s in ["隐藏开场", "不揭底", "沈砚", "保密", "机密", "不识水"] {
                assert!(!file.contains(s), "{s} leaked")
            }
        }
        let trained = write(&mut e, id, 2, Format::Samples, private);
        let mut offline = String::new();
        // Even processing the full private log offline must protect prefixes,
        // removed text and suffixes unless the option is explicitly enabled.
        let full = write(&mut e, id, 2, Format::Jsonl, true);
        archive::read(
            Cursor::new(&full),
            Some(SampleOptions {
                include_imports: false,
                include_reflections: private,
                ..SampleOptions::default()
            }),
            |v| {
                offline.push_str(&serde_json::to_string(v).unwrap());
                offline.push('\n');
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(offline, trained);
        let rows: Vec<Value> = trained
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        let edits = rows
            .iter()
            .filter(|r| r["kind"] == "edit")
            .collect::<Vec<_>>();
        assert_eq!(edits[0]["changes"][0]["prefix"], "雾🚣。\n小艇。\n");
        assert_eq!(edits[0]["changes"][0]["from"], 9);
        assert!(!serde_json::to_string(&edits).unwrap().contains("不识水"));
        if private {
            let n = rows
                .iter()
                .find(|r| r["kind"] == "reflection" && r["content"] == "@沈砚：不识水性。")
                .unwrap();
            assert_eq!(
                n["inline"]["tags"],
                json!([{"kind":"person","name":"沈砚"}])
            );
            assert_eq!(n["anchor"]["quote"], "小艇。");
            assert_eq!(n["at"], 1003);
            assert!(!rows.iter().any(|r| r["content"] == "@沈砚：不识水"));
        } else {
            assert!(rows.iter().all(|r| r["kind"] == "edit"));
            assert!(!trained.contains("不识水"));
        }
    }
}

#[test]
fn inserting_before_a_note_does_not_reassign_a_thought_to_a_prose_edit() {
    let mut e = Engine::memory(false).unwrap();
    let p = e
        .call(
            "book.create",
            json!({
                "details":details(),"recording":true,"origin":"original",
                "chapters":[{"title":"清晨","body":"船泊。// 旧注"}]
            }),
        )
        .unwrap();
    let id = p["doc"]["id"].as_str().unwrap();
    let ch = p["doc"]["active"].as_str().unwrap();
    let ops = vec![
        edit(ch, 3, "", " ", "typing"),
        edit(ch, 4, "", "\n", "typing"),
        edit(ch, 10, "", "。", "composition"),
        edit(ch, 5, "", "水声。", "typing"),
        edit(ch, 8, "", "\n", "typing"),
    ];
    e.call("manuscript.commit", batch(id, 1, "move", ops))
        .unwrap();
    let samples = write(&mut e, id, 2, Format::Samples, true);
    let thoughts = samples
        .lines()
        .map(|s| serde_json::from_str::<Value>(s).unwrap())
        .filter(|v| v["kind"] == "reflection")
        .collect::<Vec<_>>();
    assert_eq!(thoughts.len(), 1, "{samples}");
    assert_eq!(thoughts[0]["at"], 1002);
    assert_eq!(thoughts[0]["content"], "旧注。");
    assert_eq!(thoughts[0]["anchor"]["quote"], "船泊。");
}

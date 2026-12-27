use serde_json::{Value, json};
use yanzhou_engine::Engine;

fn book(engine: &mut Engine, body: &str) -> Value {
    let project = engine.call("book.create",json!({
        "details":{"title":"渡口","genre":"其他","goal":0,"cover":"ink","synopsis":"私密简介"},
        "recording":true,"origin":"original",
        "chapters":[{"title":"第十二章　晚舟","body":body},{"title":"第二章","body":"最后一页"}]
    })).unwrap();
    json!({"id":project["doc"]["id"],"revision":project["revision"],"chapter":project["doc"]["active"],"dropNumber":true,"typesetting":"original"})
}
fn mark(request: &Value, proof: &Value) -> Value {
    json!({"request":request, "destination":"qidian","digest":proof["digest"],"stage":"published"})
}
fn list(engine: &mut Engine, req: &Value) -> Value {
    engine
        .call("publication.list", json!({"id":req["id"]}))
        .unwrap()["items"]
        .clone()
}
#[test]
fn every_format_starts_from_the_same_private_note_projection() {
    let mut engine = Engine::memory(false).unwrap();
    let raw =
        "  秋风。 // 准备离开\n// @沈砚：不识水性\n\nhttps://example.org/ 　\n　／／时间线\n🛶。";
    let mut req = book(&mut engine, raw);
    for (format, expected) in [
        ("original", "  秋风。\n\nhttps://example.org/ 　\n🛶。"),
        ("indented", "　　秋风。\n　　https://example.org/\n　　🛶。"),
        ("compact", "秋风。\nhttps://example.org/\n🛶。"),
        ("spaced", "秋风。\n\nhttps://example.org/\n\n🛶。"),
    ] {
        req["typesetting"] = json!(format);
        let proof = engine.call("publication.prepare", req.clone()).unwrap();
        assert_eq!(proof["body"], expected);
        assert_eq!(proof["title"], "晚舟");
        assert_eq!(proof["hidden"], 3);
        assert_eq!(
            proof["words"],
            expected.chars().filter(|c| !c.is_whitespace()).count()
        );
        assert!(!proof.to_string().contains("沈砚"));
    }
    let original = engine
        .call(
            "chapter.read",
            json!({"id":req["id"],"chapter":req["chapter"],"revision":1}),
        )
        .unwrap();
    assert_eq!(original["body"], raw);
    let notes = book(&mut engine, "// 只有思路");
    let proof = engine.call("publication.prepare", notes.clone()).unwrap();
    assert_eq!(proof["words"], 0);
    assert!(
        engine
            .call("publication.mark", mark(&notes, &proof))
            .is_err()
    );
}

#[test]
fn receipts_require_the_reviewed_version_and_do_not_overwrite_another_window() {
    let mut engine = Engine::memory(false).unwrap();
    let request = book(&mut engine, "正文。\n// 私密");
    let proof = engine.call("publication.prepare", request.clone()).unwrap();
    let mut edit = mark(&request, &proof);
    edit["digest"] = json!("stale");
    assert!(engine.call("publication.mark", edit.clone()).is_err());
    edit["digest"] = proof["digest"].clone();
    edit["stage"] = json!("planned");
    assert!(engine.call("publication.mark", edit.clone()).is_err());
    edit["plannedAt"] = json!(2000000000000u64);
    let first = engine.call("publication.mark", edit.clone()).unwrap()["items"][0].clone();
    assert_eq!(first["plannedAt"], edit["plannedAt"]);
    assert!(!first.to_string().contains("正文"));
    assert!(!first.to_string().contains("私密"));
    assert_eq!(
        engine
            .call("publication.mark", edit.clone())
            .unwrap_err()
            .code,
        "stale_receipt"
    );
    edit["previous"] = first["token"].clone();
    edit["stage"] = json!("published");
    edit["plannedAt"] = Value::Null;
    let second = engine.call("publication.mark", edit.clone()).unwrap()["items"][0].clone();
    assert_ne!(first["token"], second["token"]);
    edit["stage"] = Value::Null;
    assert_eq!(
        engine
            .call("publication.mark", edit.clone())
            .unwrap_err()
            .code,
        "stale_receipt"
    );
    assert_eq!(list(&mut engine, &request), json!([second]));
    edit["previous"] = second["token"].clone();
    engine.call("publication.mark", edit).unwrap();
    assert_eq!(list(&mut engine, &request), json!([]));

    engine.call("manuscript.commit",json!({
        "id":request["id"],"revision":1,"session":"author","requestId":"edited",
        "steps":[{"at":1000,"op":{"type":"edit","chapter":request["chapter"],"via":"composition",
        "before":{"head":0,"anchor":0},"after":{"head":1,"anchor":1},"changes":[{"from":0,"removed":"","inserted":"新"}]}}]
    })).unwrap();
    assert!(
        engine
            .call("publication.mark", mark(&request, &proof))
            .is_err()
    );
    assert_eq!(list(&mut engine, &request), json!([]));
}

#[test]
fn reopening_an_existing_v3_library_retains_books_and_removing_a_chapter_clears_its_receipt() {
    let dir = tempfile::tempdir().unwrap();
    let mut engine = Engine::open(dir.path()).unwrap();
    let req = book(&mut engine, "第一行。");
    let id = &req["id"];
    let proof = engine.call("publication.prepare", req.clone()).unwrap();
    drop(engine);
    rusqlite::Connection::open(dir.path().join("studio.sqlite3"))
        .unwrap()
        .execute_batch("DROP TABLE publications; PRAGMA user_version=3;")
        .unwrap();
    let mut engine = Engine::open(dir.path()).unwrap();
    assert_eq!(
        engine.call("publication.prepare", req.clone()).unwrap(),
        proof
    );
    engine.call("publication.mark", mark(&req, &proof)).unwrap();
    drop(engine);
    let mut engine = Engine::open(dir.path()).unwrap();
    assert_eq!(list(&mut engine, &req)[0]["stage"], "published");
    let current = engine.call("book.open", json!({"id":id})).unwrap();
    assert_eq!(current["revision"], 1);
    engine
        .call(
            "manuscript.commit",
            json!({"id":id,"session":"author","revision":1,"requestId":"remove",
              "steps":[{"at":2000,"op":{"type":"remove","chapter":req["chapter"]}}]
            }),
        )
        .unwrap();
    assert_eq!(list(&mut engine, &req), json!([]));
}

use serde_json::{Value, json};
use yanzhou_engine::Engine;
fn book(e: &mut Engine, name: &str) -> Value {
    e.call(
        "book.create",
        json!({
          "details":{"title":name,"genre":"奇幻","cover":"ink","goal":0,"synopsis":""},
          "origin":"original","recording":true,"chapters":[{"title":"第一章","body":"城门已关。"}]
        }),
    )
    .unwrap()
}
fn task(p: &Value) -> Value {
    json!({"id":"arch","chapter":p["doc"]["active"],"kind":"place","text":"回到石拱桥","source":"author","status":"open","createdAt":123456})
}
#[test]
fn v4_followups_survive_restart_and_do_not_touch_the_manuscript_or_its_journal() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("studio.sqlite3");
    let mut engine = Engine::open(dir.path()).unwrap();
    let first = book(&mut engine, "北城");
    let second = book(&mut engine, "南城");
    let id = &first["doc"]["id"];
    let key = json!({"id":id});
    drop(engine);
    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute_batch("DROP TABLE followups; PRAGMA user_version=4;")
        .unwrap();
    let n = |db: &rusqlite::Connection| {
        db.query_row("SELECT count(*) FROM events", [], |r| r.get::<_, u32>(0))
            .unwrap()
    };
    let initial = n(&db);
    drop(db);
    let mut e = Engine::open(dir.path()).unwrap();
    let draft = json!({"id":id,"generation":0,"items":[task(&first)]});
    let data = e.call("assistant.remember", draft.clone()).unwrap();
    assert_eq!(data["generation"], 1);
    assert_eq!(data, e.call("assistant.remember", draft.clone()).unwrap());
    let stale = e
        .call(
            "assistant.remember",
            json!({"id":id,"generation":0,"items":[]}),
        )
        .unwrap_err();
    assert_eq!(stale.code, "follow_conflict");
    drop(e);
    let mut e = Engine::open(dir.path()).unwrap();
    assert_eq!(e.call("book.open", key.clone()).unwrap(), first);
    assert_eq!(e.call("assistant.followups", key.clone()).unwrap(), data);
    assert_eq!(
        e.call("assistant.followups", json!({"id":second["doc"]["id"]}))
            .unwrap()["items"],
        json!([])
    );
    assert_eq!(n(&rusqlite::Connection::open(&path).unwrap()), initial);
    e.call("book.trash", json!({"id":id,"revision":1,"enabled":true}))
        .unwrap();
    assert!(e.call("assistant.followups", key.clone()).is_err());
    assert!(e.call("assistant.remember", draft).is_err());
    e.call("book.trash", json!({"id":id,"revision":2,"enabled":false}))
        .unwrap();
    assert_eq!(e.call("assistant.followups", key).unwrap(), data);
    e.call("book.trash", json!({"id":id,"revision":3,"enabled":true}))
        .unwrap();
    e.call("book.erase", json!({"id":id,"revision":4})).unwrap();
    let db = rusqlite::Connection::open(path).unwrap();
    assert_eq!(
        db.query_row("SELECT count(*) FROM followups", [], |r| r.get::<_, u32>(0))
            .unwrap(),
        0
    );
}
#[test]
fn malformed_records_cannot_overwrite_existing_items() {
    let mut e = Engine::memory(false).unwrap();
    let b = book(&mut e, "失物");
    let id = &b["doc"]["id"];
    let item = task(&b);
    let save = |items: Value| json!({"id":id,"generation":1,"items":items});
    let original = e
        .call(
            "assistant.remember",
            json!({"id":id,"generation":0,"items":[item]}),
        )
        .unwrap();
    for (key, value) in [
        ("status", "suggested"),
        ("status", "invalid"),
        ("text", "  "),
        ("id", "invalid!"),
        ("source", "chat"),
        ("chapter", "/wrong"),
        ("key", "forbidden"),
    ] {
        let mut bad = item.clone();
        bad[key] = json!(value);
        assert!(e.call("assistant.remember", save(json!([bad]))).is_err());
    }
    assert!(
        e.call("assistant.remember", save(json!([item, item])))
            .is_err()
    );
    assert_eq!(
        e.call("assistant.followups", json!({"id":id})).unwrap(),
        original
    );
}

#[test]
fn local_commitments_and_suggested_threads_never_enter_exports_or_training() {
    use yanzhou_engine::{
        archive::SampleOptions,
        output::{ExportFile, Format},
    };
    let mut engine = Engine::memory(false).unwrap();
    let novel = book(&mut engine, "城外");
    let id = novel["doc"]["id"].as_str().unwrap();
    let chapter = &novel["doc"]["active"];
    engine
        .call(
            "manuscript.commit",
            json!({
                "id":id, "revision":1,"session":"session","requestId":"rain","steps":[{
                    "at":5,"op":{"type":"edit","chapter":chapter,"via":"composition",
                      "changes":[{"from":0,"removed":"","inserted":"雨停了。"}],
                      "before":{"anchor":0,"head":0},"after":{"anchor":4,"head":4}}
                }]
            }),
        )
        .unwrap();
    // Even the broadest export options may only include the manuscript
    // and its writing history. A private follow-up is neither of those.
    let export = |engine: &mut Engine| {
        [
            Format::Txt,
            Format::Md,
            Format::Json,
            Format::Jsonl,
            Format::Activities,
            Format::Samples,
        ]
        .map(|format| {
            let mut buf = Vec::new();
            engine
                .write_export(
                    ExportFile {
                        id: id.into(),
                        revision: 2,
                        format,
                        include_cards: true,
                        options: Some(SampleOptions {
                            include_imports: true,
                            include_reflections: true,
                            include_research: true,
                            by_paragraph: true,
                        }),
                    },
                    &mut buf,
                )
                .unwrap();
            assert!(!buf.is_empty(), "{format:?}");
            buf
        })
    };
    let before = export(&mut engine);
    let suggestion = json!({"id":"unsettled","chapter":chapter,"kind":"thread","text":"追查城外的失踪案","source":"story","status":"suggested","createdAt":124});
    let saved = engine
        .call(
            "assistant.remember",
            json!({"id":id,"generation":0,"items":[task(&novel),suggestion]}),
        )
        .unwrap();
    assert_eq!(saved["items"].as_array().unwrap().len(), 2);
    assert_eq!(before, export(&mut engine));
}

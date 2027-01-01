use serde_json::{Value, json};
use yanzhou_engine::Engine;

fn book(e: &mut Engine, name: &str) -> Value {
    e.call(
        "book.create",
        json!({
            "details":{"title":name,"genre":"奇幻","cover":"ink","goal":0,"synopsis":""},
            "recording":false,"origin":"original","chapters":[{"title":"开头","body":"雾很大。"}]
        }),
    )
    .unwrap()
}
fn commit(id: &Value, generation: u32, n: u32) -> Value {
    json!({"id":id,"generation":generation,"client":"local1","lane":"scope1","shared":false,
        "active":"fog","head":{"id":"fog","lane":"scope1","title":"沈霜过渡口","state":"open",
        "updatedAt":123,"turns":n,"linked":["f1"],"tasks":[],"memories":[{"ordinal":1,"kind":"place","text":"青桐渡"}]},
        "exchange":{"id":format!("q{n}"),"ordinal":n,"question":"雾里有谁？","answer":"未定。","state":"answered"}})
}
fn recall(id: &Value, generation: u32) -> Value {
    json!({"id":id,"generation":generation,"topic":"fog"})
}
#[test]
fn migrate_and_reopen_without_manuscript_changes_or_cross_book_reads() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("studio.sqlite3");
    let mut e = Engine::open(dir.path()).unwrap();
    let a = book(&mut e, "江上");
    let b = book(&mut e, "山中");
    drop(e);
    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute_batch("DROP TABLE topic_turns; DROP TABLE topic_heads; DROP TABLE topic_desks; PRAGMA user_version=5;").unwrap();
    let count = |db: &rusqlite::Connection| {
        db.query_row("SELECT count(*) FROM events", [], |r| r.get::<_, u32>(0))
            .unwrap()
    };
    let before = count(&db);
    drop(db);
    let id = &a["doc"]["id"];
    let key = json!({"id":id});
    let mut e = Engine::open(dir.path()).unwrap();
    let mut first = commit(id, 0, 1);
    first["exchange"]["state"] = json!("running");
    first["exchange"]["answer"] = json!("");
    let receipt = e.call("assistant.checkpoint", first.clone()).unwrap();
    assert_eq!(receipt, json!({"generation":1}));
    assert_eq!(
        receipt,
        e.call("assistant.checkpoint", first.clone()).unwrap()
    );
    let changed = commit(id, 0, 1);
    let err = e.call("assistant.checkpoint", changed).unwrap_err();
    assert_eq!(err.code, "topic_conflict");
    drop(e);
    let mut e = Engine::open(dir.path()).unwrap();
    assert_eq!(
        e.call("assistant.recall", recall(id, 1)).unwrap()["turns"][0],
        first["exchange"]
    );
    let answered = commit(id, 1, 1);
    e.call("assistant.checkpoint", answered.clone()).unwrap();
    assert!(e.call("assistant.recall", recall(id, 1)).is_err());
    assert_eq!(
        e.call("assistant.recall", recall(id, 2)).unwrap()["turns"][0],
        answered["exchange"]
    );
    assert_eq!(
        e.call("assistant.topics", key.clone()).unwrap()["topics"][0],
        answered["head"]
    );
    assert!(
        e.call("assistant.recall", recall(&b["doc"]["id"], 2))
            .is_err()
    );
    assert_eq!(
        e.call("assistant.topics", json!({"id":b["doc"]["id"]}))
            .unwrap()["topics"],
        json!([])
    );
    assert_eq!(e.call("book.open", key.clone()).unwrap(), a);
    assert_eq!(count(&rusqlite::Connection::open(&path).unwrap()), before);
    e.call("book.trash", json!({"id":id,"revision":1,"enabled":true}))
        .unwrap();
    assert!(e.call("assistant.topics", key).is_err());
    assert!(e.call("assistant.recall", recall(id, 2)).is_err());
    assert!(e.call("assistant.checkpoint", commit(id, 2, 2)).is_err());
    e.call("book.erase", json!({"id":id,"revision":2})).unwrap();
    let db = rusqlite::Connection::open(&path).unwrap();
    for table in ["topic_desks", "topic_heads", "topic_turns"] {
        assert_eq!(
            db.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r
                .get::<_, u32>(0))
                .unwrap(),
            0
        );
    }
}
#[test]
fn pages_preserve_order_and_forget_is_atomic() {
    let mut e = Engine::memory(false).unwrap();
    let a = book(&mut e, "江上");
    let id = &a["doc"]["id"];
    for n in 1..=45 {
        e.call("assistant.checkpoint", commit(id, n - 1, n))
            .unwrap();
    }
    let mut query = recall(id, 45);
    let latest = e.call("assistant.recall", query.clone()).unwrap();
    assert_eq!(latest["more"], true);
    assert_eq!(latest["turns"][0]["ordinal"], 6);
    query["before"] = json!(6);
    let older = e.call("assistant.recall", query).unwrap();
    assert_eq!(older["more"], false);
    assert_eq!(older["turns"].as_array().unwrap().len(), 5);
    let mut invalid = commit(id, 45, 46);
    invalid["exchange"]["id"] = json!("q1");
    assert!(e.call("assistant.checkpoint", invalid).is_err());
    assert!(e.call("assistant.checkpoint", commit(id, 45, 47)).is_err());
    let mut overwrite = commit(id, 45, 45);
    overwrite["exchange"]["answer"] = json!("另一个答案");
    assert!(e.call("assistant.checkpoint", overwrite).is_err());
    let mut bad = commit(id, 45, 46);
    bad["exchange"]["apiKey"] = json!("not allowed");
    assert!(e.call("assistant.checkpoint", bad).is_err());
    let mut erase = json!({"id":id,"generation":45,"client":"local1","lane":"scope1","shared":false,"forget":"fog","active":"fog"});
    assert!(e.call("assistant.checkpoint", erase.clone()).is_err());
    assert_eq!(e.call("assistant.recall", recall(id, 45)).unwrap(), latest);
    erase["active"] = Value::Null;
    e.call("assistant.checkpoint", erase).unwrap();
    assert!(e.call("assistant.recall", recall(id, 46)).is_err());
    assert_eq!(
        e.call("assistant.topics", json!({"id":id})).unwrap()["topics"],
        json!([])
    );
}

#[test]
fn continuation_trail_accepts_only_distinct_intermediate_ordinals() {
    let mut e = Engine::memory(false).unwrap();
    let id = &book(&mut e, "青桐渡")["doc"]["id"];
    for n in 1..=3 {
        let mut step = commit(id, n - 1, n);
        step["exchange"]["state"] = json!("waiting");
        e.call("assistant.checkpoint", step).unwrap();
    }
    let mut next = commit(id, 3, 4);
    next["head"]["state"] = json!("waiting");
    next["exchange"]["state"] = json!("waiting");
    next["head"]["tasks"] = json!([{"id":"q4","ordinal":4,"root":1,"state":"waiting","mode":"talk","series":false,"merge":false,"jobs":[],"choices":["东岸","西岸"]}]);
    for invalid in [vec![0], vec![1], vec![3, 2], vec![2, 2], vec![4], vec![5]] {
        next["head"]["tasks"][0]["trail"] = json!(invalid);
        assert!(e.call("assistant.checkpoint", next.clone()).is_err());
    }
    next["head"]["tasks"][0]["trail"] = json!([2, 3]);
    e.call("assistant.checkpoint", next).unwrap();
    let state = e.call("assistant.topics", json!({"id":id})).unwrap();
    assert_eq!(state["generation"], 4);
    assert_eq!(state["topics"][0]["tasks"][0]["trail"], json!([2, 3]));
}

#[test]
fn rare_object_survives_more_than_a_page_of_common_person_and_place_matches() {
    let mut e = Engine::memory(false).unwrap();
    let id = &book(&mut e, "渡口")["doc"]["id"];
    for n in 1..=55 {
        let mut step = commit(id, n - 1, n);
        let sentence = if n == 2 {
            "扳指是张七留下的。".to_owned()
        } else {
            format!("沈霜在渡口的第{n}天。")
        };
        step["head"]["memories"] = json!([{"ordinal":n,"kind":"event","text":sentence}]);
        step["exchange"]["question"] = json!(sentence);
        e.call("assistant.checkpoint", step).unwrap();
    }
    let hits = e.call("assistant.lookup",json!({"id":id,"client":"local1","lane":"scope1","generation":55,"words":["沈霜","霜在","在渡","渡口","扳指"]})).unwrap();
    assert_eq!(hits.as_array().unwrap().len(), 24);
    assert_eq!(hits[0]["memory"]["ordinal"], 2);
    assert_eq!(hits[1]["memory"]["ordinal"], 55);
}

#[test]
fn author_index_survives_migration_and_eviction_but_obeys_scope_and_erasure() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("studio.sqlite3");
    let mut e = Engine::open(dir.path()).unwrap();
    let id = &book(&mut e, "故城")["doc"]["id"];
    let other = &book(&mut e, "北山")["doc"]["id"];
    let mut first = commit(id, 0, 1);
    first["head"]["memories"] = json!([
    {"ordinal":1,"kind":"person","text":"𠮷宁把 Moonlight 放在渡口。"},
    {"ordinal":1,"kind":"proposal","text":"小鹭曾建议把酒杯打碎。"}]);
    e.call("assistant.checkpoint", first).unwrap();
    e.call("assistant.checkpoint", commit(other, 0, 1)).unwrap();
    drop(e);
    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute_batch("DROP TABLE topic_words; DROP TABLE topic_facts; PRAGMA user_version=6;")
        .unwrap();
    drop(db);
    let mut e = Engine::open(dir.path()).unwrap();
    let mut query = json!({"id":id,"client":"local1","lane":"scope1","generation":1,"words":["𠮷宁","moonlight","酒杯"]});
    let hits = e.call("assistant.lookup", query.clone()).unwrap();
    assert_eq!(hits.as_array().unwrap().len(), 1);
    assert!(hits[0]["memory"]["text"].as_str().unwrap().contains("渡口"));
    let mut other_query = query.clone();
    other_query["id"] = other.clone();
    assert_eq!(e.call("assistant.lookup", other_query).unwrap(), json!([]));
    let mut lost = commit(id, 1, 2);
    lost["head"]["memories"] = json!([]);
    e.call("assistant.checkpoint", lost).unwrap();
    assert_eq!(
        e.call("assistant.lookup", query.clone()).unwrap_err().code,
        "topic_conflict"
    );
    query["generation"] = json!(2);
    assert_eq!(e.call("assistant.lookup", query.clone()).unwrap(), hits);
    for k in ["client", "lane"] {
        let mut x = query.clone();
        x[k] = json!("other");
        assert_eq!(
            e.call("assistant.lookup", x).unwrap_err().code,
            "topic_conflict"
        );
    }
    let mut wrong = query.clone();
    wrong["topic"] = json!("other");
    assert_eq!(e.call("assistant.lookup", wrong).unwrap(), json!([]));
    let mut retired = commit(id, 2, 2);
    retired["head"]["state"] = json!("closed");
    retired["exchange"] = Value::Null;
    retired["active"] = Value::Null;
    e.call("assistant.checkpoint", retired).unwrap();
    query["generation"] = json!(3);
    assert_eq!(
        e.call("assistant.lookup", query.clone()).unwrap(),
        json!([])
    );
    e.call("assistant.checkpoint",json!({"id":id,"generation":3,"client":"local1","lane":"scope1","shared":false,"forget":"fog"})).unwrap();
    drop(e);
    let db = rusqlite::Connection::open(path).unwrap();
    for name in ["topic_turns", "topic_words", "topic_facts"] {
        let sql = format!("SELECT count(*) FROM {name} WHERE project=?1");
        assert_eq!(
            db.query_row(&sql, [id.as_str().unwrap()], |r| r.get::<_, u32>(0))
                .unwrap(),
            0
        );
        assert!(
            db.query_row(&sql, [other.as_str().unwrap()], |r| r.get::<_, u32>(0))
                .unwrap()
                > 0
        );
    }
}

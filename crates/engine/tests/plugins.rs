use serde_json::{Value, json};
use std::sync::Mutex;
use yanzhou_engine::{Engine, Host, Input};

fn book(e: &mut Engine, name: &str) -> Value {
    e.call("book.create",json!({
        "details":{"title":name,"genre":"奇幻","cover":"ink","goal":0,"synopsis":""},
        "recording":true,"origin":"original","chapters":[{"title":"起","body":"船过雾门。\n// 只有作者知道的秘密"}]
    })).unwrap()["doc"]["id"].clone()
}
fn test(id: &Value, base: Value, k: i64) -> Value {
    json!({"id":id,"client":"model_a","base":base,
        "spec":{"api":1,"id":"echo","title":"回声","description":"灯字计数",
            "source":format!("text.matches('灯').count() as i64 * {k}"),
            "tests":[{"input":{"text":"灯灯"},"expect":k*2},{"input":{},"expect":0}]}})
}
fn publish(id: &Value, ticket: &Value) -> Value {
    json!({"id":id,"client":"model_a","ticket":ticket["ticket"]})
}
fn target(id: &Value, entry: &Value) -> Value {
    json!({"id":id,"key":"echo","revision":entry["revision"]})
}
fn run(id: &Value, entry: &Value) -> Value {
    json!({"target":target(id,entry),"input":{"text":"灯灯灯"},"pause":false,"client":"model_a"})
}
#[test]
fn independent_windows_cannot_publish_each_others_tests_or_replay_old_tickets() {
    let dir = tempfile::tempdir().unwrap();
    let mut first = Engine::open(dir.path()).unwrap();
    let id = book(&mut first, "甲");
    let other = book(&mut first, "乙");
    let mut second = Engine::open(dir.path()).unwrap();
    let one = first
        .call("assistant.pluginTest", test(&id, Value::Null, 1))
        .unwrap();
    let two = second
        .call("assistant.pluginTest", test(&id, Value::Null, 2))
        .unwrap();
    let request = publish(&id, &one);
    assert!(
        second
            .call("assistant.pluginPublish", request.clone())
            .is_err()
    );
    assert!(
        first
            .call("assistant.pluginPublish", publish(&other, &one))
            .is_err()
    );
    let mut wrong = request.clone();
    wrong["client"] = json!("model_b");
    assert!(first.call("assistant.pluginPublish", wrong).is_err());
    assert_eq!(
        second.call("assistant.plugins", json!({"id":id})).unwrap(),
        json!([])
    );
    let info = first
        .call("assistant.pluginPublish", request.clone())
        .unwrap();
    assert!(first.call("assistant.pluginPublish", request).is_err());
    assert_eq!(
        second
            .call("assistant.pluginPublish", publish(&id, &two))
            .unwrap_err()
            .code,
        "stale"
    );
    assert!(
        first
            .call("assistant.pluginRun", run(&other, &info))
            .is_err()
    );
    assert!(
        second
            .call("assistant.pluginSource", target(&other, &info))
            .is_err()
    );
    let mut mixed = run(&id, &info);
    mixed["client"] = json!("model_b");
    assert!(first.call("assistant.pluginRun", mixed).is_err());
    let mut forged = run(&id, &info);
    forged["pause"] = json!(true);
    assert!(first.call("assistant.pluginRun", forged).is_err());
    let mut bad = test(&id, info["revision"].clone(), 2);
    bad["spec"]["tests"][0]["expect"] = json!(0);
    assert!(
        second
            .call("assistant.pluginTest", bad)
            .unwrap_err()
            .message
            .contains("实际 4")
    );
    assert_eq!(
        first.call("assistant.pluginRun", run(&id, &info)).unwrap()["output"]["value"],
        3
    );
    let candidate = second
        .call(
            "assistant.pluginTest",
            test(&id, info["revision"].clone(), 3),
        )
        .unwrap();
    let mut row = first
        .call(
            "assistant.pluginChange",
            json!({"target":target(&id,&info),"action":"onPause"}),
        )
        .unwrap()[0]
        .clone();
    assert!(
        second
            .call("assistant.pluginPublish", publish(&id, &candidate))
            .is_err()
    );
    assert!(second.call("assistant.pluginRun", run(&id, &info)).is_err());
    assert_eq!(row["pause"], true);
    let mut req = run(&id, &row);
    req["pause"] = json!(true);
    assert_eq!(
        second.call("assistant.pluginRun", req).unwrap()["output"]["value"],
        3
    );
    let v2 = second
        .call(
            "assistant.pluginTest",
            test(&id, row["revision"].clone(), 2),
        )
        .unwrap();
    row = second
        .call("assistant.pluginPublish", publish(&id, &v2))
        .unwrap();
    assert_eq!(row["previous"], true);
    assert_eq!(row["pause"], false);
    assert_eq!(
        first.call("assistant.pluginRun", run(&id, &row)).unwrap()["output"]["value"],
        6
    );
    drop(first);
    drop(second);
    let mut reopened = Engine::open(dir.path()).unwrap();
    assert_eq!(
        reopened
            .call("assistant.pluginRun", run(&id, &row))
            .unwrap()["output"]["value"],
        6
    );
    let back = reopened
        .call("assistant.pluginRevert", target(&id, &row))
        .unwrap();
    let v3 = reopened
        .call("assistant.pluginPublish", publish(&id, &back))
        .unwrap();
    assert_ne!(v3["revision"], info["revision"]);
    assert_eq!(
        reopened.call("assistant.pluginRun", run(&id, &v3)).unwrap()["output"]["value"],
        3
    );
    let disabled = reopened
        .call(
            "assistant.pluginChange",
            json!({"target":target(&id,&v3),"action":"disable"}),
        )
        .unwrap();
    assert!(
        reopened
            .call("assistant.pluginRun", run(&id, &disabled[0]))
            .is_err()
    );
    let gone = reopened
        .call(
            "assistant.pluginChange",
            json!({"target":target(&id,&disabled[0]),"action":"remove"}),
        )
        .unwrap();
    assert_eq!(gone, json!([]));
    assert!(reopened.call("assistant.pluginRun", run(&id, &v3)).is_err());
}

#[test]
fn migration_host_dispatch_book_erasure_and_training_isolation() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("studio.sqlite3");
    let mut e = Engine::open(dir.path()).unwrap();
    let id = book(&mut e, "渡口");
    drop(e);
    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute_batch(
        "DROP TABLE assistant_plugins; DROP TABLE assistant_plugin_epoch; PRAGMA user_version=7;",
    )
    .unwrap();
    let events = || {
        db.query_row("SELECT count(*) FROM events", [], |r| r.get::<_, i32>(0))
            .unwrap()
    };
    let before = events();
    let host = Mutex::new(Host::new(dir.path().into()));
    let call = |method: &str, data: Value| {
        let mut out = vec![];
        Host::dispatch(
            &host,
            method,
            Input::Bytes(&serde_json::to_vec(&data).unwrap()),
            &mut out,
        )?;
        Ok::<Value, yanzhou_engine::Fault>(serde_json::from_slice(&out).unwrap())
    };
    let lost = call("assistant.pluginTest", test(&id, Value::Null, 1)).unwrap();
    call("system.reload", json!({})).unwrap();
    assert!(call("assistant.pluginPublish", publish(&id, &lost)).is_err());
    let active = call("assistant.pluginTest", test(&id, Value::Null, 1)).unwrap();
    let info = call("assistant.pluginPublish", publish(&id, &active)).unwrap();
    let mut unauthorised = run(&id, &info);
    unauthorised["path"] = json!("/bad");
    assert!(call("assistant.pluginRun", unauthorised).is_err());
    assert_eq!(
        call("assistant.pluginRun", run(&id, &info)).unwrap()["output"]["value"],
        3
    );
    let snapshot = call("book.snapshot", json!({"id":id,"revision":1}))
        .unwrap()
        .to_string();
    assert!(!snapshot.contains("回声"));
    assert!(snapshot.contains("船过雾门。"));
    assert!(snapshot.contains("只有作者知道的秘密"));
    assert_eq!(
        call("book.open", json!({"id":id})).unwrap()["doc"]["id"],
        id
    );
    assert_eq!(events(), before);
    let trash = call("book.trash", json!({"id":id,"revision":1,"enabled":true})).unwrap();
    assert!(call("assistant.pluginRun", run(&id, &info)).is_err());
    call("book.erase", json!({"id":id,"revision":trash["revision"]})).unwrap();
    let count: i32 = db
        .query_row(
            "SELECT count(*) FROM assistant_plugins WHERE project=?1",
            [id.as_str().unwrap()],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count, 0);
}

#[test]
fn test_only_revocation_deletion_and_local_rollback_are_enforced_by_host() {
    let dir = tempfile::tempdir().unwrap();
    let mut first = Engine::open(dir.path()).unwrap();
    let mut other = Engine::open(dir.path()).unwrap();
    let id = book(&mut first, "落雨");
    let mut preview = test(&id, Value::Null, 1);
    preview["testOnly"] = json!(true);
    let result = first.call("assistant.pluginTest", preview).unwrap();
    assert_eq!(result["tests"], 2);
    assert!(result["ticket"].is_null());
    assert!(
        first
            .call("assistant.pluginPublish", publish(&id, &result))
            .is_err()
    );
    let mut invalid = test(&id, Value::Null, 1);
    invalid["spec"]["tests"][0]["input"]["a"] = json!(9007199254740992_i64);
    assert!(first.call("assistant.pluginTest", invalid).is_err());

    let old = other
        .call("assistant.pluginTest", test(&id, Value::Null, 4))
        .unwrap();
    let one = first
        .call("assistant.pluginTest", test(&id, Value::Null, 1))
        .unwrap();
    let row = first
        .call("assistant.pluginPublish", publish(&id, &one))
        .unwrap();
    let two = first
        .call(
            "assistant.pluginTest",
            test(&id, row["revision"].clone(), 2),
        )
        .unwrap();
    let row = first
        .call("assistant.pluginPublish", publish(&id, &two))
        .unwrap();
    let list = first
        .call(
            "assistant.pluginChange",
            json!({"target":target(&id,&row),"action":"disconnect"}),
        )
        .unwrap();
    let row = &list[0];
    assert!(first.call("assistant.pluginRun", run(&id, row)).is_err());
    let mut forged = test(&id, row["revision"].clone(), 3);
    forged["client"] = json!("");
    assert!(first.call("assistant.pluginTest", forged).is_err());
    let back = first
        .call("assistant.pluginRevert", target(&id, row))
        .unwrap();
    let mut commit = publish(&id, &back);
    commit["client"] = json!("");
    let row = first.call("assistant.pluginPublish", commit).unwrap();
    assert_eq!(row["client"], "");
    assert!(first.call("assistant.pluginRun", run(&id, &row)).is_err());
    let mut local = run(&id, &row);
    local["client"] = Value::Null;
    assert_eq!(
        first.call("assistant.pluginRun", local).unwrap()["output"]["value"],
        3
    );
    first
        .call(
            "assistant.pluginChange",
            json!({"target":target(&id,&row),"action":"remove"}),
        )
        .unwrap();
    assert_eq!(
        other
            .call("assistant.pluginPublish", publish(&id, &old))
            .unwrap_err()
            .code,
        "stale"
    );
    let fresh = other
        .call("assistant.pluginTest", test(&id, Value::Null, 3))
        .unwrap();
    other
        .call("assistant.pluginPublish", publish(&id, &fresh))
        .unwrap();
}

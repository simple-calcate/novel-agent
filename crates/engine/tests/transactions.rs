use serde_json::{Value, json};
use yanzhou_engine::{Engine, model::*};

fn project(e: &mut Engine, record: bool) -> Project {
    serde_json::from_value(
        e.call(
            "book.create",
            json!({
                "origin":"original", "recording":record,
                "details":{"title":"入海","genre":"奇幻","goal":45000,"cover":"jade","synopsis":""},
                "chapters":[{"title":"一","body":"江🚣水\n云"}],
            }),
        )
        .unwrap(),
    )
    .unwrap()
}
fn edit(ch: &str, from: usize, removed: &str, inserted: &str) -> Value {
    json!({"type":"edit","chapter":ch,"via":"composition",
        "changes":[{"from":from,"inserted":inserted,"removed":removed}],
        "before":{"anchor":0,"head":0},"after":{"anchor":1,"head":1}})
}
fn batch(p: &Project, req: &str, ops: Vec<Value>) -> Value {
    let steps: Vec<_> = ops
        .into_iter()
        .enumerate()
        .map(|(i, op)| json!({"at":108+i,"op":op}))
        .collect();
    json!({"id":p.doc.id,"session":"session","revision":p.revision,"requestId":req,"steps":steps})
}
fn reread(e: &mut Engine, p: &Project) -> Project {
    serde_json::from_value(e.call("book.open", json!({"id":p.doc.id})).unwrap()).unwrap()
}
fn snapshot(e: &mut Engine, p: &Project) -> Value {
    e.call(
        "book.snapshot",
        json!({"id":p.doc.id,"revision":p.revision}),
    )
    .unwrap()
}
fn history(e: &mut Engine, p: &Project) -> Value {
    e.call("history.list", json!({"id":p.doc.id,"limit":50}))
        .unwrap()
}
fn rows(e: &mut Engine, p: &Project, include: bool) -> Value {
    e.call(
        "history.export",
        json!({"id":p.doc.id,"limit":100,"revision":p.revision,"after":0,"includeCards":include}),
    )
    .unwrap()
}
#[test]
fn a_bulk_import_validates_every_chapter_and_keeps_the_original_order_and_text() {
    let mut e = Engine::memory(false).unwrap();
    let mut book = json!({
        "origin": "imported", "recording": true,
        "details":{"title":"烟雨","genre":"奇幻","goal":0,"cover":"jade","synopsis":""},
        "chapters":[
            {"title":"零","body":"江🚣水。 // 不计字数\n云"},
            {"title":"一","body":"／／ 伏笔"},
            {"title":"二","body":""}
        ]
    });
    for invalid in [
        json!({"title":"　","body":"无题"}),
        json!({"title":"二","body":"回\r车"}),
        json!({"title":"二","body":"空\u{0}格"}),
    ] {
        book["chapters"][2] = invalid;
        assert!(e.call("book.create", book.clone()).is_err());
        assert_eq!(e.call("book.list", json!({})).unwrap(), json!([]));
    }
    book["chapters"][2] = json!({"title":"二","body":""});
    let created: Project =
        serde_json::from_value(e.call("book.create", book.clone()).unwrap()).unwrap();
    let snapshot = snapshot(&mut e, &created);
    let chapters = &created.doc.chapters;
    assert_eq!(created.doc.active, chapters[0].id);
    assert_eq!(chapters.len(), 3);
    for (i, c) in chapters.iter().enumerate() {
        assert_eq!(c.title, book["chapters"][i]["title"]);
        assert_eq!(snapshot["bodies"][&c.id], book["chapters"][i]["body"]);
        assert_eq!(c.words, [5, 0, 0][i]);
    }
    assert_eq!(history(&mut e, &created)["total"], 1);
}

#[test]
fn chapter_read_checks_revision_and_project_before_returning_text() {
    let mut e = Engine::memory(false).unwrap();
    let p = project(&mut e, true);
    let other = project(&mut e, false);
    let c = &p.doc.active;
    let key = json!({"id":p.doc.id,"chapter":c,"revision":p.revision});
    assert_eq!(
        e.call("chapter.read", key.clone()).unwrap()["body"],
        "江🚣水\n云"
    );
    for id in [&other.doc.id, "absent"] {
        let mut wrong_book = key.clone();
        wrong_book["id"] = json!(id);
        assert_eq!(
            e.call("chapter.read", wrong_book).unwrap_err().code,
            "missing"
        );
    }
    let ack = e
        .call(
            "manuscript.commit",
            batch(&p, "read-after-edit", vec![edit(c, 0, "江", "河")]),
        )
        .unwrap();
    assert_eq!(
        e.call("chapter.read", key.clone()).unwrap_err().code,
        "conflict"
    );
    let mut fresh = key;
    fresh["revision"] = ack["revision"].clone();
    assert_eq!(
        e.call("chapter.read", fresh).unwrap(),
        json!({"body":"河🚣水\n云","revision":ack["revision"]})
    );
}
#[test]
fn atomic_replay_handles_unicode_retries_and_revision_conflicts() {
    let mut e = Engine::memory(false).unwrap();
    let p = project(&mut e, true);
    let c = &p.doc.active;
    let steps = vec![
        edit(c, 3, "水", "岸"),
        edit(c, 1, "🚣", "🌄"),
        json!({"type":"checkpoint","chapter":c,"label":"定稿前"}),
    ];
    let request = batch(&p, "req1", steps);
    let first = e.call("manuscript.commit", request.clone()).unwrap();
    assert_eq!(first, e.call("manuscript.commit", request).unwrap());
    assert_eq!(first["words"][c], 4);
    for req in ["req1", "req2"] {
        let conflict = e
            .call(
                "manuscript.commit",
                batch(&p, req, vec![edit(c, 0, "江", "河")]),
            )
            .unwrap_err();
        assert_eq!(conflict.code, "conflict");
    }
    let updated = reread(&mut e, &p);
    let s = snapshot(&mut e, &updated);
    assert_eq!(s["bodies"][c], "江🌄岸\n云");
    let h = history(&mut e, &p);
    assert_eq!(h["total"], 4);
    assert_eq!(
        e.call(
            "history.replay",
            json!({"id":p.doc.id,"seq":h["items"][0]["seq"]})
        )
        .unwrap(),
        s
    );
    let partial = e
        .call(
            "history.replay",
            json!({"id":p.doc.id,"seq":h["items"][2]["seq"]}),
        )
        .unwrap();
    assert_eq!(partial["bodies"][c], "江🚣岸\n云");
    assert_eq!(
        rows(&mut e, &updated, true)["events"][2]["payload"]["step"]["at"],
        109
    );
}
#[test]
fn malformed_second_step_rolls_back_text_history_and_receipt() {
    let mut e = Engine::memory(false).unwrap();
    let p = project(&mut e, true);
    let c = &p.doc.active;
    for bad in [
        edit(c, 2, "", "切开代理对"),
        edit(c, 3, "错误", "新"),
        edit(c, 999, "", "越界"),
        json!({"type":"remove","chapter":c}),
        json!({"type":"move","chapter":c,"index":3}),
    ] {
        assert!(
            e.call(
                "manuscript.commit",
                batch(&p, "r", vec![edit(c, 0, "江", "河"), bad])
            )
            .is_err()
        );
        assert_eq!(reread(&mut e, &p), p);
        assert_eq!(snapshot(&mut e, &p)["bodies"][c], "江🚣水\n云");
        assert_eq!(history(&mut e, &p)["total"], 1);
    }
    e.call(
        "manuscript.commit",
        batch(&p, "r", vec![edit(c, 0, "江", "河")]),
    )
    .unwrap();
}
fn toggle(e: &mut Engine, p: &Project, enabled: bool) -> Project {
    serde_json::from_value(
        e.call(
            "history.record",
            json!({"id":p.doc.id,"revision":p.revision,"enabled":enabled}),
        )
        .unwrap(),
    )
    .unwrap()
}
#[test]
fn pause_is_an_epoch_boundary_and_private_cards_are_redacted_even_from_baselines() {
    let mut e = Engine::memory(false).unwrap();
    let p = project(&mut e, true);
    let pause = toggle(&mut e, &p, false);
    let card = json!({"type":"putCard","card":{"id":"a","category":"reason","title":"私密思路","content":"改用倒叙",
        "chapter":null,"anchor":null,"updatedAt":4}});
    e.call(
        "manuscript.commit",
        batch(
            &pause,
            "one",
            vec![edit(&p.doc.active, 0, "江", "湖"), card.clone()],
        ),
    )
    .unwrap();
    let quiet = reread(&mut e, &p);
    assert_eq!(history(&mut e, &p)["total"], 2);
    assert!(!rows(&mut e, &quiet, true).to_string().contains('湖'));
    let on = toggle(&mut e, &quiet, true);
    e.call(
        "manuscript.commit",
        batch(&on, "two", vec![card, edit(&p.doc.active, 0, "湖", "海")]),
    )
    .unwrap();
    let current = reread(&mut e, &p);
    let raw = rows(&mut e, &current, true).to_string();
    assert!(raw.contains("改用倒叙") && raw.contains('湖'));
    let public = rows(&mut e, &current, false).to_string();
    assert!(
        !public.contains("改用倒叙") && !public.contains("私密思路") && public.contains("omitted")
    );
    let h = history(&mut e, &p);
    assert_eq!(h["items"][0]["epoch"], 2);
    let replay = e
        .call(
            "history.replay",
            json!({"id":p.doc.id,"seq":h["items"][0]["seq"]}),
        )
        .unwrap();
    assert_eq!(replay, snapshot(&mut e, &current));
    assert!(
        e.call(
            "history.clear",
            json!({"id":p.doc.id,"revision":current.revision})
        )
        .is_err()
    );
    let off = toggle(&mut e, &current, false);
    e.call(
        "history.clear",
        json!({"id":p.doc.id,"revision":off.revision}),
    )
    .unwrap();
    assert_eq!(history(&mut e, &p)["total"], 0);
    let final_project = reread(&mut e, &p);
    assert_eq!(replay, snapshot(&mut e, &final_project));
}
#[test]
fn disk_restart_preserves_edits_search_and_permanent_removal() {
    let dir = tempfile::tempdir().unwrap();
    let mut e = Engine::open(dir.path()).unwrap();
    let samples = e.call("book.list", json!({})).unwrap();
    assert_eq!(samples.as_array().unwrap().len(), 3);
    assert!(
        samples
            .as_array()
            .unwrap()
            .iter()
            .all(|s| s["origin"] == "sample" && s["recording"] == false)
    );
    let p = project(&mut e, true);
    let ops = vec![
        json!({"type":"add","id":"second","title":"尾声","after":p.doc.active,"body":"归家的月亮"}),
        json!({"type":"rename","chapter":"second","title":"归处"}),
        json!({"type":"move","chapter":"second","index":0}),
        json!({"type":"remove","chapter":p.doc.active}),
    ];
    e.call("manuscript.commit", batch(&p, "restart", ops))
        .unwrap();
    drop(e);
    let mut e = Engine::open(dir.path()).unwrap();
    let q = reread(&mut e, &p);
    assert_eq!(q.doc.active, "second");
    let hits = e
        .call("library.search", json!({"query":"月亮","id":p.doc.id}))
        .unwrap();
    assert_eq!(hits[0]["chapter"], "second");
    assert!(
        e.call("book.erase", json!({"id":p.doc.id,"revision":q.revision}))
            .is_err()
    );
    let trash = e
        .call(
            "book.trash",
            json!({"id":p.doc.id,"revision":q.revision,"enabled":true}),
        )
        .unwrap();
    assert!(
        e.call("library.search", json!({"query":"月亮","id":p.doc.id}))
            .unwrap()
            .as_array()
            .unwrap()
            .is_empty()
    );
    e.call(
        "book.erase",
        json!({"id":p.doc.id,"revision":trash["revision"]}),
    )
    .unwrap();
    assert!(e.call("book.open", json!({"id":p.doc.id})).is_err());
    assert_eq!(history(&mut e, &p)["total"], 0);
}

#[test]
fn snapshots_are_incremental_epoch_scoped_and_removed_on_privacy_reset() {
    use rusqlite::Connection;
    let dir = tempfile::tempdir().unwrap();
    let mut e = Engine::open(dir.path()).unwrap();
    let p = project(&mut e, true);
    let a = p.doc.active.clone();
    let run = |e: &mut Engine, k: &str, mut steps: Vec<Value>| {
        let current = reread(e, &p);
        let active = steps
            .iter()
            .rev()
            .find_map(|action| match action["type"].as_str() {
                Some("add") => action["id"].as_str(),
                Some("visit") => action["chapter"].as_str(),
                _ => None,
            })
            .unwrap_or(&current.doc.active)
            .to_string();
        while steps.len() < 512 {
            steps.push(json!({"type":"gesture","chapter":active,"name":"blur"}));
        }
        e.call("manuscript.commit", batch(&current, k, steps))
            .unwrap();
        let after = reread(e, &p);
        let snap = snapshot(e, &after);
        let h = history(e, &after);
        assert_eq!(
            e.call(
                "history.replay",
                json!({"id":p.doc.id,"seq":h["items"][0]["seq"]})
            )
            .unwrap(),
            snap
        );
        (h["items"][0]["seq"].as_u64().unwrap(), snap)
    };
    let (first_seq, first) = run(
        &mut e,
        "a",
        vec![
            edit(&a, 0, "江", "河"),
            json!({"type":"add","id":"b","title":"二","body":"故乡"}),
        ],
    );
    let (second_seq, second) = run(&mut e, "b", vec![edit("b", 1, "乡", "事")]);
    assert_eq!(second["bodies"][&a], "河🚣水\n云");
    assert_eq!(second["bodies"]["b"], "故事");
    let (_, third) = run(
        &mut e,
        "c",
        vec![
            json!({"type":"remove","chapter":"b"}),
            json!({"type":"visit","chapter":a}),
        ],
    );
    assert_eq!(third["bodies"].as_object().unwrap().len(), 1);
    assert_eq!(
        e.call("history.replay", json!({"id":p.doc.id,"seq":first_seq}))
            .unwrap(),
        first
    );
    assert_eq!(
        e.call("history.replay", json!({"id":p.doc.id,"seq":second_seq-2}))
            .unwrap(),
        second
    );
    let data = Connection::open(dir.path().join("studio.sqlite3")).unwrap();
    let count = |table: &str| {
        data.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| {
            r.get::<_, i32>(0)
        })
        .unwrap()
    };
    assert_eq!(count("replay_heads"), 3);
    assert_eq!(count("replay_bodies"), 3);
    let current = reread(&mut e, &p);
    let off = toggle(&mut e, &current, false);
    let on = toggle(&mut e, &off, true);
    let (_, fourth) = run(&mut e, "d", vec![edit(&a, 0, "河", "海")]);
    assert_eq!(fourth["bodies"][&a], "海🚣水\n云");
    let current = reread(&mut e, &on);
    let off = toggle(&mut e, &current, false);
    e.call(
        "history.clear",
        json!({"id":p.doc.id,"revision":off.revision}),
    )
    .unwrap();
    for t in [
        "replay_heads",
        "replay_bodies",
        "journal_sizes",
        "events",
        "receipts",
    ] {
        assert_eq!(count(t), 0);
    }
}

#[test]
fn a_concurrent_reader_cannot_block_typing_or_overwrite_a_real_change() {
    let dir = tempfile::tempdir().unwrap();
    let mut writer = Engine::open(dir.path()).unwrap();
    let mut reader = Engine::open(dir.path()).unwrap();
    let p = project(&mut writer, true);
    let c = &p.doc.active;
    reader
        .call(
            "manuscript.commit",
            batch(
                &p,
                "reader",
                vec![json!({"type":"gesture","chapter":c,"name":"focus"})],
            ),
        )
        .unwrap();
    let ack = writer
        .call(
            "manuscript.commit",
            batch(&p, "author", vec![edit(c, 0, "江", "海")]),
        )
        .unwrap();
    assert_eq!(ack["revision"], 3);
    assert_eq!(
        reader
            .call(
                "manuscript.commit",
                batch(&p, "second", vec![edit(c, 3, "水", "岸")])
            )
            .unwrap_err()
            .code,
        "conflict"
    );
}
#[test]
fn schema_one_migrates_without_reseeding_or_renumbering() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("studio.sqlite3");
    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute_batch(include_str!("../src/schema.sql")).unwrap();
    db.execute("INSERT INTO preferences VALUES ('workspace','prior')", [])
        .unwrap();
    drop(db);
    let mut e = Engine::open(dir.path()).unwrap();
    assert_eq!(
        e.call("system.boot", json!({})).unwrap()["workspace"],
        "prior"
    );
    assert_eq!(e.call("book.list", json!({})).unwrap(), json!([]));
    let p = project(&mut e, true);
    assert_eq!(history(&mut e, &p)["total"], 1);
    assert_eq!(
        e.call("assistant.plugins", json!({"id": p.doc.id}))
            .unwrap(),
        json!([])
    );
    assert_eq!(
        rusqlite::Connection::open(path)
            .unwrap()
            .query_row("PRAGMA user_version", [], |r| r.get::<_, i32>(0))
            .unwrap(),
        8
    );
}

#[test]
fn review_and_literal_quotes_are_checked_at_their_exact_source() {
    let mut e = Engine::memory(false).unwrap();
    let p = project(&mut e, true);
    let c = &p.doc.active;
    e.call(
        "manuscript.commit",
        batch(
            &p,
            "one",
            vec![
                edit(c, 3, "水", "潮"),
                json!({"type":"gesture","name":"focus","chapter":c}),
                edit(c, 3, "潮", "浪"),
            ],
        ),
    )
    .unwrap();
    let current = reread(&mut e, &p);
    let changes = e
        .call(
            "history.list",
            json!({"id":p.doc.id,"filter":"edits","limit":2}),
        )
        .unwrap();
    assert_eq!(changes["items"].as_array().unwrap().len(), 2);
    let first = changes["items"][1]["seq"].as_u64().unwrap();
    let last = changes["items"][0]["seq"].as_u64().unwrap();
    let review = e
        .call(
            "history.inspect",
            json!({"id":p.doc.id,"seq":first,"filter":"edits"}),
        )
        .unwrap();
    assert_eq!(review["next"], last);
    assert_eq!(review["previous"], Value::Null);
    assert_eq!(review["step"]["op"]["changes"][0]["inserted"], "潮");
    assert_eq!(review["snapshot"]["bodies"][c], "江🚣潮\n云");
    let card = |event: Option<u64>, quote: &str, head: u32| {
        json!({"type":"putCard","card":{
            "id":"thought","category":"reason","title":"季节","content":"潮比浪更有时间感。","updatedAt":300,
            "chapter":c,"anchor":{"chapter":c,"revision":2,"event":event,"selection":{"anchor":4,"head":head},"quote":quote}
        }})
    };
    for invalid in [
        card(Some(first), "浪", 3),
        card(Some(first), "潮", 2),
        card(None, "潮", 3),
        card(Some(last + 1), "浪", 3),
    ] {
        assert!(
            e.call("manuscript.commit", batch(&current, "bad", vec![invalid]))
                .is_err()
        );
        assert_eq!(reread(&mut e, &current), current);
    }
    e.call(
        "manuscript.commit",
        batch(&current, "good", vec![card(Some(first), "潮", 3)]),
    )
    .unwrap();
    let updated = reread(&mut e, &current);
    assert_eq!(
        updated.doc.cards[0].anchor.as_ref().unwrap().event,
        Some(first)
    );
    let redacted = rows(&mut e, &updated, false).to_string();
    assert!(!redacted.contains("时间感"));
    assert!(redacted.contains("omitted"));
}

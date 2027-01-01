use serde_json::{Value, json};
use yanzhou_engine::{
    Engine,
    output::{ExportFile, Format},
};

fn create(e: &mut Engine) -> Value {
    e.call("book.create",json!({"details":{"title":"岚","genre":"小说","cover":"ink","goal":0,"synopsis":""},"recording":true,"origin":"original","chapters":[{"title":"渡口","body":""}]})).unwrap()
}
fn edit(ch: &str, pos: u32, insert: &str, via: &str) -> Value {
    let end = pos + insert.encode_utf16().count() as u32;
    json!({"type":"edit","chapter":ch,"via":via,"changes":[{"from":pos,"inserted":insert,"removed":""}],"before":{"head":pos,"anchor":pos},"after":{"head":end,"anchor":end}})
}
fn send(e: &mut Engine, id: &str, rev: u64, ops: Vec<Value>) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::SystemTime::UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64;
    let steps: Vec<_> = ops
        .into_iter()
        .map(|op| json!({"op":op,"at":now}))
        .collect();
    let batch = json!({"id":id,"revision":rev,"requestId":format!("r{rev}"),"session":"writer","steps":steps});
    let first = e.call("manuscript.commit", batch.clone()).unwrap();
    assert_eq!(first, e.call("manuscript.commit", batch).unwrap());
}
fn actions(e: &mut Engine, id: &str) -> Value {
    e.call("history.list", json!({"id":id,"limit":120,"filter":"flow"}))
        .unwrap()
}
#[test]
fn a_real_lookup_splits_a_paragraph_and_has_replayable_neighbors() {
    let mut e = Engine::memory(false).unwrap();
    let p = create(&mut e);
    let id = p["doc"]["id"].as_str().unwrap();
    let c = p["doc"]["active"].as_str().unwrap();
    send(&mut e, id, 1, vec![edit(c, 0, "渡", "composition")]);
    let early = actions(&mut e, id)["items"][0]["seq"].clone();
    let consult = json!({"type":"consult","chapter":c,"action":"read","category":"outline","label":"过河的秘密","line":7});
    send(
        &mut e,
        id,
        2,
        vec![
            edit(c, 1, "口", "typing"),
            json!({"type":"gesture","chapter":c,"name":"blur"}),
            consult.clone(),
            consult,
            edit(c, 2, "。", "typing"),
            edit(c, 3, "\n// ", "comment"),
            edit(c, 7, "#远行：记住潮汐", "composition"),
        ],
    );
    let grouped = actions(&mut e, id);
    let rows = grouped["items"].as_array().unwrap();
    assert_eq!(rows.len(), 5, "{grouped}");
    let extended = e
        .call(
            "history.inspect",
            json!({"id":id,"seq":early,"filter":"flow"}),
        )
        .unwrap();
    assert_eq!(extended["item"]["seq"], rows[3]["seq"]);
    assert_eq!(extended["snapshot"]["bodies"][c], "渡口");
    assert_eq!(extended["next"], rows[2]["seq"]);
    assert_eq!(rows[3]["activity"]["delta"], 2);
    assert_eq!(rows[3]["activity"]["excerpt"], "渡口");
    assert_eq!(rows[2]["activity"]["tool"], "outline.read");
    assert_eq!(rows[2]["activity"]["line"], 7);
    assert_eq!(rows[2]["description"], "查阅大纲 · 过河的秘密");
    assert_eq!(rows[1]["activity"]["delta"], 1);
    assert_eq!(rows[0]["activity"]["tool"], "outline.write");
    let review = e
        .call(
            "history.inspect",
            json!({"id":id,"seq":rows[2]["seq"],"filter":"flow"}),
        )
        .unwrap();
    assert_eq!(review["snapshot"]["bodies"][c], "渡口");
    assert_eq!(review["previous"], rows[3]["seq"]);
    assert_eq!(review["next"], rows[1]["seq"]);
    for private in [false, true] {
        let mut buf = vec![];
        e.write_export(
            ExportFile {
                id: id.to_owned(),
                revision: 3,
                include_cards: private,
                format: Format::Activities,
                options: None,
            },
            &mut buf,
        )
        .unwrap();
        let text = String::from_utf8(buf).unwrap();
        assert_eq!(text.contains("过河的秘密"), private);
        assert_eq!(text.contains("记住潮汐"), private);
        assert_eq!(text.lines().count(), if private { 5 } else { 3 });
        let events = e
            .call(
                "history.export",
                json!({"id":id,"revision":3,"after":0,"limit":30,"includeCards":private}),
            )
            .unwrap();
        assert_eq!(events.to_string().contains("过河的秘密"), private);
    }
    e.call(
        "history.record",
        json!({"id":id,"revision":3,"enabled":false}),
    )
    .unwrap();
    e.call("history.clear", json!({"id":id,"revision":4}))
        .unwrap();
    assert_eq!(actions(&mut e, id)["total"], 0);
}

#[test]
fn count_authored_prose_only_and_honor_separate_off_switch() {
    let mut e = Engine::memory(false).unwrap();
    let p = create(&mut e);
    let id = p["doc"]["id"].as_str().unwrap();
    let c = p["doc"]["active"].as_str().unwrap();
    let mut pos = 0;
    let mut ops = vec![];
    for (insert, via) in [
        ("云 🚣。", "composition"),
        ("\n// ", "comment"),
        ("私下的想法", "typing"),
        ("\n", "typing"),
        ("贴上", "paste"),
        ("建议", "assistant"),
        ("山。 // 不算\n雾", "typing"),
    ] {
        ops.push(edit(c, pos, insert, via));
        pos += insert.encode_utf16().count() as u32;
    }
    send(&mut e, id, 1, ops);
    let growth = e.call("growth.summary", json!({})).unwrap();
    assert_eq!(growth["total"], 6);
    assert_eq!(growth["byBook"][id], 6);
    assert_eq!(growth["activeDays"], 1);
    assert!(!growth.to_string().contains("想法"));
    e.call(
        "history.record",
        json!({"id":id,"revision":2,"enabled":false}),
    )
    .unwrap();
    send(&mut e, id, 3, vec![edit(c, pos, "舟", "typing")]);
    assert_eq!(e.call("growth.summary", json!({})).unwrap()["total"], 7);
    e.call("growth.configure", json!({"enabled":false,"clear":false}))
        .unwrap();
    send(&mut e, id, 4, vec![edit(c, pos + 1, "海", "typing")]);
    assert_eq!(e.call("growth.summary", json!({})).unwrap()["total"], 7);
    assert_eq!(
        e.call("growth.configure", json!({"enabled":true,"clear":true}))
            .unwrap()["total"],
        0
    );
}
#[test]
fn old_libraries_are_indexed_once_without_rewriting_manuscripts() {
    let dir = tempfile::tempdir().unwrap();
    let mut e = Engine::open(dir.path()).unwrap();
    let p = create(&mut e);
    let id = p["doc"]["id"].as_str().unwrap();
    let c = p["doc"]["active"].as_str().unwrap();
    send(
        &mut e,
        id,
        1,
        vec![edit(c, 0, "春", "typing"), edit(c, 1, "风", "typing")],
    );
    let old = e
        .call("book.snapshot", json!({"id":id,"revision":2}))
        .unwrap();
    drop(e);
    rusqlite::Connection::open(dir.path().join("studio.sqlite3"))
        .unwrap()
        .execute_batch("DROP TABLE publications; DROP TABLE daily_words; DROP TABLE activities; PRAGMA user_version=2;")
        .unwrap();
    for _ in 0..2 {
        let mut e = Engine::open(dir.path()).unwrap();
        assert_eq!(
            e.call("book.snapshot", json!({"id":id,"revision":2}))
                .unwrap(),
            old
        );
        assert_eq!(actions(&mut e, id)["total"], 2);
        assert_eq!(e.call("growth.summary", json!({})).unwrap()["total"], 2);
    }
}

#[test]
fn desk_and_assistant_use_only_the_requested_book_and_respect_private_notes() {
    let mut e = Engine::memory(false).unwrap();
    let other = create(&mut e);
    send(
        &mut e,
        other["doc"]["id"].as_str().unwrap(),
        1,
        vec![edit(
            other["doc"]["active"].as_str().unwrap(),
            0,
            "隔壁书中的小船",
            "typing",
        )],
    );
    let book = create(&mut e);
    let id = book["doc"]["id"].as_str().unwrap();
    let chapter = book["doc"]["active"].as_str().unwrap();
    let body = "// @裴一：船主\n// #上岸：小船的秘密\n// ~初一：雾天\n一条小船。 // 隐藏行尾\n// 私下才写的结局。";
    send(&mut e, id, 1, vec![edit(chapter, 0, body, "paste")]);
    let desk = e.call("book.desk", json!({"id":id,"revision":2})).unwrap();
    assert_eq!(desk["excerpt"], "一条小船。");
    assert_eq!(
        desk["materials"],
        json!({"person":"裴一","outline":"上岸","time":"初一"})
    );
    for private in [false, true] {
        let hits = e
            .call(
                "assistant.search",
                json!({"id":id,"revision":2,"query":"小船","includeNotes":private}),
            )
            .unwrap();
        assert_eq!(hits.as_array().unwrap().len(), if private { 2 } else { 1 });
        assert_eq!(hits.as_array().unwrap().last().unwrap()["line"], 4);
        let all = hits.to_string();
        assert_eq!(all.contains("秘密"), private);
        assert_eq!(all.contains("隐藏行尾"), private);
        assert!(!all.contains("隔壁书"));
    }
    assert!(
        e.call(
            "assistant.search",
            json!({"id":id,"revision":1,"query":"小船","includeNotes":true})
        )
        .is_err()
    );
}

#[test]
fn calendar_breakdown_matches_each_book_across_days_and_survives_a_restart() {
    let folder = tempfile::tempdir().unwrap();
    let mut e = Engine::open(folder.path()).unwrap();
    let empty = e.call("growth.summary", json!({})).unwrap();
    let mut projects = vec![];
    for text in ["风", "风又起"] {
        let p = create(&mut e);
        let id = p["doc"]["id"].as_str().unwrap();
        let chapter = p["doc"]["active"].as_str().unwrap();
        let steps = json!([{"op":edit(chapter,0,text,"typing"), "at":1577880000000u64}]);
        e.call(
            "manuscript.commit",
            json!({"id":id,"revision":1,"requestId":"once","session":"writer","steps":steps}),
        )
        .unwrap();
        projects.push(id.to_string());
    }
    drop(e);
    let mut e = Engine::open(folder.path()).unwrap();
    let growth = e.call("growth.summary", json!({})).unwrap();
    let days = growth["days"].as_array().unwrap();
    let old = days
        .iter()
        .find(|d| d["day"].as_str().unwrap().starts_with("2020"))
        .unwrap();
    assert_eq!(old["words"], 4);
    assert_eq!(empty["byBook"], growth["byBook"]);
    let report = e.call("growth.day", json!({"day":old["day"]})).unwrap();
    assert_eq!(report["byBook"][&projects[0]], 1);
    assert_eq!(report["byBook"][&projects[1]], 3);
    assert!(e.call("growth.day", json!({"day":"2026-02-31"})).is_err());
    assert!(
        e.call("growth.day", json!({"day":"2000-01-01"})).unwrap()["byBook"]
            .as_object()
            .unwrap()
            .is_empty()
    );
}

#[test]
fn opening_a_panel_and_drilling_down_counts_as_one_lookup_per_named_target() {
    let mut e = Engine::memory(false).unwrap();
    let book = create(&mut e);
    let id = book["doc"]["id"].as_str().unwrap();
    let chapter = book["doc"]["active"].as_str().unwrap();
    let browse = |category: &str, label: &str| json!({"type":"consult","chapter":chapter,"action":"browse","category":category,"label":label});
    let read = |label: &str, n: u32| json!({"type":"consult","chapter":chapter,"action":"read","category":"outline","label":label,"line":n});
    send(
        &mut e,
        id,
        1,
        vec![
            edit(
                chapter,
                0,
                "// #渡船：先看见灯\n// #回信：迟到的信",
                "paste",
            ),
            browse("materials", "作品素材"),
            browse("outline", "大纲"),
            read("回信", 2),
            read("渡船", 1),
        ],
    );
    let items = actions(&mut e, id);
    assert_eq!(items["total"], 4, "{items}");
    assert_eq!(items["items"][1]["description"], "查阅大纲 · 回信");
    assert_eq!(items["items"][1]["kind"], "read");
    assert_eq!(items["items"][0]["description"], "查阅大纲 · 渡船");
    let desk = e.call("book.desk", json!({"id":id,"revision":2})).unwrap();
    assert_eq!(desk["materials"]["outline"], "渡船");
}

#[test]
fn accepted_assistant_text_replays_but_never_becomes_a_manual_target() {
    use yanzhou_engine::archive::{self, SampleOptions};
    let mut e = Engine::memory(false).unwrap();
    let p = create(&mut e);
    let id = p["doc"]["id"].as_str().unwrap();
    let c = p["doc"]["active"].as_str().unwrap();
    send(
        &mut e,
        id,
        1,
        vec![
            edit(c, 0, "月色", "typing"),
            json!({"type":"consult","action":"ask","category":"ai","chapter":c,"label":"讨论写作","line":1}),
            edit(c, 2, "写满了江面", "assistant"),
            edit(c, 7, "。", "typing"),
            edit(c, 8, "\n// ", "comment"),
            edit(c, 12, "~月初：退潮", "composition"),
        ],
    );
    let report = e.call("growth.summary", json!({})).unwrap();
    assert_eq!(report["byBook"][id], 3);
    let activity = e
        .call(
            "history.list",
            json!({"id":id,"limit":10,"filter":"assistance"}),
        )
        .unwrap();
    assert_eq!(activity["items"][0]["activity"]["tool"], "assistant.insert");
    assert_eq!(activity["items"][1]["activity"]["tool"], "assistant.ask");
    for private in [false, true] {
        let mut buf = vec![];
        e.write_export(
            ExportFile {
                id: id.into(),
                revision: 2,
                include_cards: private,
                format: Format::Jsonl,
                options: None,
            },
            &mut buf,
        )
        .unwrap();
        let mut samples = vec![];
        let checked = archive::read(
            std::io::Cursor::new(buf),
            Some(SampleOptions {
                include_imports: false,
                include_reflections: true,
                ..SampleOptions::default()
            }),
            |row| {
                samples.push(serde_json::to_value(row).unwrap());
                Ok(())
            },
        )
        .unwrap();
        let expected = if private {
            "月色写满了江面。\n// ~月初：退潮"
        } else {
            "月色写满了江面。"
        };
        assert_eq!(checked.snapshot.bodies[c], expected);
        assert_eq!(samples.len(), if private { 3 } else { 2 }, "{samples:?}");
        assert_eq!(samples[0]["via"], "typing");
        assert_eq!(samples[1]["via"], "typing");
        assert_eq!(samples[1]["changes"][0]["prefix"], "月色写满了江面");
        assert_eq!(samples[1]["changes"][0]["inserted"], "。");
        if private {
            assert_eq!(samples[2]["kind"], "reflection");
            assert_eq!(samples[2]["inline"]["tags"][0]["kind"], "time");
        }
    }
}

#[test]
fn search_applies_limits_in_the_authors_chapter_order_even_after_a_move() {
    let mut e = Engine::memory(false).unwrap();
    let chapters: Vec<_> = (0..160)
        .map(|i| {
            json!({
                "title":format!("第{i}章"),
                "body":format!("🚣{i}。SeaFog初现。 // 不公开的短笺\n／／ 只供自用")
            })
        })
        .collect();
    let p = e
        .call(
            "book.create",
            json!({
                "origin":"original","recording":true,
                "details":{"title":"渡河","genre":"奇幻","cover":"ink","goal":0,"synopsis":""},
                "chapters":chapters
            }),
        )
        .unwrap();
    let id = p["doc"]["id"].as_str().unwrap();
    let find = json!({"query":"sEAFoG初","id":id});
    let before = e.call("library.search", find.clone()).unwrap();
    let omitted = p["doc"]["chapters"]
        .as_array()
        .unwrap()
        .iter()
        .find(|chapter| {
            !before
                .as_array()
                .unwrap()
                .iter()
                .any(|hit| hit["chapter"] == chapter["id"])
        })
        .unwrap()["id"]
        .clone();
    send(
        &mut e,
        id,
        1,
        vec![json!({"type":"move","chapter":omitted,"index":0})],
    );
    let updated = e.call("book.open", json!({"id":id})).unwrap();
    let ordered = updated["doc"]["chapters"].as_array().unwrap();
    let hits = e.call("library.search", find).unwrap();
    assert_eq!(hits.as_array().unwrap().len(), 60);
    for (i, h) in hits.as_array().unwrap().iter().enumerate() {
        assert_eq!(h["chapter"], ordered[i]["id"], "hit {i}");
        assert!(h["excerpt"].as_str().unwrap().contains("SeaFog初现"));
    }
    let assistant = e
        .call(
            "assistant.search",
            json!({"id":id,"revision":2,"query":"SeaFOG初","includeNotes":false}),
        )
        .unwrap();
    assert_eq!(assistant.as_array().unwrap().len(), 12);
    for (i, h) in assistant.as_array().unwrap().iter().enumerate() {
        assert_eq!(h["chapter"], ordered[i]["id"]);
        assert_eq!(h["line"], 1);
        assert!(!h["text"].as_str().unwrap().contains("短笺"));
    }
    let earlier = |end: usize| {
        json!({
            "id":id, "revision":2,"query":"seaFoG初","includeNotes":false,
            "bookendsBefore":ordered[end]["id"]
        })
    };
    let bookends = e.call("assistant.search", earlier(151)).unwrap();
    assert_eq!(bookends.as_array().unwrap().len(), 2);
    assert_eq!(bookends[0]["chapter"], ordered[0]["id"]);
    assert_eq!(bookends[1]["chapter"], ordered[150]["id"]);
    assert!(!bookends.to_string().contains("短笺"));
    assert_eq!(e.call("assistant.search", earlier(0)).unwrap(), json!([]));
    assert_eq!(
        e.call("assistant.search", earlier(1)).unwrap(),
        json!([assistant[0]])
    );
    for (key, value) in [
        ("bookendsBefore", json!("unknown")),
        ("revision", json!(1)),
        ("includeNotes", json!(true)),
    ] {
        let mut bad = earlier(1);
        bad[key] = value;
        assert!(e.call("assistant.search", bad).is_err(), "{key}");
    }
    for include in [false, true] {
        let private = e
            .call(
                "assistant.search",
                json!({"id":id,"revision":2,"query":"只供自用","includeNotes":include}),
            )
            .unwrap();
        assert_eq!(
            private.as_array().unwrap().len(),
            if include { 12 } else { 0 }
        );
        if include {
            assert_eq!(private[0]["line"], 2);
            assert!(private[0]["text"].as_str().unwrap().contains("（思路）"));
        }
    }
}

#[test]
fn sparse_search_keeps_title_hits_and_skips_private_only_candidates() {
    let mut e = Engine::memory(false).unwrap();
    let long = "舟🚣".repeat(80);
    let prefix = "远山🌙".repeat(180);
    let mut chapters = vec![json!({"title":"江","body":"风声"}); 156];
    for chapter in &mut chapters[60..152] {
        chapter["body"] = json!("风声。 ／／ NightBoat 的伏笔");
    }
    chapters[152]["title"] = json!("NightBoat 靠岸");
    chapters[153]["body"] = json!(format!("{prefix}{long}"));
    chapters[154]["body"] = json!(format!("渡口。\n{prefix}NightBoat 回来了！ // 结局"));
    chapters[155]["body"] = json!("入夜。");
    let project = e
        .call(
            "book.create",
            json!({
                "origin":"imported","recording":false,
                "details":{"title":"小舟","genre":"悬疑","cover":"jade","goal":0,"synopsis":""},
                "chapters":chapters
            }),
        )
        .unwrap();
    let id = &project["doc"]["id"];
    let chapters = &project["doc"]["chapters"];
    let by_title = e
        .call("library.search", json!({"id":id,"query":"靠岸"}))
        .unwrap();
    assert_eq!(by_title.as_array().unwrap().len(), 1);
    assert_eq!(by_title[0]["chapter"], chapters[152]["id"]);
    let long_hit = e
        .call("library.search", json!({"id":id,"query":long}))
        .unwrap();
    assert!(long_hit[0]["excerpt"].as_str().unwrap().ends_with(&long));
    let public = e
        .call(
            "assistant.search",
            json!({"id":id,"revision":1,"query":"niGHtBOat","includeNotes":false}),
        )
        .unwrap();
    assert_eq!(public.as_array().unwrap().len(), 1);
    assert_eq!(public[0]["chapter"], chapters[154]["id"]);
    assert_eq!(public[0]["line"], 2);
    assert!(
        public[0]["text"]
            .as_str()
            .unwrap()
            .contains("NightBoat 回来了！")
    );
    assert!(!public.to_string().contains("结局"));
    for end in [154, 155, 159] {
        let early = e
            .call(
                "assistant.search",
                json!({"id":id,"revision":1,"query":"niGHtBOat","includeNotes":false,
                "bookendsBefore":chapters[end]["id"]}),
            )
            .unwrap();
        if end == 154 {
            assert_eq!(early, json!([]));
        } else {
            assert_eq!(early, public);
        }
    }
    let notes = e.call("manuscript.notes", json!({"id":id})).unwrap();
    assert_eq!(notes["notes"].as_array().unwrap().len(), 93);
    assert_eq!(notes["notes"][0]["chapter"], chapters[60]["id"]);
    assert_eq!(notes["notes"][92]["chapter"], chapters[154]["id"]);
    assert_eq!(notes["titles"].as_object().unwrap().len(), 93);
}

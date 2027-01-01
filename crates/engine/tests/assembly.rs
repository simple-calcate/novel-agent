use serde_json::{Value, json};
use std::{fs, sync::Mutex};
use yanzhou_engine::{
    Engine, Host, Input, Result, builtins,
    model::{AssistantSearch, Empty, Hit, Id, Passage, Project, Search, Summary},
    modules::PassageLookup,
    registry::{Manifest, Module, Registry},
};

const EXT: &str = include_str!("../../../examples/extensions/foreshadow.json");

fn book() -> Value {
    json!({
        "origin":"original","recording":true,
        "details":{"title":"浮灯","genre":"奇幻","goal":42,"cover":"ink","synopsis":""},
        "chapters":[{"title":"雾","body":"灯下有一只铜铃。 // 私密线索"}]
    })
}

fn no_lookup(_: &rusqlite::Connection, _: AssistantSearch) -> Result<Vec<Passage>> {
    Ok(Vec::new())
}

#[test]
fn replace_a_linked_search_provider_and_rebind_dependents_without_losing_the_book() {
    let mut engine = Engine::memory(false).unwrap();
    let original = engine.call("book.create", book()).unwrap();
    let search = json!({"id":original["doc"]["id"],"revision":original["revision"],"query":"铜铃","includeNotes":false});
    let found = engine.call("assistant.search", search.clone()).unwrap();
    assert_eq!(found.as_array().unwrap().len(), 1);
    assert!(!found.to_string().contains("私密"));
    let initial = engine.plan().report().fingerprint.clone();
    let base = engine.assembly();
    let builder = std::thread::spawn(move || {
        let mut next = builtins();
        next.replace(Module::new(
            Manifest::new("search", "关闭查找")
                .depends("books", "^1")
                .asks("api.register"),
            |b| {
                b.provide(PassageLookup(no_lookup))?;
                b.route("library.search", |_, _: Search| Ok(Vec::<Hit>::new()))
            },
        ))?;
        base.prepare(next.compile()?)
    });
    // A native binding remains valid until we give up the batch borrow.
    {
        let mut list = engine.bind::<Empty, Vec<Summary>>("book.list").unwrap();
        for _ in 0..10 {
            assert_eq!(list(Empty {}).unwrap()[0].details.title, "浮灯");
        }
    }
    let previous = engine.activate(builder.join().unwrap().unwrap()).unwrap();
    assert_eq!(previous.report().fingerprint, initial);
    assert_ne!(engine.plan().report().fingerprint, initial);
    assert_eq!(
        engine.call("assistant.search", search.clone()).unwrap(),
        json!([])
    );
    assert!(engine.bind::<Empty, Project>("book.open").is_err());
    let loaded = engine.bind::<Id, Project>("book.open").unwrap()(Id {
        id: original["doc"]["id"].as_str().unwrap().into(),
    })
    .unwrap();
    assert_eq!(serde_json::to_value(loaded).unwrap(), original);
    let rollback = engine
        .assembly()
        .prepare(builtins().compile().unwrap())
        .unwrap();
    engine.activate(rollback).unwrap();
    assert_eq!(engine.call("assistant.search", search).unwrap(), found);
}

#[test]
fn stale_foreign_and_breaking_plans_leave_the_committed_generation_intact() {
    let mut engine = Engine::memory(false).unwrap();
    let mut other = Engine::memory(false).unwrap();
    let before = engine.call("system.boot", json!({})).unwrap();
    let same = || builtins().compile().unwrap();
    let old = engine.assembly().prepare(same()).unwrap();
    let foreign = engine.assembly().prepare(same()).unwrap();
    assert_eq!(other.activate(foreign).err().unwrap().code, "stale");
    assert_eq!(
        engine
            .assembly()
            .prepare(Registry::default().compile().unwrap())
            .err()
            .unwrap()
            .code,
        "plan"
    );
    assert_eq!(engine.call("system.boot", json!({})).unwrap(), before);
    let candidate = engine.assembly().prepare(same()).unwrap();
    engine.activate(candidate).unwrap();
    let committed = engine.call("system.boot", json!({})).unwrap();
    assert_eq!(engine.activate(old).err().unwrap().code, "stale");
    assert_eq!(engine.call("system.boot", json!({})).unwrap(), committed);
}

#[test]
fn reload_updates_live_card_validation_and_preserves_prior_cards_receipts_and_workspace() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("extensions");
    fs::create_dir_all(&path).unwrap();
    let file = path.join("clue.json");
    let shared = Mutex::new(Host::new(dir.path().into()));
    let call = |method: &str, input: Value| -> Result<Value> {
        let mut bytes = Vec::new();
        Host::dispatch(
            &shared,
            method,
            Input::Bytes(&serde_json::to_vec(&input)?),
            &mut bytes,
        )?;
        Ok(serde_json::from_slice(&bytes)?)
    };
    let before = call("system.boot", json!({})).unwrap();
    let doc = call("book.create", book()).unwrap();
    let id = &doc["doc"]["id"];
    let data = |key: &str, revision: &Value| {
        json!({
            "id":id, "session":"test", "revision":revision, "requestId":key,
            "steps":[{"at":1, "op":{"type":"putCard","card":{
                "id":key,"category":"clue","title":"铜铃","content":"旧事","updatedAt":1
            }}}]
        })
    };
    let batch = data("one", &doc["revision"]);
    assert!(call("manuscript.commit", batch.clone()).is_err());
    fs::write(&file, EXT).unwrap();
    assert_eq!(
        call("system.reload", json!({"dir":"elsewhere"}))
            .unwrap_err()
            .code,
        "invalid"
    );
    let live = call("system.reload", json!({})).unwrap();
    assert_eq!(live["workspace"], before["workspace"]);
    assert_ne!(live["plan"]["fingerprint"], before["plan"]["fingerprint"]);
    fs::write(&file, "{}").unwrap();
    assert_eq!(call("system.reload", json!({})).unwrap_err().code, "plan");
    assert_eq!(call("system.boot", json!({})).unwrap(), live);
    let ack = call("manuscript.commit", batch.clone()).unwrap();
    fs::remove_file(file).unwrap();
    let mut bytes = Vec::new();
    Host::dispatch(
        &shared,
        "system.reload",
        Input::Value(json!({})),
        &mut bytes,
    )
    .unwrap();
    let restored: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(
        restored["plan"]["fingerprint"],
        before["plan"]["fingerprint"]
    );
    assert_eq!(call("manuscript.commit", batch).unwrap(), ack);
    assert!(call("manuscript.commit", data("two", &ack["revision"])).is_err());
    let saved = call("book.open", json!({"id":id})).unwrap();
    assert_eq!(saved["doc"]["cards"][0]["title"], "铜铃");
    assert_eq!(saved["revision"], ack["revision"]);
    drop(shared);
    let mut host = Host::new(dir.path().into());
    assert_eq!(host.call("book.open", json!({"id":id})).unwrap(), saved);
}

#[test]
fn scan_profile_matches_sparse_search_order_note_privacy_and_restart() {
    let home = tempfile::tempdir().unwrap();
    let profile = home.path().join("modules.json");
    let mut host = Host::new(home.path().into());
    let mut input = book();
    let chapters = (0..199)
        .map(|i| {
            let body = match i {
                121 => "// 铜铃藏在船上。Secret Note",
                155 => "铜铃响。Evening。 // Secret Note",
                166 => "旧事。",
                175 => "风过铜铃。EVENING",
                _ => "未到渡口。",
            };
            json!({"title":if i == 166 {"铜铃".into()} else {format!("第{i}章")},"body":body})
        })
        .collect::<Vec<_>>();
    input["chapters"] = json!(chapters);
    let created = host.call("book.create", input).unwrap();
    let id = &created["doc"]["id"];
    let last = &created["doc"]["chapters"][198]["id"];
    let run = |host: &mut Host| {
        let lookup = |query: &str, notes: bool| json!({"id":id,"revision":created["revision"],"query":query,"includeNotes":notes});
        let mut ends = lookup("铜铃", false);
        ends["bookendsBefore"] = last.clone();
        [
            host.call("library.search", json!({"id":id,"query":"铜铃"}))
                .unwrap(),
            host.call("assistant.search", lookup("铜铃", false))
                .unwrap(),
            host.call("assistant.search", lookup("铜铃", true)).unwrap(),
            host.call("assistant.search", lookup("evening", false))
                .unwrap(),
            host.call("assistant.search", ends).unwrap(),
        ]
    };
    let initial = host.call("system.boot", json!({})).unwrap();
    let baseline = run(&mut host);
    assert_eq!(baseline[0].as_array().unwrap().len(), 4);
    assert_eq!(baseline[1].as_array().unwrap().len(), 2);
    assert!(!baseline[1].to_string().contains("Secret"));
    assert!(baseline[2].to_string().contains("Secret"));
    assert_eq!(baseline[3].as_array().unwrap().len(), 2);
    assert_eq!(baseline[4], baseline[1]);
    fs::write(&profile, include_str!("../../../examples/modules.json")).unwrap();
    let updated = host.call("system.reload", json!({})).unwrap();
    assert_ne!(
        initial["plan"]["fingerprint"],
        updated["plan"]["fingerprint"]
    );
    assert_eq!(run(&mut host), baseline);
    drop(host);
    let mut host = Host::new(home.path().into());
    assert_eq!(run(&mut host), baseline);
    for invalid in [
        r#"{"search":"unknown"}"#,
        r#"{"search":"scan","search":"scan"}"#,
        r#"{"absent":"scan"}"#,
        r#"{"history":"../other"}"#,
        r#"{"search":null}"#,
        r#"[]"#,
    ] {
        fs::write(&profile, invalid).unwrap();
        assert_eq!(
            host.call("system.reload", json!({})).unwrap_err().code,
            "plan"
        );
        assert_eq!(
            host.call("system.boot", json!({})).unwrap()["plan"]["fingerprint"],
            updated["plan"]["fingerprint"]
        );
    }
    fs::remove_file(profile).unwrap();
    assert_eq!(
        host.call("system.reload", json!({})).unwrap()["plan"]["fingerprint"],
        initial["plan"]["fingerprint"]
    );
    assert_eq!(run(&mut host), baseline);
}

#[test]
fn selecting_is_bounded_persistent_and_never_overwrites_other_changes() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("modules.json");
    let mut host = Host::new(dir.path().into());
    let initial = host.call("system.boot", json!({})).unwrap();
    let doc = host.call("book.create", book()).unwrap();
    let choice = |boot: &Value, variant: Value| {
        json!({
            "fingerprint":boot["plan"]["fingerprint"],"module":"search","variant":variant
        })
    };
    let select = choice(&initial, json!("scan"));
    let mut unknown = select.clone();
    unknown["module"] = json!("cards");
    let mut arbitrary = select.clone();
    arbitrary["path"] = json!("studio.sqlite3");
    let mut incomplete = select.clone();
    incomplete.as_object_mut().unwrap().remove("variant");
    for invalid in [
        unknown,
        arbitrary,
        incomplete,
        choice(&initial, json!("../file")),
    ] {
        assert_eq!(
            host.call("system.select", invalid).unwrap_err().code,
            "invalid"
        );
        assert!(!file.exists());
    }
    let ext_dir = dir.path().join("extensions");
    fs::create_dir(&ext_dir).unwrap();
    let extension = ext_dir.join("test.json");
    fs::write(&extension, EXT).unwrap();
    assert_eq!(
        host.call("system.select", select.clone()).unwrap_err().code,
        "stale"
    );
    fs::write(&extension, "{}").unwrap();
    assert_eq!(
        host.call("system.select", select.clone()).unwrap_err().code,
        "plan"
    );
    fs::remove_file(extension).unwrap();
    assert!(!file.exists());
    assert_eq!(host.call("system.boot", json!({})).unwrap(), initial);

    let other = Mutex::new(Host::new(dir.path().into()));
    let mut bytes = Vec::new();
    Host::dispatch(
        &other,
        "system.select",
        Input::Bytes(&serde_json::to_vec(&select).unwrap()),
        &mut bytes,
    )
    .unwrap();
    let changed: Value = serde_json::from_slice(&bytes).unwrap();
    assert_ne!(
        changed["plan"]["fingerprint"],
        initial["plan"]["fingerprint"]
    );
    let search = changed["plan"]["modules"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["id"] == "search")
        .unwrap();
    assert_eq!(search["variant"], "scan");
    assert_eq!(search["variants"], json!(["scan"]));
    assert_eq!(
        other
            .lock()
            .unwrap()
            .call("system.select", select.clone())
            .unwrap_err()
            .code,
        "stale"
    );
    drop(other);
    // This host's fingerprint is still correct locally, but the profile changed externally.
    assert_eq!(
        host.call("system.select", choice(&initial, Value::Null))
            .unwrap_err()
            .code,
        "stale"
    );
    assert_eq!(
        serde_json::from_slice::<Value>(&fs::read(&file).unwrap()).unwrap(),
        json!({"search":"scan"})
    );
    assert_eq!(
        host.call("system.reload", json!({})).unwrap()["plan"]["fingerprint"],
        changed["plan"]["fingerprint"]
    );
    drop(host);

    let mut host = Host::new(dir.path().into());
    assert_eq!(
        host.call("system.boot", json!({})).unwrap()["plan"]["fingerprint"],
        changed["plan"]["fingerprint"]
    );
    let default = choice(&changed, Value::Null);
    let lock = fs::OpenOptions::new()
        .write(true)
        .open(dir.path().join("modules.lock"))
        .unwrap();
    lock.try_lock().unwrap();
    assert_eq!(
        host.call("system.select", default.clone())
            .unwrap_err()
            .code,
        "stale"
    );
    assert_eq!(
        host.call("system.boot", json!({})).unwrap()["plan"]["fingerprint"],
        changed["plan"]["fingerprint"]
    );
    assert_eq!(
        serde_json::from_slice::<Value>(&fs::read(&file).unwrap()).unwrap(),
        json!({"search":"scan"})
    );
    drop(lock);
    assert_eq!(
        host.call("system.select", default).unwrap()["plan"]["fingerprint"],
        initial["plan"]["fingerprint"]
    );
    assert_eq!(fs::read_to_string(file).unwrap(), "{}");
    assert_eq!(
        host.call("book.open", json!({"id":doc["doc"]["id"]}))
            .unwrap(),
        doc
    );
}

#[cfg(unix)]
#[test]
fn module_selection_rejects_symlinks_including_dangling_ones() {
    use std::os::unix::fs::symlink;
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("modules.json");
    let target = dir.path().join("other.json");
    let mut host = Host::new(dir.path().into());
    let boot = host.call("system.boot", json!({})).unwrap();
    symlink(&target, &file).unwrap();
    for existing in [false, true] {
        if existing {
            fs::write(&target, "{}").unwrap();
        }
        let choice =
            json!({"fingerprint":boot["plan"]["fingerprint"],"module":"search","variant":"scan"});
        assert!(host.call("system.select", choice).is_err());
        assert!(host.call("system.reload", json!({})).is_err());
        assert_eq!(host.call("system.boot", json!({})).unwrap(), boot);
        assert_eq!(fs::read_link(&file).unwrap(), target);
        assert_eq!(target.exists(), existing);
    }
    assert_eq!(fs::read_to_string(target).unwrap(), "{}");
}

#[test]
fn inaccessible_extension_directory_can_be_bypassed_without_changing_it() {
    let dir = tempfile::tempdir().unwrap();
    let extensions = dir.path().join("extensions");
    fs::write(&extensions, "accidental file at directory path").unwrap();
    let mut host = Host::new(dir.path().into());
    let error = host.call("system.boot", json!({})).unwrap_err();
    assert_eq!(error.code, "plan");
    assert!(error.message.contains("extensions"));
    assert!(!dir.path().join("studio.sqlite3").exists());
    let boot = host.call("system.recover", json!({})).unwrap();
    assert_eq!(boot["builtinOnly"], true);
    let original = host.call("book.create", book()).unwrap();
    assert!(host.call("system.reload", json!({})).is_err());
    assert_eq!(
        fs::read_to_string(&extensions).unwrap(),
        "accidental file at directory path"
    );
    fs::remove_file(&extensions).unwrap();
    let fixed = host.call("system.reload", json!({})).unwrap();
    assert!(fixed.get("builtinOnly").is_none());
    assert_eq!(
        host.call("book.open", json!({"id":original["doc"]["id"]}))
            .unwrap(),
        original
    );
}

#[test]
fn boot_recovery_is_explicit_temporary_and_does_not_mask_database_failures() {
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path().join("modules.json");
    let mut host = Host::new(dir.path().into());
    let before = host.call("system.boot", json!({})).unwrap();
    let original = host.call("book.create", book()).unwrap();
    let id = &original["doc"]["id"];
    drop(host);
    fs::write(&profile, "invalid").unwrap();
    let mut host = Host::new(dir.path().into());
    assert_eq!(
        host.call("system.boot", json!({})).unwrap_err().code,
        "plan"
    );
    assert!(host.call("book.open", json!({"id":id})).is_err());
    assert_eq!(
        host.call("system.recover", json!({"home":"x"}))
            .unwrap_err()
            .code,
        "invalid"
    );
    let boot = host.call("system.recover", json!({})).unwrap();
    assert_eq!(boot["workspace"], before["workspace"]);
    assert_eq!(boot["builtinOnly"], true);
    assert_eq!(host.call("book.open", json!({"id":id})).unwrap(), original);
    assert_eq!(fs::read_to_string(&profile).unwrap(), "invalid");
    assert!(host.call("system.reload", json!({})).is_err());
    assert_eq!(host.call("system.boot", json!({})).unwrap(), boot);
    drop(host);
    let mut next = Host::new(dir.path().into());
    assert!(next.call("system.boot", json!({})).is_err());
    next.call("system.recover", json!({})).unwrap();
    fs::write(&profile, r#"{"search":"scan"}"#).unwrap();
    let repaired = next.call("system.reload", json!({})).unwrap();
    assert!(repaired.get("builtinOnly").is_none());
    assert_ne!(repaired["plan"]["fingerprint"], boot["plan"]["fingerprint"]);
    assert_eq!(next.call("system.recover", json!({})).unwrap(), repaired);
    assert_eq!(next.call("book.open", json!({"id":id})).unwrap(), original);

    let bad_dir = tempfile::tempdir().unwrap();
    fs::write(bad_dir.path().join("studio.sqlite3"), "this is not SQLite").unwrap();
    let mut broken = Host::new(bad_dir.path().into());
    let storage_error = broken.call("system.boot", json!({})).unwrap_err();
    assert_eq!(storage_error.code, "storage");
    assert_eq!(
        broken.call("system.recover", json!({})).unwrap_err().code,
        storage_error.code
    );
}

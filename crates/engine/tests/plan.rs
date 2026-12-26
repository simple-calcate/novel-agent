use yanzhou_engine::{Engine, builtins, model::Empty, registry::*};
fn stub(m: Manifest) -> Module {
    Module::new(m, |_| Ok(()))
}
#[test]
fn sorting_service_resolution_and_fingerprint_are_stable() {
    let make = |reverse: bool| {
        let a = Module::new(Manifest::new("type", "类型"), |b| {
            b.provide(String::from("可信"))
        });
        let b = Module::new(
            Manifest::new("usage", "应用")
                .depends("type", "^1")
                .asks("api.register"),
            |b| {
                let service = b.resolve::<String>("type")?;
                b.route("usage.greet", move |_, _: Empty| Ok(service.to_string()))
            },
        );
        let mut reg = Registry::default();
        for module in if reverse { [b, a] } else { [a, b] } {
            reg.register(module, &["api.register"]);
        }
        reg.compile().unwrap()
    };
    let left = make(true);
    let right = make(false);
    assert_eq!(left.report().fingerprint, right.report().fingerprint);
    assert_eq!(left.report().modules[0].manifest.id, "type");
    let mut e =
        Engine::from_plan(left, rusqlite::Connection::open_in_memory().unwrap(), false).unwrap();
    assert_eq!(
        e.call("usage.greet", serde_json::json!({})).unwrap(),
        "可信"
    );
    assert_eq!(
        builtins().compile().unwrap().report().fingerprint,
        builtins().compile().unwrap().report().fingerprint
    );
}
#[test]
fn bad_assemblies_fail_before_launch() {
    let root = Manifest::new("x", "甲");
    let child = Manifest::new("y", "乙");
    let cases = vec![
        vec![root.clone(), root.clone()],
        vec![child.clone().depends("x", "^1")],
        vec![root.clone(), child.clone().depends("x", "^2")],
        vec![
            root.clone().depends("y", "^1"),
            child.clone().depends("x", "^1"),
        ],
        vec![root.clone().asks("files.write")],
        vec![Manifest {
            api: 2,
            ..root.clone()
        }],
    ];
    for metas in cases {
        let mut reg = Registry::default();
        for m in metas {
            reg.register(stub(m), &[]);
        }
        assert!(reg.compile().is_err());
    }
    let mut reg = Registry::default();
    reg.register(Module::new(root, |b| b.provide(5u32)), &[]);
    reg.register(
        Module::new(child.depends("x", "^1"), |b| {
            b.resolve::<String>("x").map(|_| ())
        }),
        &[],
    );
    assert!(reg.compile().is_err());
    let mut reg = builtins();
    reg.register(
        Module::new(
            Manifest::new("collision", "重复").asks("api.register"),
            |b| b.route("book.list", |_, _: Empty| Ok(())),
        ),
        &["api.register"],
    );
    assert!(reg.compile().is_err());
}
#[test]
fn disk_plugins_cannot_install_code_or_grant_themselves_privileges() {
    let dir = tempfile::tempdir().unwrap();
    let ext = dir.path().join("extensions");
    std::fs::create_dir_all(&ext).unwrap();
    let mut data = serde_json::json!({
        "manifest":{"id":"ext.people","api":1,"name":"关系","version":"1.2.0","requires":{"cards":"^1"},"capabilities":["cards.contribute"]},
        "contributions":{"cards":[{"id":"relation","label":"关系","prompt":"两人怎么认识？"}],"snippets":[]}
    });
    std::fs::write(ext.join("people.json"), data.to_string()).unwrap();
    let e = Engine::open(dir.path()).unwrap();
    assert!(
        e.plan()
            .report()
            .contributions
            .cards
            .iter()
            .any(|c| c.id == "relation")
    );
    data["manifest"]["capabilities"] = serde_json::json!(["api.register"]);
    std::fs::write(ext.join("people.json"), data.to_string()).unwrap();
    assert!(Engine::open(dir.path()).is_err());
}

#[test]
fn repairing_an_extension_retries_boot_without_mutating_a_live_plan() {
    let temp = tempfile::tempdir().unwrap();
    let base = temp.path();
    let dir = base.join("extensions");
    std::fs::create_dir(&dir).unwrap();
    let path = dir.join("sample.json");
    std::fs::write(&path, "{}").unwrap();
    let mut host = yanzhou_engine::Host::new(base.to_path_buf());
    assert_eq!(
        host.call("system.boot", serde_json::json!({}))
            .unwrap_err()
            .code,
        "plan"
    );
    assert!(!base.join("studio.sqlite3").exists());
    std::fs::write(
        &path,
        include_str!("../../../examples/extensions/foreshadow.json"),
    )
    .unwrap();
    let report = host.call("system.boot", serde_json::json!({})).unwrap();
    assert_eq!(
        report["plan"]["contributions"]["cards"]
            .as_array()
            .unwrap()
            .last()
            .unwrap()["id"],
        "clue"
    );
    std::fs::write(&path, "{}").unwrap();
    assert_eq!(
        host.call("system.boot", serde_json::json!({})).unwrap(),
        report
    );
    assert!(
        host.call("system.schema", serde_json::json!({"wrong":true}))
            .is_err()
    );
    assert!(Engine::open(base).is_err());
}

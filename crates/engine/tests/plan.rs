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

#[test]
fn a_repaired_directory_can_be_loaded_again_without_duplicate_modules() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(
        dir.path().join("a.json"),
        include_str!("../../../examples/extensions/foreshadow.json"),
    )
    .unwrap();
    let bad = dir.path().join("z.json");
    std::fs::write(&bad, "{}").unwrap();
    let mut reg = builtins();
    assert!(reg.load(dir.path()).is_err());
    std::fs::write(
        &bad,
        serde_json::json!({
            "manifest":Manifest::new("ext.after", "后记").depends("ext.foreshadow", "^1"),
            "contributions":{"cards":[], "snippets":[]}
        })
        .to_string(),
    )
    .unwrap();
    reg.load(dir.path()).unwrap();
    let plan = reg.compile().unwrap();
    let external: Vec<_> = plan
        .report()
        .modules
        .iter()
        .map(|m| m.manifest.id.as_str())
        .filter(|id| id.starts_with("ext."))
        .collect();
    assert_eq!(external, ["ext.foreshadow", "ext.after"]);
}

#[test]
fn only_a_real_dependency_cycle_is_reported_before_any_module_runs() {
    let mut reg = Registry::default();
    reg.register(
        Module::new(Manifest::new("ready", "入口"), |_| {
            panic!("invalid graph ran setup")
        }),
        &[],
    );
    for (name, dependency) in [
        ("reader", "writer"),
        ("writer", "notes"),
        ("notes", "reader"),
        ("blocked", "reader"),
    ] {
        reg.register(
            stub(Manifest::new(name, name).depends(dependency, "^1")),
            &[],
        );
    }
    let error = reg.compile().err().unwrap();
    assert_eq!(error.code, "plan");
    assert!(
        error.message.contains("reader → writer → notes → reader"),
        "{}",
        error.message
    );
    assert!(!error.message.contains("blocked"));
    let mut reg = Registry::default();
    reg.register(
        stub(Manifest::new("solo", "独立").depends("solo", "^1")),
        &[],
    );
    assert!(reg.compile().err().unwrap().message.contains("solo → solo"));
}

#[test]
fn newly_ready_modules_compete_by_name_even_in_a_long_reverse_chain() {
    let mut reg = Registry::default();
    reg.register(stub(Manifest::new("z", "末尾")), &[]);
    for i in 0..1024 {
        let mut manifest = Manifest::new(&format!("a{i:04}"), "扩展");
        if i < 1023 {
            manifest = manifest.depends(&format!("a{:04}", i + 1), "^1");
        }
        reg.register(stub(manifest), &[]);
    }
    reg.register(
        stub(
            Manifest::new("b", "汇合")
                .depends("a0001", "^1")
                .depends("a1000", "^1"),
        ),
        &[],
    );
    let plan = reg.compile().unwrap();
    let ids: Vec<_> = plan
        .report()
        .modules
        .iter()
        .map(|m| m.manifest.id.as_str())
        .collect();
    assert_eq!(ids.len(), 1026);
    assert_eq!(ids[0], "a1023");
    assert_eq!(&ids[1022..], ["a0001", "a0000", "b", "z"]);
}

#[test]
fn rejected_service_and_contribution_attempts_leave_no_partial_registration() {
    let mut reg = Registry::default();
    reg.register(
        Module::new(
            Manifest::new("first", "初始").asks("snippets.contribute"),
            |b| {
                b.provide(42u32)?;
                assert!(b.provide(77u32).is_err());
                let same = yanzhou_engine::model::Snippet {
                    title: "书签".into(),
                    body: "潮声".into(),
                };
                assert!(
                    b.contribute(yanzhou_engine::model::Contributions {
                        cards: vec![],
                        snippets: vec![same.clone(), same]
                    })
                    .is_err()
                );
                Ok(())
            },
        ),
        &["snippets.contribute"],
    );
    reg.register(
        Module::new(
            Manifest::new("consumer", "读取").depends("first", "^1"),
            |b| {
                assert_eq!(*b.resolve::<u32>("first")?, 42);
                Ok(())
            },
        ),
        &[],
    );
    assert!(
        reg.compile()
            .unwrap()
            .report()
            .contributions
            .snippets
            .is_empty()
    );
}

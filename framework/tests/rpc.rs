#![cfg(feature = "rpc")]
use keel_runtime::{
    Error, Kind, Manifest, Registry,
    rpc::{Api, Input, Router},
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::json;
const API: &[&str] = &["api.register"];

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct Add {
    n: i32,
}

fn service(id: &str, factor: i32) -> Api<i32> {
    let mut reg = Registry::<Router<i32>>::default();
    reg.add(Manifest::new(id, id).asks("api.register"), API, move |b| {
        b.route("counter.add", move |count, delta: Add| {
            *count += delta.n * factor;
            Ok(*count)
        })
    });
    reg.compile().unwrap()
}

#[test]
fn native_value_and_framed_byte_calls_share_the_same_handler() {
    let api = service("sample", 2);
    let mut count = 0;
    let add = api.native::<Add, i32>("counter.add").unwrap();
    assert_eq!(add(&mut count, Add { n: 1 }).unwrap(), 2);
    assert_eq!(
        api.call(&mut count, "counter.add", json!({"n":3})).unwrap(),
        8
    );
    let mut frame = b"prefix=".to_vec();
    api.encode(
        &mut count,
        "counter.add",
        Input::Bytes(br#"{"n":-1}"#),
        &mut frame,
    )
    .unwrap();
    assert_eq!(frame, b"prefix=6");
    api.encode(
        &mut count,
        "counter.add",
        Input::Value(json!({"n":2})),
        &mut frame,
    )
    .unwrap();
    assert_eq!(frame, b"prefix=610");
    assert_eq!(
        api.native::<Add, u32>("counter.add").err().unwrap().kind,
        Kind::Binding
    );
    assert_eq!(
        api.native::<String, i32>("counter.add").err().unwrap().kind,
        Kind::Binding
    );
    assert_eq!(
        api.call(&mut count, "unknown", json!({})).unwrap_err().kind,
        Kind::Method
    );
    assert_eq!(count, 10);
}

#[test]
fn invalid_wire_shapes_never_reach_the_handler() {
    let api = service("test", 3);
    let mut count = 0;
    let mut frame = vec![123];
    for raw in [
        r#"{"n":3, "extra":1}"#,
        r#"{}"#,
        r#"{"n":0,"n":2}"#,
        r#"{"n":"abc"}"#,
        r#"{"n":1} trailing"#,
    ] {
        let error = api
            .encode(
                &mut count,
                "counter.add",
                Input::Bytes(raw.as_bytes()),
                &mut frame,
            )
            .unwrap_err();
        assert_eq!(error.kind, Kind::Invalid);
        assert_eq!(count, 0);
        assert_eq!(frame, [123]);
    }
}

#[test]
fn failed_output_serialization_does_not_publish_a_partial_frame() {
    #[derive(JsonSchema)]
    struct Broken;
    impl Serialize for Broken {
        fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
            use serde::ser::SerializeSeq;
            let mut seq = serializer.serialize_seq(Some(2))?;
            seq.serialize_element(&1)?;
            Err(serde::ser::Error::custom("missing element"))
        }
    }
    let mut reg = Registry::<Router<()>>::default();
    reg.add(Manifest::new("a", "a").asks("api.register"), API, |b| {
        b.route("fail", |_, _: ()| Ok(Broken))
    });
    let api = reg.compile().unwrap();
    let mut frame = vec![1, 2, 3];
    let error: Error = api
        .encode(&mut (), "fail", Input::Value(json!(null)), &mut frame)
        .unwrap_err();
    assert_eq!(error.kind, Kind::Format);
    assert_eq!(frame, [1, 2, 3]);
}

#[test]
fn compatible_interfaces_allow_alternate_implementations_but_reject_contract_changes() {
    let a = service("first", 1);
    let b = service("other", 2);
    assert!(a.same_interface(&b));
    assert_ne!(a.report().fingerprint, b.report().fingerprint);
    assert_eq!(
        a.report().fingerprint,
        service("first", 3).report().fingerprint
    );
    let mut reg = Registry::<Router<i32>>::default();
    reg.add(
        Manifest::new("first", "first").asks("api.register"),
        API,
        |b| b.route("counter.add", |_, _: Add| Ok(String::new())),
    );
    let c = reg.compile().unwrap();
    assert!(!a.same_interface(&c));
    assert_ne!(a.report().fingerprint, c.report().fingerprint);
    assert!(!a.same_interface(&Registry::<Router<i32>>::default().compile().unwrap()));
    assert_eq!(
        a.schemas()["methods"]["counter.add"]["params"]["title"],
        "Add"
    );
}

#[test]
fn duplicate_reserved_and_invalid_names_and_undeclared_exports_are_rejected() {
    for id in ["", "bad route", "system.reload", "counter.add"] {
        let mut reg = Registry::<Router<()>>::default();
        reg.add(
            Manifest::new("a", "a").asks("api.register"),
            API,
            move |b| {
                b.route("counter.add", |_, _: ()| Ok(()))?;
                b.route(id, |_, _: ()| Ok(()))
            },
        );
        assert_eq!(reg.compile().err().unwrap().kind, Kind::Binding);
    }
    let mut reg = Registry::<Router<()>>::default();
    reg.add(Manifest::new("a", "a"), API, |b| {
        b.route("add", |_, _: ()| Ok(()))
    });
    assert_eq!(reg.compile().err().unwrap().kind, Kind::Permission);
}

#[test]
fn snapshots_release_the_host_and_survive_plan_retirement() {
    let mut reg = Registry::<Router<i32>>::default();
    reg.add(
        Manifest::new("test", "Test").asks("api.register"),
        API,
        |b| {
            b.task("test.read", |count, delta: Add| {
                let snap = *count;
                Ok(move || Ok(snap + delta.n))
            })?;
            b.route("test.increment", |count, delta: Add| {
                *count += delta.n;
                Ok(*count)
            })
        },
    );
    let api = reg.compile().unwrap();
    let mut count = 12;
    assert_eq!(
        api.native::<Add, i32>("test.read").unwrap()(&mut count, Add { n: 1 }).unwrap(),
        13
    );
    let mut out = b"answer=".to_vec();
    let task = api
        .start(
            &mut count,
            "test.read",
            Input::Bytes(br#"{"n":3}"#),
            &mut out,
        )
        .unwrap()
        .unwrap();
    assert_eq!(out, b"answer=");
    let mut dest = Vec::new();
    assert!(
        api.start(
            &mut count,
            "test.increment",
            Input::Value(json!({"n":4})),
            &mut dest
        )
        .unwrap()
        .is_none()
    );
    assert_eq!(count, 16);
    assert_eq!(dest, b"16");
    drop(api);
    std::thread::spawn(move || {
        task(&mut out).unwrap();
        assert_eq!(out, b"answer=15")
    })
    .join()
    .unwrap();
}

#![cfg(feature = "plugins")]
use keel_runtime::{Kind, Live, plugins::*};

fn sample(text: &str, expect: i64, marks: &[i64]) -> PluginCase {
    PluginCase {
        input: PluginInput {
            text: text.into(),
            ..Default::default()
        },
        expect,
        marks: marks.to_vec(),
    }
}
fn spec() -> PluginSpec {
    PluginSpec {
        api: PLUGIN_API,
        id: "echo".into(),
        title: "词句提醒".into(),
        description: "检查每行的重复词".into(),
        source: r#"let mut count = 0;
        let mut line_no = 0;
        for line in text.lines() {
            line_no += 1;
            let n = line.matches("照").count() as i64;
            if n >= 2 { emit(line_no); count += n; }
        }
        count + a"#
            .into(),
        tests: vec![sample("照面。\n🌧照与照。", 2, &[2]), sample("", 0, &[])],
    }
}

#[test]
fn hot_swap_retains_inflight_and_rejects_late_and_failed_builds() {
    let test = |s| Plugin::test(s, Backend::Portable);
    let mut set = Plugins::default();
    set.install(test(spec()).unwrap()).unwrap();
    assert_eq!(
        set.install(test(spec()).unwrap()).unwrap_err().kind,
        Kind::Duplicate
    );
    let mut live = Live::new(set);
    let first = live.snapshot();
    let old = live.ticket();
    let author = live.ticket();
    let input = PluginInput {
        a: 1,
        text: "照照".into(),
        ..Default::default()
    };
    assert_eq!(first.get("echo").unwrap().run(&input).unwrap().value, 3);
    let mut revision = spec();
    revision.source.push_str(" + 9");
    assert!(
        test(revision.clone())
            .err()
            .unwrap()
            .message
            .contains("实际 11")
    );
    for t in &mut revision.tests {
        t.expect += 9;
    }
    let mut next = live.current().clone();
    next.replace(
        std::thread::spawn(move || test(revision))
            .join()
            .unwrap()
            .unwrap(),
    )
    .unwrap();
    live.publish(author, next).unwrap();
    assert_eq!(
        live.publish(old, Plugins::default()).err().unwrap().kind,
        Kind::Stale
    );
    assert_eq!(
        live.current()
            .get("echo")
            .unwrap()
            .run(&input)
            .unwrap()
            .value,
        12
    );
    assert_eq!(first.get("echo").unwrap().run(&input).unwrap().value, 3);
    let mut next = live.current().clone();
    next.enable("echo", false).unwrap();
    assert_eq!(next.iter().count(), 0);
    next.rollback("echo").unwrap();
    assert!(next.get("echo").is_none());
    next.enable("echo", true).unwrap();
    assert_eq!(next.get("echo").unwrap().run(&input).unwrap().value, 3);
    assert!(next.remove("echo"));
    assert!(!next.remove("echo"));
}

#[test]
fn rejects_bad_manifest_bad_abi_untrusted_constructs_and_vacuous_tests() {
    let mut s = spec();
    s.api += 1;
    assert_eq!(
        Plugin::test(s, Backend::Portable).err().unwrap().kind,
        Kind::Version
    );
    let mut s = spec();
    s.id = "../evil".into();
    assert!(Plugin::test(s, Backend::Portable).is_err());
    let mut s = spec();
    s.tests[1] = s.tests[0].clone();
    assert!(Plugin::test(s, Backend::Portable).is_err());
    for body in [
        r#"include_str!("file").len() as i64"#,
        r#"std::fs::read_to_string("file").unwrap().len() as i64"#,
        r#"std::process::exit(0)"#,
        "unsafe { 0 }",
        "loop {}",
        "while false {} 0",
        "let x=1; x=2; x",
        "let a=10; a",
        "let x: bool = 1; x as i64",
        "let x: String = \"a\"; 0",
        "for (i,s) in text.lines() { emit(i); } 0",
        "let s=&text; 0",
        "fn f() {} 0",
        "return 0;",
        "#[allow(dead_code)] let x=0; x",
        "emit(1); true",
        "a/0",
        "for x in 0..10 {a;} a",
        "a } fn main() { 0",
        "#[path=\"evil\"] mod x; 0",
        "if true {\"s\"} else {0}",
        "let x=1; x.into()",
        "text.to_owned().len() as i64",
        "if false { unknown() } else { 0 }",
    ] {
        let mut s = spec();
        s.tests = vec![sample("", 0, &[]), sample("x", 0, &[])];
        s.source = body.into();
        assert!(Plugin::test(s, Backend::Portable).is_err(), "{body}");
    }
    for source in [
        "!".repeat(2000) + "true",
        "(".repeat(1400) + "0" + &")".repeat(1400),
        ("!".repeat(30) + "(").repeat(7) + "true" + &")".repeat(7) + " as i64",
    ] {
        let mut s = spec();
        s.source = source;
        assert!(Plugin::test(s, Backend::Portable).is_err());
    }
}

fn exercise(backend: Backend) {
    let mut indexed = spec();
    indexed.source = r#"let mut count: i64 = 0;
        for (n, line) in text.lines().enumerate() {
            let segment: &str = line.trim();
            let present: bool = segment.contains('照');
            if present {
                emit(n as i64 + 1);
                for (j,ch) in segment.chars().enumerate() {
                    if ch == '照' { count += j as i64; }
                }
            }
        }
        count"#
        .into();
    indexed.tests = vec![
        sample("夜\r\n 🌙照照\n日照", 4, &[2, 3]),
        sample("", 0, &[]),
    ];
    Plugin::test(indexed, backend).unwrap();
    let p = Plugin::test(spec(), backend).unwrap();
    assert_eq!(p.backend(), backend);
    let input = PluginInput {
        a: 5,
        text: "照照\r\n月光照。🌒\n照照照".into(),
        ..Default::default()
    };
    assert_eq!(
        p.run(&input).unwrap(),
        PluginOutput {
            value: 10,
            marks: vec![1, 3]
        }
    );
    assert_eq!(p.run(&input).unwrap(), p.local(&input).unwrap());
    assert!(
        p.run(&PluginInput {
            text: "x".repeat(MAX_TEXT + 1),
            ..Default::default()
        })
        .is_err()
    );
    let mut s = spec();
    s.source = r#"let mut n=0;
      for ch in text.chars() {
        if ch.is_whitespace() || ch=='!' { n+=2; }
        else if ch.is_ascii_digit() && ch!='0' { n+=3; }
        else if ch.is_alphabetic() { n+=1; }
      }
      for k in 0..a { n+=k; }
      if b>0 { emit(n); }
      if text.trim().starts_with("春") { n.max(2) } else { n + c/d }"#
        .into();
    s.tests = vec![sample("春", 2, &[]), sample("春1!", 6, &[])];
    let p = Plugin::test(s, backend).unwrap();
    for input in [
        PluginInput {
            a: i64::MAX,
            ..Default::default()
        },
        PluginInput::default(),
        PluginInput {
            c: i64::MIN,
            d: -1,
            ..Default::default()
        },
    ] {
        assert!(p.run(&input).is_err());
    }
    let input = PluginInput {
        text: "风 !6🌈".into(),
        a: 3,
        b: 5,
        c: 28,
        d: 7,
    };
    assert_eq!(
        p.run(&input).unwrap(),
        PluginOutput {
            value: 15,
            marks: vec![11]
        }
    );
    let mut escaped = spec();
    escaped.source =
        r##"if text.contains(r#""; panic!();"#) && text.ends_with('\\') { 1 } else { 0 }"##.into();
    escaped.tests = vec![sample("", 0, &[]), sample("\"; panic!();\\", 1, &[])];
    Plugin::test(escaped, backend).unwrap();
}

#[test]
fn portable_is_bounded_and_recovers_after_faults() {
    exercise(Backend::Portable);
}
#[cfg(feature = "native-plugins")]
#[test]
fn regenerated_rust_passes_the_same_cases_in_an_independent_process() {
    exercise(Backend::Native);
}

#[test]
fn expensive_host_operations_are_metered_too() {
    for code in [
        r#"let mut x=0; for c1 in text.chars(){x+=text.matches("a").count() as i64;} x"#,
        "for n in 0..a {emit(n);} 0",
        "a + 100 - 100 - a",
    ] {
        let mut s = spec();
        s.source = code.into();
        s.tests = vec![sample("", 0, &[]), sample("x", 0, &[])];
        let p = Plugin::test(s, Backend::Portable).unwrap();
        assert!(
            p.run(&PluginInput {
                text: "a".repeat(60_000),
                a: i64::MAX,
                ..Default::default()
            })
            .is_err()
        );
    }
}

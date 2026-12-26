use serde_json::{Value, json};
use yanzhou_engine::{
    Engine,
    archive::{self, SampleOptions},
    output::{ExportFile, Format},
};

struct Manuscript {
    engine: Engine,
    id: String,
    chapter: String,
    revision: u64,
    at: u64,
    pos: u32,
}
impl Manuscript {
    fn new() -> Self {
        let mut engine = Engine::memory(false).unwrap();
        let p=engine.call("book.create",json!({"details":{"title":"潮声","genre":"小说","cover":"ink","goal":0,"synopsis":""},"recording":true,"origin":"original","chapters":[{"title":"渡口","body":""}]})).unwrap();
        Self {
            engine,
            id: p["doc"]["id"].as_str().unwrap().into(),
            chapter: p["doc"]["active"].as_str().unwrap().into(),
            revision: 1,
            at: 10_000,
            pos: 0,
        }
    }
    fn send(&mut self, session: &str, op: Value) {
        self.at += 10;
        let batch = json!({"id":self.id,"revision":self.revision,"session":session,"requestId":format!("s{}",self.revision),"steps":[{"at":self.at,"op":op}]});
        let ack = self
            .engine
            .call("manuscript.commit", batch.clone())
            .unwrap();
        assert_eq!(ack, self.engine.call("manuscript.commit", batch).unwrap());
        self.revision = ack["revision"].as_u64().unwrap();
    }
    fn replace_tail(&mut self, session: &str, remove: &str, s: &str, via: &str) {
        let from = self.pos - remove.encode_utf16().count() as u32;
        let end = from + s.encode_utf16().count() as u32;
        self.send(session,json!({"type":"edit","via":via,"chapter":self.chapter,"before":{"head":self.pos,"anchor":self.pos},"after":{"head":end,"anchor":end},"changes":[{"from":from,"removed":remove,"inserted":s}]}));
        self.pos = end;
    }
    fn add(&mut self, s: &str, via: &str) {
        self.replace_tail("pen", "", s, via)
    }
    fn read(&mut self, kind: &str, label: &str) {
        self.send("pen",json!({"type":"consult","chapter":self.chapter,"action":"read","category":kind,"label":label,"line":9}));
    }
    fn export(&mut self, format: Format, opts: SampleOptions, private: bool) -> Vec<u8> {
        let mut bytes = vec![];
        self.engine
            .write_export(
                ExportFile {
                    id: self.id.clone(),
                    revision: self.revision,
                    format,
                    include_cards: private,
                    options: Some(opts),
                },
                &mut bytes,
            )
            .unwrap();
        bytes
    }
    fn samples(&mut self, opts: SampleOptions) -> Vec<Value> {
        let stream = self.export(Format::Jsonl, opts, true);
        let bytes = self.export(Format::Samples, opts, false);
        let mut rows = vec![];
        let mut offline = vec![];
        let checked = archive::read(stream.as_slice(), Some(opts), |s| {
            rows.push(serde_json::to_value(s).unwrap());
            serde_json::to_writer(&mut offline, s).unwrap();
            offline.push(b'\n');
            Ok(())
        })
        .unwrap();
        assert_eq!(bytes, offline);
        assert_eq!(checked.stats.samples, rows.len() as u64);
        rows
    }
}
fn groups() -> SampleOptions {
    SampleOptions {
        by_paragraph: true,
        ..SampleOptions::default()
    }
}

#[test]
fn hand_edits_span_saves_but_exclude_machine_and_clipboard_input() {
    let mut m = Manuscript::new();
    m.add("天", "composition");
    m.add("亮了", "typing");
    m.replace_tail("pen", "亮了", "黑了🚣", "replace");
    m.add("。", "composition");
    m.add("不是手写", "assistant");
    m.add("雾", "typing");
    m.add("别处文字", "paste");
    m.add("起", "typing");
    let rows = m.samples(groups());
    assert_eq!(rows.len(), 3, "{rows:#?}");
    let first = &rows[0];
    assert_eq!(first["span"]["steps"], 4);
    assert_eq!(first["span"]["firstRevision"], 2);
    assert_eq!(first["revision"], 5);
    assert_eq!(
        first["span"]["inputs"],
        json!(["composition", "typing", "replace"])
    );
    assert_eq!(first["after"]["head"], 6);
    assert_eq!(first["changes"][0]["inserted"], "天黑了🚣。");
    assert_eq!(rows[1]["changes"][0]["inserted"], "雾");
    assert_eq!(rows[2]["changes"][0]["inserted"], "起");
    let edits = m.samples(SampleOptions::default());
    assert_eq!(edits.len(), 6);
    assert!(edits.iter().all(|r| r.get("span").is_none()));
}

#[test]
fn thought_and_reading_permission_are_independent_and_link_only_prior_events() {
    let mut m = Manuscript::new();
    m.add("雨", "typing");
    m.add("夜。", "composition");
    m.add("\n// ", "comment");
    m.add("先藏好", "composition");
    m.add("那盏灯。", "composition");
    m.add("\n", "comment");
    m.read("outline", "入夜前的钟声");
    m.read("outline", "入夜前的钟声");
    m.read("note", "不要泄露的随手记");
    m.add("远处", "composition");
    m.add("没有灯。", "typing");
    m.read("person", "后来才看的名字");
    let opts = groups();
    let plain = m.samples(opts);
    assert_eq!(plain.len(), 2, "{plain:#?}");
    assert_eq!(plain[1]["span"]["line"], 2);
    let encoded = serde_json::to_string(&plain).unwrap();
    for name in [
        "先藏好",
        "入夜前",
        "不要泄露",
        "后来",
        "consultations",
        "thoughts",
        "sourceLine",
    ] {
        assert!(!encoded.contains(name), "{encoded}");
    }
    let mut filtered = vec![];
    archive::read(
        m.export(Format::Jsonl, opts, false).as_slice(),
        Some(opts),
        |s| {
            filtered.push(serde_json::to_value(s).unwrap());
            Ok(())
        },
    )
    .unwrap();
    assert_eq!(plain, filtered);
    let refs = m.samples(SampleOptions {
        include_research: true,
        ..opts
    });
    assert_eq!(
        refs[1]["span"]["consultations"].as_array().unwrap().len(),
        1
    );
    assert_eq!(refs[1]["span"]["consultations"][0]["label"], "入夜前的钟声");
    assert_eq!(refs[1]["span"]["consultations"][0]["line"], 9);
    assert!(refs[1]["span"].get("sourceLine").is_none());
    assert!(!serde_json::to_string(&refs).unwrap().contains("不要泄露"));
    let notes = m.samples(SampleOptions {
        include_reflections: true,
        ..opts
    });
    assert_eq!(notes.len(), 3);
    assert_eq!(notes[1]["content"], "先藏好那盏灯。");
    assert_eq!(notes[2]["span"]["thoughts"], json!([notes[1]["seq"]]));
    assert_eq!(notes[2]["span"]["sourceLine"], 3);
    assert!(notes[2]["span"].get("consultations").is_none());
    let report=m.engine.call("training.preview",json!({"id":m.id,"revision":m.revision,"options":{"byParagraph":true,"includeResearch":true,"includeReflections":false,"includeImports":false}})).unwrap();
    assert_eq!(report["edits"], 2);
    assert_eq!(report["editSteps"], 4);
    assert_eq!(report["consultations"], 1);
    assert_eq!(report["excerpts"][1]["span"], refs[1]["span"]);
}

#[test]
fn notes_describe_the_neighboring_paragraphs_even_when_the_writer_moves_around() {
    let opts = SampleOptions {
        include_reflections: true,
        ..groups()
    };
    let local = |paragraph: &str| {
        let mut m = Manuscript::new();
        let base = "初见。\n重逢。\n别离。";
        m.add(base, "paste");
        m.pos = 3;
        m.add("\n// ", "comment");
        m.add("不要直接说出名字", "composition");
        m.add("\n// ", "comment");
        m.add("先给他一个背影", "typing");
        // Choose where to resume without changing the manuscript.
        m.pos = if paragraph == "初见" {
            3
        } else {
            m.pos + if paragraph == "重逢" { 4 } else { 8 }
        };
        m.add("风起。", "composition");
        m.samples(opts)
    };
    for paragraph in ["初见", "重逢"] {
        let rows = local(paragraph);
        assert_eq!(rows.len(), 3, "{rows:#?}");
        assert_eq!(
            rows[2]["span"]["thoughts"],
            json!([rows[0]["seq"], rows[1]["seq"]])
        );
    }
    let distant = local("别离");
    assert_eq!(distant.len(), 3);
    assert_eq!(distant[2]["span"]["line"], 3);
    assert_eq!(distant[2]["span"]["sourceLine"], 5);
    assert!(distant[2]["span"].get("thoughts").is_none());
}

#[test]
fn one_action_that_writes_two_notes_has_only_one_event_link() {
    let mut m = Manuscript::new();
    m.add("细雨。", "typing");
    m.add("\n// 先听声音\n// 再看灯", "composition");
    m.add("\n", "comment");
    m.add("船来了。", "typing");
    let rows = m.samples(SampleOptions {
        include_reflections: true,
        ..groups()
    });
    assert_eq!(rows.len(), 4, "{rows:#?}");
    assert_eq!(rows[1]["seq"], rows[2]["seq"]);
    assert_eq!(rows[3]["span"]["thoughts"], json!([rows[1]["seq"]]));
}

#[test]
fn no_op_revisions_disappear_and_time_and_sessions_are_hard_boundaries() {
    let mut m = Manuscript::new();
    m.add("删除我", "typing");
    m.replace_tail("pen", "删除我", "", "delete");
    m.read("outline", "已过期的查阅");
    m.at += 300_000;
    m.add("回", "typing");
    m.at += 300_000;
    m.add("首", "composition");
    m.replace_tail("another", "", "见", "typing");
    m.replace_tail("another", "", "潮", "composition");
    let rows = m.samples(SampleOptions {
        include_research: true,
        ..groups()
    });
    assert_eq!(rows.len(), 3);
    assert_eq!(rows[0]["changes"][0]["inserted"], "回");
    assert!(rows[0]["span"].get("consultations").is_none());
    assert_eq!(rows[1]["changes"][0]["inserted"], "首");
    assert_eq!(rows[2]["changes"][0]["inserted"], "见潮");
    assert_eq!(rows[2]["span"]["steps"], 2);
}

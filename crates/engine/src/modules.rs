//! Linked writing modules. A host can select groups or replace individual
//! providers before assembly without changing the engine or transports.
use crate::{
    Result, followups, growth, journal, library,
    model::*,
    notation, publication,
    registry::{Binder, Manifest, Module, Query, Registry, Runtime},
    search, store, topics, training,
};
use rusqlite::Connection;
use std::sync::Arc;

const API: &[&str] = &["api.register"];

/// Contract used by the assistant. The provider must honor the requested
/// workspace version, book identity and the author's note visibility.
pub struct PassageLookup(pub fn(&Connection, AssistantSearch) -> Result<Vec<Passage>>);

#[derive(Debug)]
struct TextService;
impl TextService {
    fn commit(&self, runtime: &mut Runtime, b: Batch) -> Result<Ack> {
        store::commit(&mut runtime.db, b, &runtime.categories)
    }
}
pub fn builtins() -> Registry {
    let mut reg = Registry::default();
    writing(&mut reg);
    records(&mut reg);
    retrieval(&mut reg);
    assistant(&mut reg);
    reg
}

pub fn writing(reg: &mut Registry) {
    reg.register(
        Module::new(
            Manifest::new("local.store", "本地存储").asks("storage.open"),
            |b| b.provide(TextService),
        ),
        &["storage.open"],
    );
    reg.register(
        Module::new(
            Manifest::new("books", "作品与章节")
                .depends("local.store", "^1")
                .asks("api.register"),
            |b| {
                b.route("book.list", |ctx, _: Empty| store::list(&ctx.db))?;
                b.route("book.create", |ctx, input| {
                    store::create(&mut ctx.db, input)
                })?;
                b.route("book.restore", |ctx, input| {
                    store::restore(&mut ctx.db, input)
                })?;
                b.route("book.open", |ctx, input: Id| ctx.project(&input.id))?;
                b.query("book.desk", library::desk)?;
                b.query("book.snapshot", |db, input: Version| {
                    let p = store::version(db, &input.id, input.revision)?;
                    store::snapshot(db, &p.doc)
                })?;
                b.route("book.trash", |ctx, input| store::trash(&mut ctx.db, input))?;
                b.route("book.erase", |ctx, input| store::erase(&mut ctx.db, input))?;
                b.route("chapter.read", |ctx, input| ctx.read(input))
            },
        ),
        API,
    );
    reg.register(
        Module::new(
            Manifest::new("cards", "灵感与设定")
                .depends("books", "^1")
                .asks("cards.contribute")
                .asks("api.register"),
            |b| {
                b.query("card.list", |db, _: Empty| library::all_cards(db))?;
                let cards = [
                    (
                        "idea",
                        "灵感",
                        "记下一个画面、一句对白，或一个还没想明白的问题。",
                    ),
                    (
                        "outline",
                        "大纲",
                        "这一章有什么转折？人物的选择会改变什么？",
                    ),
                    (
                        "person",
                        "人物",
                        "愿望、弱点、隐瞒的事，以及人物之间的关系。",
                    ),
                    (
                        "world",
                        "世界观",
                        "记录地点、规则、年代，或在故事里反复出现的意象。",
                    ),
                    ("time", "时间线", "何时发生？谁在场？这件事又引出了什么？"),
                ]
                .into_iter()
                .map(|(id, label, prompt)| CardGroup {
                    id: id.into(),
                    label: label.into(),
                    prompt: prompt.into(),
                })
                .collect();
                b.contribute(Contributions {
                    cards,
                    snippets: vec![],
                })
            },
        ),
        &["cards.contribute", "api.register"],
    );
    reg.register(
        Module::new(
            Manifest::new("manuscript", "正文编辑")
                .depends("local.store", "^1")
                .depends("cards", "^1")
                .asks("api.register"),
            |b| {
                b.query("manuscript.notes", notation::notes)?;
                let text: Arc<TextService> = b.resolve("local.store")?;
                b.route("manuscript.commit", move |ctx, batch| {
                    text.commit(ctx, batch)
                })
            },
        ),
        API,
    );
    reg.register(
        Module::new(
            Manifest::new("templates", "写作模板")
                .depends("manuscript", "^1")
                .asks("snippets.contribute"),
            |b| {
                b.contribute(Contributions {
                    cards: vec![],
                    snippets: vec![
                        Snippet {
                            title: "场景分隔".into(),
                            body: "\n\n　　　　＊　＊　＊\n\n".into(),
                        },
                        Snippet {
                            title: "场景提纲".into(),
                            body: "// 地点与时间：\n// 出场人物：\n// 目标：\n// 冲突：\n// 转折："
                                .into(),
                        },
                    ],
                })
            },
        ),
        &["snippets.contribute"],
    );
}

pub fn records(reg: &mut Registry) {
    reg.register(
        Module::new(
            Manifest::new("history", "创作轨迹")
                .depends("manuscript", "^1")
                .asks("api.register"),
            |b| {
                b.route("history.record", |ctx, input| {
                    store::recording(&mut ctx.db, input)
                })?;
                b.route("history.clear", |ctx, input| {
                    store::purge(&mut ctx.db, input)
                })?;
                b.query("history.list", journal::history)?;
                b.query("history.replay", journal::replay)?;
                b.query("history.inspect", journal::inspect)?;
                b.query("history.passage", journal::passage)?;
                b.query("history.export", journal::export)
            },
        ),
        API,
    );
    reg.register(
        Module::new(
            Manifest::new("training", "训练样本预览")
                .depends("history", "^1")
                .asks("api.register"),
            |b| b.query("training.preview", training::preview),
        ),
        API,
    );
    reg.register(
        Module::new(
            Manifest::new("growth", "写作足迹")
                .depends("manuscript", "^1")
                .asks("api.register"),
            |b| {
                b.query("growth.summary", growth::summary)?;
                b.query("growth.day", growth::day)?;
                b.route("growth.configure", |ctx, input| {
                    growth::configure(&mut ctx.db, input)
                })
            },
        ),
        API,
    );
    reg.register(
        Module::new(
            Manifest::new("publication", "章节发布")
                .depends("manuscript", "^1")
                .asks("api.register"),
            |b| {
                b.query("publication.prepare", publication::prepare)?;
                b.query("publication.list", publication::list)?;
                b.route("publication.mark", |ctx, input| {
                    publication::mark(&mut ctx.db, input)
                })
            },
        ),
        API,
    );
}

pub fn retrieval(reg: &mut Registry) {
    // Pick a precompiled search strategy once for both search clients.
    // The scan variant never builds an in-memory set of candidate IDs.
    fn install<const PREFILTER: bool>(b: &mut Binder<'_>) -> Result<()> {
        b.provide(PassageLookup(search::passages::<PREFILTER>))?;
        b.query("library.search", search::library::<PREFILTER>)
    }
    reg.register(
        Module::new(
            Manifest::new("search", "全文检索")
                .depends("books", "^1")
                .asks("api.register"),
            install::<true>,
        )
        .variant("scan", install::<false>),
        API,
    );
}

pub fn assistant(reg: &mut Registry) {
    reg.register(
        Module::new(
            Manifest::new("assistant", "小鹭 · 写作助手")
                .depends("manuscript", "^1")
                .depends("cards", "^1")
                .depends("search", "^1")
                .depends("history", "^1")
                .asks("api.register"),
            |b| {
                crate::plugins::register(b)?;
                b.query("assistant.tools", |_, _: Empty| {
                    Ok(yanzhou_assistant::catalog())
                })?;
                let lookup = b.resolve::<PassageLookup>("search")?;
                b.query("assistant.search", lookup.0)?;
                b.query("assistant.followups", followups::list)?;
                b.query("assistant.topics", topics::list)?;
                b.query("assistant.recall", topics::read)?;
                b.query("assistant.lookup", topics::search)?;
                b.route("assistant.checkpoint", |ctx, input| {
                    topics::save(&mut ctx.db, input)
                })?;
                b.route("assistant.remember", |ctx, input| {
                    followups::save(&mut ctx.db, input)
                })
            },
        ),
        API,
    );
}

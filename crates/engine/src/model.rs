//! Versioned wire format. Text offsets count UTF-16 code units, just like editor positions.
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

macro_rules! record {
    ($name:ident { $($field:ident : $ty:ty),* $(,)? }) => {
        #[derive(Clone, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
        #[serde(deny_unknown_fields, rename_all = "camelCase")]
        pub struct $name { $(pub $field: $ty),* }
    }
}

record!(Empty {});

// Assistant memory has a separate lifetime and concurrency boundary from
// the manuscript. There are deliberately no fields for tool transcripts,
// credentials, editor state, selection data or read grants.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TopicState {
    Open,
    Waiting,
    Paused,
    Closed,
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ExchangeState {
    Running,
    Waiting,
    Paused,
    Answered,
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum RecallKind {
    Goal,
    Person,
    Place,
    Event,
    Rule,
    Pending,
    Proposal,
}
record!(TopicMemory {
    ordinal: u32,
    kind: RecallKind,
    text: String,
});
// Resumable work is descriptive. No tool calls, permissions, execution
// tokens, placements in the editor or credentials cross a restart.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TopicMode {
    Talk,
    Plan,
    Work,
    Merge,
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TopicRole {
    Writing,
    Outline,
    Person,
    Time,
    World,
    Check,
    Prose,
    Ideas,
}
record!(TopicStep {
    role: TopicRole,
    goal: String,
});
record!(TopicTask {
    id: String,
    root: u32,
    ordinal: u32,
    trail: Option<Vec<u32>>,
    mode: TopicMode,
    state: ExchangeState,
    series: bool,
    merge: bool,
    jobs: Vec<TopicStep>,
    choices: Vec<String>,
});
record!(TopicHead {
    id: String,
    lane: String,
    title: String,
    state: TopicState,
    updated_at: u64,
    turns: u32,
    memories: Vec<TopicMemory>,
    linked: Vec<String>,
    tasks: Option<Vec<TopicTask>>,
});
record!(TopicExchange {
    id: String,
    ordinal: u32,
    state: ExchangeState,
    question: String,
    answer: String,
});
record!(TopicDesk {
    generation: u64,
    client: String,
    lane: String,
    active: Option<String>,
    shared: bool,
    topics: Vec<TopicHead>,
});
record!(TopicRead {
    id: String,
    topic: String,
    before: Option<u32>,
    generation: u64,
});
record!(TopicPage {
    turns: Vec<TopicExchange>,
    more: bool,
});
record!(TopicSearch {
    id: String,
    client: String,
    generation: u64,
    lane: String,
    topic: Option<String>,
    words: Vec<String>,
});
record!(TopicHit {
    topic: String,
    memory: TopicMemory,
});
record!(TopicCheckpoint {
    id: String,
    generation: u64,
    client: String,
    lane: String,
    active: Option<String>,
    shared: bool,
    head: Option<TopicHead>,
    exchange: Option<TopicExchange>,
    forget: Option<String>,
});
record!(TopicReceipt { generation: u64 });
record!(Details {
    title: String,
    genre: String,
    cover: String,
    goal: u32,
    synopsis: String,
});
#[derive(Clone, Copy, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Origin {
    Original,
    Imported,
    Sample,
}
record!(Chapter {
    id: String,
    title: String,
    words: u32
});
record!(Selection {
    anchor: u32,
    head: u32
});
#[derive(Clone, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Anchor {
    pub chapter: String,
    pub selection: Selection,
    pub quote: String,
    pub revision: u64,
    /// Present only when the author deliberately annotates a past revision.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub event: Option<u64>,
}
record!(Card {
    id: String, category: String, title: String, content: String,
    chapter: Option<String>, anchor: Option<Anchor>, updated_at: u64,
});
record!(Document {
    id: String, details: Details, origin: Origin, chapters: Vec<Chapter>,
    cards: Vec<Card>, active: String,
});
record!(Project {
    doc: Document,
    revision: u64,
    updated_at: u64,
    recording: bool,
    trashed: bool,
    epoch: u32,
});
record!(Summary {
    id: String,
    details: Details,
    origin: Origin,
    chapters: u32,
    words: u64,
    cards: u32,
    last_chapter: String,
    revision: u64,
    updated_at: u64,
    recording: bool,
    trashed: bool,
});
impl Project {
    pub fn summary(&self) -> Summary {
        let d = &self.doc;
        Summary {
            id: d.id.clone(),
            details: d.details.clone(),
            origin: d.origin,
            chapters: d.chapters.len() as u32,
            cards: d.cards.len() as u32,
            words: d.chapters.iter().map(|c| c.words as u64).sum(),
            last_chapter: d
                .chapters
                .iter()
                .find(|c| c.id == d.active)
                .map(|c| c.title.clone())
                .unwrap_or_default(),
            revision: self.revision,
            updated_at: self.updated_at,
            recording: self.recording,
            trashed: self.trashed,
        }
    }
}
record!(InitialChapter {
    title: String,
    body: String
});
record!(Create {
    details: Details, origin: Origin, chapters: Vec<InitialChapter>, recording: bool,
});
record!(Id { id: String });
record!(Read {
    id: String,
    chapter: String,
    revision: u64
});
record!(Version {
    id: String,
    revision: u64
});
record!(Switch {
    id: String,
    revision: u64,
    enabled: bool
});
record!(Change {
    from: u32,
    removed: String,
    inserted: String
});

#[derive(Clone, Copy, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Input {
    Typing,
    Composition,
    Paste,
    Cut,
    Drop,
    Delete,
    Undo,
    Redo,
    Replace,
    Restore,
    Template,
    Indent,
    Comment,
    Reference,
    Assistant,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Use {
    Browse,
    Read,
    Cite,
    Ask,
    Lookup,
    Accept,
    Return,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Gesture {
    Open,
    Leave,
    Focus,
    Blur,
    Select,
    Copy,
    CopyProse,
    Preview,
    ResumeWriting,
    Find,
    FocusMode,
    NormalMode,
    Export,
    SwitchView,
    Pause,
    Resume,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Transport {
    Desktop,
    Android,
    Web,
}
record!(Client {
    host: Transport,
    view: String,
    engine: String,
    fingerprint: String,
});

/// A single, reversible author operation. Multiple changes in an edit use the coordinates
/// of the *original* text. No action is permitted to read a clock or generate random IDs.
#[derive(Clone, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Op {
    Describe {
        details: Details,
    },
    Add {
        id: String,
        title: String,
        body: String,
        after: Option<String>,
    },
    Rename {
        chapter: String,
        title: String,
    },
    Move {
        chapter: String,
        index: u32,
    },
    Remove {
        chapter: String,
    },
    Visit {
        chapter: String,
    },
    Edit {
        chapter: String,
        changes: Vec<Change>,
        via: Input,
        before: Selection,
        after: Selection,
    },
    PutCard {
        card: Box<Card>,
    },
    DeleteCard {
        id: String,
    },
    Checkpoint {
        chapter: String,
        label: String,
    },
    Consult {
        chapter: String,
        action: Use,
        category: String,
        label: String,
        target: Option<String>,
        line: Option<u32>,
    },
    Gesture {
        chapter: String,
        name: Gesture,
        selection: Option<Selection>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        client: Option<Client>,
    },
}
record!(Step { at: u64, op: Op });
// Opening a blank page writes nothing. The first durable change creates the
// work and its baseline in the SAME transaction, also on outbox recovery.
record!(FirstPage {
    details: Details,
    chapter: String,
    title: String,
    recording: bool
});
#[derive(Clone, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Batch {
    pub id: String,
    pub revision: u64,
    pub session: String,
    pub request_id: String,
    pub steps: Vec<Step>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_page: Option<FirstPage>,
}
record!(Margin {
    chapter: String,
    line: u32,
    from: u32,
    to: u32,
    text: String
});
record!(Margins { revision: u64, titles:BTreeMap<String,String>, notes: Vec<Margin> });
record!(Ack { revision: u64, updated_at: u64, words: BTreeMap<String,u32> });
record!(Body {
    body: String,
    revision: u64
});
record!(Snapshot { doc: Document, bodies: BTreeMap<String, String> });

#[derive(Clone, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Payload {
    Baseline { snapshot: Box<Snapshot> },
    Action { step: Step },
    Paused,
    Omitted,
    Recycled { trashed: bool },
}
record!(Event {
    schema: u32,
    seq: u64,
    project: String,
    epoch: u32,
    revision: u64,
    session: String,
    request_id: String,
    index: u32,
    saved_at: u64,
    payload: Payload,
});
#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum HistoryFilter {
    #[default]
    All,
    Changes,
    Checkpoints,
    Edits,
    Cards,
    Flow,
    Writing,
    Thinking,
    Research,
    Assistance,
}
record!(Activity {
    tool: String, first: u64, started_at: u64, ended_at: u64,
    label: String, chapter_title: String, line: Option<u32>,
    target: Option<String>, excerpt: String, delta: i64
});
record!(Page { id: String, before: Option<u64>, limit: u32, filter: Option<HistoryFilter> });
record!(HistoryItem {
    seq: u64, revision: u64, epoch: u32, saved_at: u64,
    kind: String, chapter: Option<String>, description: String,
    activity: Option<Activity>,
});
record!(AssistantSearch {
    id: String,
    revision: u64,
    query: String,
    include_notes: bool,
    bookends_before: Option<String>
});
record!(Passage {
    chapter: String,
    title: String,
    line: u32,
    text: String
});
record!(Desk {
    excerpt: String,
    materials: BTreeMap<String, String>,
    last_action: String,
});
#[derive(Clone, Copy, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Typesetting {
    Original,
    Indented,
    Compact,
    Spaced,
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PublicationStage {
    Planned,
    Submitted,
    Published,
}
record!(ProofRequest {
    id: String,
    chapter: String,
    revision: u64,
    typesetting: Typesetting,
    drop_number: bool,
});
record!(ChapterProof {
    title: String,
    body: String,
    words: u32,
    hidden: u32,
    can_drop_number: bool,
    digest: String,
});
record!(PublicationReceipt {
    chapter: String, destination: String, stage: PublicationStage, planned_at: Option<u64>,
    marked_at: u64, digest: String, token: String,
    typesetting: Typesetting, drop_number: bool,
});
record!(PublicationChange {
    request: ProofRequest, destination: String, stage: Option<PublicationStage>,
    planned_at: Option<u64>, digest: String, previous: Option<String>,
});
record!(Publications { items: Vec<PublicationReceipt> });
record!(GrowthDate { day: String });
record!(DayReport { day: String, by_book: BTreeMap<String, u64> });
record!(GrowthDay {
    day: String,
    words: u64
});
record!(Growth {
    enabled: bool, today: String, days: Vec<GrowthDay>, total: u64,
    active_days: u64, by_book: BTreeMap<String, u64>
});
record!(GrowthSettings {
    enabled: bool,
    clear: bool
});
record!(History { items: Vec<HistoryItem>, more: bool, total: u64 });
record!(Export {
    id: String,
    revision: u64,
    after: u64,
    limit: u32,
    include_cards: bool,
});
record!(Rows { events: Vec<Event>, more: bool });
record!(Replay {
    id: String,
    seq: u64
});
record!(Inspect {id: String, seq: u64, filter: Option<HistoryFilter>});
record!(PassageLine {
    line: u32,
    text: String,
    truncated: bool
});
record!(HistoryPassage {
    chapter: String, title: String, selected: Option<u32>, lines: Vec<PassageLine>,
    material: Option<PassageLine>, material_title: Option<String>
});
record!(Review {
    snapshot: Snapshot, item: HistoryItem, step: Option<Step>,
    previous: Option<u64>, next: Option<u64>
});
record!(Search { query: String, id: Option<String> });
record!(Hit {
    id: String, chapter: Option<String>, card: Option<String>, title: String, excerpt: String,
});
record!(CardGroup {
    id: String,
    label: String,
    prompt: String
});
record!(Snippet {
    title: String,
    body: String
});
record!(Contributions { cards: Vec<CardGroup>, snippets: Vec<Snippet> });
record!(CardEntry { project: String, book_title: String, chapter_title: Option<String>, card: Card });
record!(Backup {
    schema: u32,
    snapshot: Snapshot
});
record!(Restore {
    backup: Backup,
    details: Details,
    recording: bool
});

/// Book-scoped creative commitments. No credentials, model transcripts,
/// manuscript extracts or review permissions are stored here.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FollowKind {
    Person,
    Place,
    Event,
    Thread,
    Setting,
    Other,
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FollowStatus {
    Open,
    Suggested,
    Later,
    Done,
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FollowSource {
    Author,
    Story,
}
record!(FollowItem {
    id: String,
    text: String,
    kind: FollowKind,
    status: FollowStatus,
    source: FollowSource,
    chapter: String,
    created_at: u64,
});
record!(FollowList {generation: u64,items: Vec<FollowItem>});
record!(FollowCommit {id:String,generation: u64,items: Vec<FollowItem>});

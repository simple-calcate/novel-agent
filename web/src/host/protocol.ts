// Generated from Rust. Run npm run generate to update.
export type Ack = {
  revision: number;
  updatedAt: number;
  words: Record<string, number>;
};
export type Activity = {
  chapterTitle: string;
  delta: number;
  endedAt: number;
  excerpt: string;
  first: number;
  label: string;
  line?: number | null;
  startedAt: number;
  target?: string | null;
  tool: string;
};
export type Anchor = {
  chapter: string;
  event?: number | null;
  quote: string;
  revision: number;
  selection: Selection;
};
export type AssistantSearch = {
  bookendsBefore?: string | null;
  id: string;
  includeNotes: boolean;
  query: string;
  revision: number;
};
export type AssistantTool = {
  description: string;
  name: Tool;
  scope: string;
};
export type Backend = "portable" | "native";
export type Backup = {
  schema: number;
  snapshot: Snapshot;
};
export type Batch = {
  firstPage?: FirstPage | null;
  id: string;
  requestId: string;
  revision: number;
  session: string;
  steps: Array<Step>;
};
export type Body = {
  body: string;
  revision: number;
};
export type Card = {
  anchor?: Anchor | null;
  category: string;
  chapter?: string | null;
  content: string;
  id: string;
  title: string;
  updatedAt: number;
};
export type CardEntry = {
  bookTitle: string;
  card: Card;
  chapterTitle?: string | null;
  project: string;
};
export type Change = {
  from: number;
  inserted: string;
  removed: string;
};
export type Chapter = {
  id: string;
  title: string;
  words: number;
};
export type ChapterProof = {
  body: string;
  canDropNumber: boolean;
  digest: string;
  hidden: number;
  title: string;
  words: number;
};
export type Client = {
  engine: string;
  fingerprint: string;
  host: Transport;
  view: string;
};
export type Consultation = {
  action: Use;
  at: number;
  category: string;
  chapter: string;
  label: string;
  line?: number | null;
  seq: number;
  target?: string | null;
};
export type Create = {
  chapters: Array<InitialChapter>;
  details: Details;
  origin: Origin;
  recording: boolean;
};
export type DayReport = {
  byBook: Record<string, number>;
  day: string;
};
export type Desk = {
  excerpt: string;
  lastAction: string;
  materials: Record<string, string>;
};
export type Details = {
  cover: string;
  genre: string;
  goal: number;
  synopsis: string;
  title: string;
};
export type Document = {
  active: string;
  cards: Array<Card>;
  chapters: Array<Chapter>;
  details: Details;
  id: string;
  origin: Origin;
};
export type Empty = Record<string, never>;
export type Event = {
  epoch: number;
  index: number;
  payload: Payload;
  project: string;
  requestId: string;
  revision: number;
  savedAt: number;
  schema: number;
  seq: number;
  session: string;
};
export type Excerpt =
  | {
      inserted: string;
      kind: "edit";
      parts: number;
      prefix: string;
      removed: string;
      seq: number;
      span?: ParagraphSpan | null;
      suffix: string;
    }
  | {
      content: string;
      kind: "reflection";
      quote: string;
      retrospective: boolean;
      seq: number;
    };
export type ExchangeState = "running" | "waiting" | "paused" | "answered";
export type Export = {
  after: number;
  id: string;
  includeCards: boolean;
  limit: number;
  revision: number;
};
export type FirstPage = {
  chapter: string;
  details: Details;
  recording: boolean;
  title: string;
};
export type FollowCommit = {
  generation: number;
  id: string;
  items: Array<FollowItem>;
};
export type FollowItem = {
  chapter: string;
  createdAt: number;
  id: string;
  kind: FollowKind;
  source: FollowSource;
  status: FollowStatus;
  text: string;
};
export type FollowKind =
  "person" | "place" | "event" | "thread" | "setting" | "other";
export type FollowList = {
  generation: number;
  items: Array<FollowItem>;
};
export type FollowSource = "author" | "story";
export type FollowStatus = "open" | "suggested" | "later" | "done";
export type Gesture =
  | "open"
  | "leave"
  | "focus"
  | "blur"
  | "select"
  | "copy"
  | "copyProse"
  | "preview"
  | "resumeWriting"
  | "find"
  | "focusMode"
  | "normalMode"
  | "export"
  | "switchView"
  | "pause"
  | "resume";
export type Growth = {
  activeDays: number;
  byBook: Record<string, number>;
  days: Array<GrowthDay>;
  enabled: boolean;
  today: string;
  total: number;
};
export type GrowthDate = {
  day: string;
};
export type GrowthDay = {
  day: string;
  words: number;
};
export type GrowthSettings = {
  clear: boolean;
  enabled: boolean;
};
export type History = {
  items: Array<HistoryItem>;
  more: boolean;
  total: number;
};
export type HistoryFilter =
  | "all"
  | "changes"
  | "checkpoints"
  | "edits"
  | "cards"
  | "flow"
  | "writing"
  | "thinking"
  | "research"
  | "assistance";
export type HistoryItem = {
  activity?: Activity | null;
  chapter?: string | null;
  description: string;
  epoch: number;
  kind: string;
  revision: number;
  savedAt: number;
  seq: number;
};
export type HistoryPassage = {
  chapter: string;
  lines: Array<PassageLine>;
  material?: PassageLine | null;
  materialTitle?: string | null;
  selected?: number | null;
  title: string;
};
export type Hit = {
  card?: string | null;
  chapter?: string | null;
  excerpt: string;
  id: string;
  title: string;
};
export type Id = {
  id: string;
};
export type InitialChapter = {
  body: string;
  title: string;
};
export type Input =
  | "typing"
  | "composition"
  | "paste"
  | "cut"
  | "drop"
  | "delete"
  | "undo"
  | "redo"
  | "replace"
  | "restore"
  | "template"
  | "indent"
  | "comment"
  | "reference"
  | "assistant";
export type Inspect = {
  filter?: HistoryFilter | null;
  id: string;
  seq: number;
};
export type Margin = {
  chapter: string;
  from: number;
  line: number;
  text: string;
  to: number;
};
export type Margins = {
  notes: Array<Margin>;
  revision: number;
  titles: Record<string, string>;
};
export type Op =
  | {
      details: Details;
      type: "describe";
    }
  | {
      after?: string | null;
      body: string;
      id: string;
      title: string;
      type: "add";
    }
  | {
      chapter: string;
      title: string;
      type: "rename";
    }
  | {
      chapter: string;
      index: number;
      type: "move";
    }
  | {
      chapter: string;
      type: "remove";
    }
  | {
      chapter: string;
      type: "visit";
    }
  | {
      after: Selection;
      before: Selection;
      changes: Array<Change>;
      chapter: string;
      type: "edit";
      via: Input;
    }
  | {
      card: Card;
      type: "putCard";
    }
  | {
      id: string;
      type: "deleteCard";
    }
  | {
      chapter: string;
      label: string;
      type: "checkpoint";
    }
  | {
      action: Use;
      category: string;
      chapter: string;
      label: string;
      line?: number | null;
      target?: string | null;
      type: "consult";
    }
  | {
      chapter: string;
      client?: Client | null;
      name: Gesture;
      selection?: Selection | null;
      type: "gesture";
    };
export type Origin = "original" | "imported" | "sample";
export type Page = {
  before?: number | null;
  filter?: HistoryFilter | null;
  id: string;
  limit: number;
};
export type ParagraphSpan = {
  consultations?: Array<Consultation>;
  firstIndex: number;
  firstRevision: number;
  firstSeq: number;
  inputs: Array<Input>;
  line: number;
  sourceLine?: number | null;
  startedAt: number;
  steps: number;
  thoughts?: Array<number>;
};
export type Passage = {
  chapter: string;
  line: number;
  text: string;
  title: string;
};
export type PassageLine = {
  line: number;
  text: string;
  truncated: boolean;
};
export type Payload =
  | {
      snapshot: Snapshot;
      type: "baseline";
    }
  | {
      step: Step;
      type: "action";
    }
  | {
      type: "paused";
    }
  | {
      type: "omitted";
    }
  | {
      trashed: boolean;
      type: "recycled";
    };
export type PluginAction =
  | "enable"
  | "disable"
  | "onPause"
  | "offPause"
  | "connect"
  | "disconnect"
  | "remove";
export type PluginCall = {
  client?: string | null;
  input: PluginInput;
  pause: boolean;
  target: PluginRef;
};
export type PluginCase = {
  expect: number;
  input: PluginInput;
  marks?: Array<number>;
};
export type PluginChange = {
  action: PluginAction;
  client?: string | null;
  target: PluginRef;
};
export type PluginInfo = {
  client: string;
  description: string;
  enabled: boolean;
  key: string;
  pause: boolean;
  previous: boolean;
  revision: string;
  tests: number;
  title: string;
};
export type PluginInput = {
  a?: number;
  b?: number;
  c?: number;
  d?: number;
  text?: string;
};
export type PluginOutput = {
  marks: Array<number>;
  value: number;
};
export type PluginPublish = {
  client: string;
  id: string;
  ticket: string;
};
export type PluginReceipt = {
  backend: Backend;
  key: string;
  tests: number;
  ticket?: string | null;
};
export type PluginRef = {
  id: string;
  key: string;
  revision: string;
};
export type PluginResult = {
  backend: Backend;
  output: PluginOutput;
};
export type PluginSpec = {
  api: number;
  description: string;
  id: string;
  source: string;
  tests: Array<PluginCase>;
  title: string;
};
export type PluginTest = {
  base?: string | null;
  client: string;
  id: string;
  spec: PluginSpec;
  testOnly?: boolean | null;
};
export type Project = {
  doc: Document;
  epoch: number;
  recording: boolean;
  revision: number;
  trashed: boolean;
  updatedAt: number;
};
export type ProofRequest = {
  chapter: string;
  dropNumber: boolean;
  id: string;
  revision: number;
  typesetting: Typesetting;
};
export type PublicationChange = {
  destination: string;
  digest: string;
  plannedAt?: number | null;
  previous?: string | null;
  request: ProofRequest;
  stage?: PublicationStage | null;
};
export type PublicationReceipt = {
  chapter: string;
  destination: string;
  digest: string;
  dropNumber: boolean;
  markedAt: number;
  plannedAt?: number | null;
  stage: PublicationStage;
  token: string;
  typesetting: Typesetting;
};
export type PublicationStage = "planned" | "submitted" | "published";
export type Publications = {
  items: Array<PublicationReceipt>;
};
export type Read = {
  chapter: string;
  id: string;
  revision: number;
};
export type RecallKind =
  "goal" | "person" | "place" | "event" | "rule" | "pending" | "proposal";
export type Replay = {
  id: string;
  seq: number;
};
export type Restore = {
  backup: Backup;
  details: Details;
  recording: boolean;
};
export type Review = {
  item: HistoryItem;
  next?: number | null;
  previous?: number | null;
  snapshot: Snapshot;
  step?: Step | null;
};
export type Rows = {
  events: Array<Event>;
  more: boolean;
};
export type SampleOptions = {
  byParagraph?: boolean;
  includeImports: boolean;
  includeReflections: boolean;
  includeResearch?: boolean;
};
export type Search = {
  id?: string | null;
  query: string;
};
export type Selection = {
  anchor: number;
  head: number;
};
export type Snapshot = {
  bodies: Record<string, string>;
  doc: Document;
};
export type Step = {
  at: number;
  op: Op;
};
export type Summary = {
  cards: number;
  chapters: number;
  details: Details;
  id: string;
  lastChapter: string;
  origin: Origin;
  recording: boolean;
  revision: number;
  trashed: boolean;
  updatedAt: number;
  words: number;
};
export type Switch = {
  enabled: boolean;
  id: string;
  revision: number;
};
export type Tool =
  | "list_chapters"
  | "read_chapter"
  | "search_book"
  | "find_materials"
  | "propose_card"
  | "propose_prose"
  | "test_plugin"
  | "load_plugin"
  | "read_plugin";
export type TopicCheckpoint = {
  active?: string | null;
  client: string;
  exchange?: TopicExchange | null;
  forget?: string | null;
  generation: number;
  head?: TopicHead | null;
  id: string;
  lane: string;
  shared: boolean;
};
export type TopicDesk = {
  active?: string | null;
  client: string;
  generation: number;
  lane: string;
  shared: boolean;
  topics: Array<TopicHead>;
};
export type TopicExchange = {
  answer: string;
  id: string;
  ordinal: number;
  question: string;
  state: ExchangeState;
};
export type TopicHead = {
  id: string;
  lane: string;
  linked: Array<string>;
  memories: Array<TopicMemory>;
  state: TopicState;
  tasks?: Array<TopicTask> | null;
  title: string;
  turns: number;
  updatedAt: number;
};
export type TopicHit = {
  memory: TopicMemory;
  topic: string;
};
export type TopicMemory = {
  kind: RecallKind;
  ordinal: number;
  text: string;
};
export type TopicMode = "talk" | "plan" | "work" | "merge";
export type TopicPage = {
  more: boolean;
  turns: Array<TopicExchange>;
};
export type TopicRead = {
  before?: number | null;
  generation: number;
  id: string;
  topic: string;
};
export type TopicReceipt = {
  generation: number;
};
export type TopicRole =
  | "writing"
  | "outline"
  | "person"
  | "time"
  | "world"
  | "check"
  | "prose"
  | "ideas";
export type TopicSearch = {
  client: string;
  generation: number;
  id: string;
  lane: string;
  topic?: string | null;
  words: Array<string>;
};
export type TopicState = "open" | "waiting" | "paused" | "closed";
export type TopicStep = {
  goal: string;
  role: TopicRole;
};
export type TopicTask = {
  choices: Array<string>;
  id: string;
  jobs: Array<TopicStep>;
  merge: boolean;
  mode: TopicMode;
  ordinal: number;
  root: number;
  series: boolean;
  state: ExchangeState;
  trail?: Array<number> | null;
};
export type TrainingPreview = {
  consultations: number;
  editSteps: number;
  edits: number;
  events: number;
  excerpts: Array<Excerpt>;
  reflections: number;
};
export type TrainingRequest = {
  id: string;
  options: SampleOptions;
  revision: number;
};
export type Transport = "desktop" | "android" | "web";
export type Typesetting = "original" | "indented" | "compact" | "spaced";
export type Use =
  "browse" | "read" | "cite" | "ask" | "lookup" | "accept" | "return";
export type Version = {
  id: string;
  revision: number;
};
export interface Methods {
  "assistant.checkpoint": [TopicCheckpoint, TopicReceipt];
  "assistant.followups": [Id, FollowList];
  "assistant.lookup": [TopicSearch, Array<TopicHit>];
  "assistant.pluginChange": [PluginChange, Array<PluginInfo>];
  "assistant.pluginPublish": [PluginPublish, PluginInfo];
  "assistant.pluginRevert": [PluginRef, PluginReceipt];
  "assistant.pluginRun": [PluginCall, PluginResult];
  "assistant.pluginSource": [PluginRef, PluginSpec];
  "assistant.pluginTest": [PluginTest, PluginReceipt];
  "assistant.plugins": [Id, Array<PluginInfo>];
  "assistant.recall": [TopicRead, TopicPage];
  "assistant.remember": [FollowCommit, FollowList];
  "assistant.search": [AssistantSearch, Array<Passage>];
  "assistant.tools": [Empty, Array<AssistantTool>];
  "assistant.topics": [Id, TopicDesk];
  "book.create": [Create, Project];
  "book.desk": [Version, Desk];
  "book.erase": [Version, null];
  "book.list": [Empty, Array<Summary>];
  "book.open": [Id, Project];
  "book.restore": [Restore, Project];
  "book.snapshot": [Version, Snapshot];
  "book.trash": [Switch, Project];
  "card.list": [Empty, Array<CardEntry>];
  "chapter.read": [Read, Body];
  "growth.configure": [GrowthSettings, Growth];
  "growth.day": [GrowthDate, DayReport];
  "growth.summary": [Empty, Growth];
  "history.clear": [Version, Project];
  "history.export": [Export, Rows];
  "history.inspect": [Inspect, Review];
  "history.list": [Page, History];
  "history.passage": [Inspect, HistoryPassage];
  "history.record": [Switch, Project];
  "history.replay": [Replay, Snapshot];
  "library.search": [Search, Array<Hit>];
  "manuscript.commit": [Batch, Ack];
  "manuscript.notes": [Id, Margins];
  "publication.list": [Id, Publications];
  "publication.mark": [PublicationChange, Publications];
  "publication.prepare": [ProofRequest, ChapterProof];
  "training.preview": [TrainingRequest, TrainingPreview];
}

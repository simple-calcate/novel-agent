CREATE TABLE projects(
  id TEXT PRIMARY KEY, data TEXT NOT NULL, summary TEXT NOT NULL, updated INTEGER NOT NULL
);
CREATE TABLE bodies(
  project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  chapter TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(project,chapter)
);
CREATE TABLE receipts(
  project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  request TEXT NOT NULL, revision INTEGER NOT NULL, digest BLOB NOT NULL, ack TEXT NOT NULL,
  PRIMARY KEY(project,request)
);
CREATE INDEX receipt_expiry ON receipts(project, revision);
CREATE TABLE events(
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  epoch INTEGER NOT NULL, revision INTEGER NOT NULL, session TEXT NOT NULL,
  request TEXT NOT NULL, ordinal INTEGER NOT NULL, saved INTEGER NOT NULL,
  kind TEXT NOT NULL, chapter TEXT, description TEXT NOT NULL, payload TEXT NOT NULL,
  UNIQUE(project,revision,ordinal)
);
CREATE INDEX timeline ON events(project,seq);
CREATE INDEX baselines ON events(project,kind,seq);
CREATE TABLE preferences(key TEXT PRIMARY KEY, value TEXT NOT NULL);
PRAGMA user_version=1;

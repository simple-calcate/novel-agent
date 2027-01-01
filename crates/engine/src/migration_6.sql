-- Public assistant exchanges have their own revision and lifetime. They
-- never become manuscript operations, training samples or portable exports.
CREATE TABLE IF NOT EXISTS topic_desks (
  project TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  generation INTEGER NOT NULL, client TEXT NOT NULL, lane TEXT NOT NULL,
  active TEXT, shared INTEGER NOT NULL, last_request BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS topic_heads (
  project TEXT NOT NULL REFERENCES topic_desks(project) ON DELETE CASCADE,
  id TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(project, id)
);
CREATE TABLE IF NOT EXISTS topic_turns (
  project TEXT NOT NULL, topic TEXT NOT NULL, ordinal INTEGER NOT NULL,
  id TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(project, topic, ordinal), UNIQUE(project, id),
  FOREIGN KEY(project, topic) REFERENCES topic_heads(project, id) ON DELETE CASCADE
);
PRAGMA user_version=6;

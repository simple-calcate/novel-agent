-- Only short author extracts are searchable. Cascades remove every
-- posting together with its exchange, even when an entire book is erased.
CREATE TABLE IF NOT EXISTS topic_facts (
  id INTEGER PRIMARY KEY,
  project TEXT NOT NULL, topic TEXT NOT NULL, ordinal INTEGER NOT NULL, data TEXT NOT NULL,
  FOREIGN KEY(project,topic,ordinal) REFERENCES topic_turns(project,topic,ordinal) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS topic_source ON topic_facts(project,topic,ordinal);
CREATE TABLE IF NOT EXISTS topic_words (
  project TEXT NOT NULL, word TEXT NOT NULL,
  fact INTEGER NOT NULL REFERENCES topic_facts(id) ON DELETE CASCADE,
  PRIMARY KEY(project, word, fact)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS postings_for_fact ON topic_words(fact);
PRAGMA user_version=7;

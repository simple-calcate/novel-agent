-- A chapter-local span ends at a precise, replayable event. No grouping is
-- performed across an intervening tool use, recording epoch or writing session.
CREATE TABLE activities (
  first INTEGER PRIMARY KEY REFERENCES events(seq) ON DELETE CASCADE,
  seq INTEGER NOT NULL REFERENCES events(seq) ON DELETE CASCADE,
  project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  epoch INTEGER NOT NULL, session TEXT NOT NULL, family TEXT NOT NULL,
  kind TEXT NOT NULL, chapter TEXT, description TEXT NOT NULL, detail TEXT NOT NULL
);
CREATE UNIQUE INDEX activities_latest ON activities(project,seq);
CREATE INDEX activities_filter ON activities(project,family,seq);
CREATE INDEX activities_cleanup ON activities(seq);
-- Counters have no excerpts, cursor positions or fine-grained timestamps.
CREATE TABLE daily_words(
  project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  day TEXT NOT NULL, words INTEGER NOT NULL, PRIMARY KEY(project,day)
);
CREATE INDEX daily_by_date ON daily_words(day);
PRAGMA user_version=3;

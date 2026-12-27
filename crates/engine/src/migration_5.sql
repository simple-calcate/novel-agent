-- Private writing commitments have their own revision. Updating a reminder
-- must never edit a chapter, move the active book or produce a training event.
CREATE TABLE IF NOT EXISTS followups (
  project TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  generation INTEGER NOT NULL,
  items TEXT NOT NULL
);
PRAGMA user_version=5;

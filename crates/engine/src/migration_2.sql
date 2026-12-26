-- Derived indexes only. They may be regenerated from a version 1 file without changing
-- its event stream. Deleting events cascades to all materialized copies of the text.
CREATE TABLE journal_sizes (
  project TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  total INTEGER NOT NULL, latest INTEGER NOT NULL
);
INSERT INTO journal_sizes SELECT project,COUNT(*),MAX(seq) FROM events GROUP BY project;
CREATE TRIGGER update_journal_size AFTER INSERT ON events BEGIN
  INSERT INTO journal_sizes(project,total,latest) VALUES (NEW.project,1,NEW.seq)
    ON CONFLICT(project) DO UPDATE SET total=total+1, latest=NEW.seq;
END;
CREATE TABLE replay_heads (
  seq INTEGER PRIMARY KEY REFERENCES events(seq) ON DELETE CASCADE,
  project TEXT NOT NULL, epoch INTEGER NOT NULL, doc TEXT NOT NULL
);
CREATE INDEX replay_lookup ON replay_heads(project,epoch,seq);
CREATE TABLE replay_bodies (
  seq INTEGER NOT NULL REFERENCES replay_heads(seq) ON DELETE CASCADE,
  project TEXT NOT NULL, epoch INTEGER NOT NULL, chapter TEXT NOT NULL, body TEXT NOT NULL,
  PRIMARY KEY(project,epoch,chapter,seq)
);
CREATE INDEX replay_cleanup ON replay_bodies(seq);
CREATE INDEX event_epoch ON events(project,epoch,seq);
PRAGMA user_version=2;

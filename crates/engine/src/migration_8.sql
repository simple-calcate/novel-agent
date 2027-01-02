-- Only source and test vectors persist. Executables, process handles and
-- publication tickets have no representation on disk.
CREATE TABLE IF NOT EXISTS assistant_plugins (
  project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  revision TEXT NOT NULL,
  client TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  pause INTEGER NOT NULL,
  spec TEXT NOT NULL,
  previous TEXT,
  PRIMARY KEY(project, name)
) WITHOUT ROWID;
-- A deletion invalidates uncommitted first installs from other windows,
-- including the absent → installed → removed case. Keep no deleted source.
CREATE TABLE IF NOT EXISTS assistant_plugin_epoch (
  project TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  revision TEXT NOT NULL
) WITHOUT ROWID;
PRAGMA user_version=8;

-- One author-confirmed delivery per chapter and destination. The proof
-- itself stays in memory. Removing a chapter also removes its receipts.
CREATE TABLE publications (
  project TEXT NOT NULL, chapter TEXT NOT NULL, destination TEXT NOT NULL,
  receipt TEXT NOT NULL,
  PRIMARY KEY (project, chapter, destination),
  FOREIGN KEY(project, chapter) REFERENCES bodies(project, chapter) ON DELETE CASCADE
);
PRAGMA user_version=4;

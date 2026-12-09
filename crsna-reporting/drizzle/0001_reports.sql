CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  node TEXT,
  category TEXT NOT NULL,
  location TEXT NOT NULL,
  description TEXT NOT NULL,
  photo TEXT,
  submitted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS report_workflow (
  report_id TEXT PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('New', 'In progress', 'Resolved', 'Closed')),
  owner TEXT,
  category TEXT,
  location TEXT,
  duplicate_of TEXT REFERENCES reports(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS report_activity (
  id INTEGER PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  actor TEXT NOT NULL,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS report_activity_report ON report_activity(report_id, id);

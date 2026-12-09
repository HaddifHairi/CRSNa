CREATE TABLE IF NOT EXISTS node_scans (
  node_id TEXT PRIMARY KEY,
  scan_count INTEGER NOT NULL DEFAULT 0 CHECK(scan_count >= 0)
);

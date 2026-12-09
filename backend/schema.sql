CREATE TABLE IF NOT EXISTS heartbeats (
  node_id TEXT PRIMARY KEY,
  received_at_ms INTEGER NOT NULL,
  payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS acoustic_events (
  node_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  received_at_ms INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (node_id, event_id)
);
CREATE INDEX IF NOT EXISTS acoustic_events_recent
  ON acoustic_events(node_id, received_at_ms DESC);
CREATE TABLE IF NOT EXISTS acoustic_clips (
  node_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  pcm BLOB NOT NULL,
  PRIMARY KEY (node_id, event_id),
  FOREIGN KEY (node_id, event_id) REFERENCES acoustic_events(node_id, event_id) ON DELETE CASCADE
);

-- ===== MACHINE STATE =====
CREATE TABLE IF NOT EXISTS instances (
  id              TEXT PRIMARY KEY,
  machine_type    TEXT NOT NULL,
  def_version     INTEGER NOT NULL,
  state           TEXT NOT NULL,
  cascade_id      TEXT NOT NULL,
  external        INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  version         INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_instances_cascade_type ON instances(cascade_id, machine_type);

CREATE TABLE IF NOT EXISTS instance_events (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  instance_id     TEXT NOT NULL REFERENCES instances(id),
  seq             INTEGER NOT NULL,
  kind            TEXT NOT NULL,
  name            TEXT NOT NULL,
  payload_json    TEXT NOT NULL,
  from_state      TEXT,
  to_state        TEXT,
  created_at      INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_events_instance_seq ON instance_events(instance_id, seq);

-- ===== PLANE STATE =====
CREATE TABLE IF NOT EXISTS cascades (
  id              TEXT PRIMARY KEY,
  origin_type     TEXT NOT NULL,
  origin_instance TEXT NOT NULL REFERENCES instances(id),
  status          TEXT NOT NULL,
  step_count      INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS lineage (
  instance_id          TEXT PRIMARY KEY REFERENCES instances(id),
  triggering_event     INTEGER REFERENCES instance_events(id),
  triggering_instance  TEXT REFERENCES instances(id),
  wire_id              TEXT,
  created_at           INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lineage_trigger ON lineage(triggering_instance);

CREATE TABLE IF NOT EXISTS pending_deliveries (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  cascade_id      TEXT NOT NULL,
  source_event    INTEGER NOT NULL REFERENCES instance_events(id),
  source_instance TEXT NOT NULL REFERENCES instances(id),
  source_outcome  TEXT NOT NULL,
  outcome_payload TEXT NOT NULL,
  enqueued_at     INTEGER NOT NULL,
  delivered_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_pending_undelivered
  ON pending_deliveries(cascade_id, enqueued_at)
  WHERE delivered_at IS NULL;

CREATE TABLE IF NOT EXISTS deliveries (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  cascade_id      TEXT NOT NULL,
  source_event    INTEGER NOT NULL REFERENCES instance_events(id),
  source_instance TEXT NOT NULL REFERENCES instances(id),
  target_instance TEXT NOT NULL REFERENCES instances(id),
  target_action   TEXT NOT NULL,
  wire_id         TEXT NOT NULL,
  result_event    INTEGER REFERENCES instance_events(id),
  delivered_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_deliveries_target ON deliveries(target_instance);
CREATE INDEX IF NOT EXISTS idx_deliveries_source ON deliveries(source_instance);

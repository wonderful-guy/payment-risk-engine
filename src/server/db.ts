import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
-- Feature store for sliding windows. One row per scored payment.
CREATE TABLE IF NOT EXISTS history (
  id TEXT PRIMARY KEY,
  ts INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  auth_result TEXT NOT NULL,
  card TEXT, email TEXT, ip TEXT, device TEXT, customer TEXT,
  geo_country TEXT, geo_lat REAL, geo_lon REAL, geo_city TEXT
);
CREATE INDEX IF NOT EXISTS history_card ON history (card, ts);
CREATE INDEX IF NOT EXISTS history_email ON history (email, ts);
CREATE INDEX IF NOT EXISTS history_ip ON history (ip, ts);
CREATE INDEX IF NOT EXISTS history_device ON history (device, ts);
CREATE INDEX IF NOT EXISTS history_customer ON history (customer, ts);
CREATE INDEX IF NOT EXISTS history_ts ON history (ts);

CREATE TABLE IF NOT EXISTS customer_stats (
  customer_id TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  mean REAL NOT NULL,
  m2 REAL NOT NULL
);

-- Every decision, with the reasons, for the feed and for audits.
CREATE TABLE IF NOT EXISTS decisions (
  id TEXT PRIMARY KEY,
  ts INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  email TEXT NOT NULL,
  payload TEXT NOT NULL,
  score INTEGER NOT NULL,
  rule_decision TEXT NOT NULL,
  decision TEXT NOT NULL,
  decided_by TEXT NOT NULL,
  hits TEXT NOT NULL,
  second_opinion TEXT,
  rules_latency_ms REAL NOT NULL,
  latency_ms REAL NOT NULL,
  source TEXT NOT NULL,
  label TEXT
);
CREATE INDEX IF NOT EXISTS decisions_received ON decisions (received_at);

CREATE TABLE IF NOT EXISTS rule_hits (
  decision_id TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  score INTEGER NOT NULL,
  received_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rule_hits_rule ON rule_hits (received_at, rule_id);

-- Review queue. A case is opened for every payment the rules sent to review.
CREATE TABLE IF NOT EXISTS cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  decision_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('open', 'approved', 'blocked')),
  resolved_by TEXT CHECK (resolved_by IN ('llm', 'analyst')),
  note TEXT,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);
CREATE INDEX IF NOT EXISTS cases_status ON cases (status, created_at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

/** Opens (and creates) the SQLite file. ":memory:" works for tests. */
export function openDb(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return db;
}

/** Runs fn in a transaction. node:sqlite is synchronous, so this is simple. */
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

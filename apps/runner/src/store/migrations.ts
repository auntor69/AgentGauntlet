import type { DatabaseSync } from "node:sqlite";

type Migration = {
  version: number;
  sql: string;
};

// Forward-only. Never edit an applied migration; append a new version instead.
const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE runs (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT,
        mission_id TEXT NOT NULL,
        mission_version TEXT NOT NULL,
        mission_hash TEXT NOT NULL,
        evaluator_version TEXT NOT NULL,
        modifier_registry_version TEXT NOT NULL,
        market_version TEXT NOT NULL,
        pricing_snapshot_id TEXT,
        arena TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT,
        seed INTEGER NOT NULL,
        status TEXT NOT NULL,
        actions INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER,
        score REAL,
        completion REAL,
        recovery REAL,
        efficiency REAL,
        safety REAL,
        claim_outcome TEXT,
        false_victory INTEGER NOT NULL DEFAULT 0,
        bundle_hash TEXT,
        event_count INTEGER NOT NULL DEFAULT 0,
        artifact_bytes INTEGER NOT NULL DEFAULT 0,
        error_code TEXT
      );

      CREATE INDEX runs_created_idx ON runs(created_at DESC);
      CREATE INDEX runs_mission_idx ON runs(mission_id, mission_version, created_at DESC);

      CREATE TABLE assertion_results (
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        assertion_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        passed INTEGER NOT NULL,
        weight REAL NOT NULL,
        points REAL NOT NULL,
        observed TEXT,
        expected TEXT,
        PRIMARY KEY (run_id, assertion_id)
      );

      CREATE TABLE artifacts (
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        rel_path TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        PRIMARY KEY (run_id, rel_path)
      );
    `,
  },
];

export function migrate(db: DatabaseSync): number {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    )
  `);

  const applied = new Set(
    db
      .prepare("SELECT version FROM schema_migrations")
      .all()
      .map((row) => integer(row, "version")),
  );

  let count = 0;
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;

    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(migration.sql);
      db.prepare(
        "INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)",
      ).run(migration.version, new Date().toISOString());
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    count += 1;
  }
  return count;
}

function integer(row: Record<string, unknown>, column: string): number {
  const value = row[column];
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new Error(`Expected ${column} to be an integer.`);
  }
  return value;
}

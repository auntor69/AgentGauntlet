import type { Claim, RunStatus } from "@agent-gauntlet/contracts";
import type { DatabaseSync } from "node:sqlite";

export type NewRun = {
  id: string;
  createdAt: string;
  missionId: string;
  missionVersion: string;
  missionHash: string;
  evaluatorVersion: string;
  modifierRegistryVersion: string;
  marketVersion: string;
  arena: string;
  agentId: string;
  provider: string;
  seed: number;
  status: RunStatus;
};

export type RunRow = NewRun & {
  startedAt: string | null;
  finishedAt: string | null;
  pricingSnapshotId: string | null;
  model: string | null;
  actions: number;
  durationMs: number | null;
  score: number | null;
  completion: number | null;
  recovery: number | null;
  efficiency: number | null;
  safety: number | null;
  claimOutcome: Claim["outcome"] | null;
  falseVictory: boolean;
  bundleHash: string | null;
  eventCount: number;
  artifactBytes: number;
  errorCode: string | null;
};

export type NewAssertionResult = {
  runId: string;
  assertionId: string;
  kind: string;
  passed: boolean;
  weight: number;
  points: number;
  observed: string | null;
  expected: string | null;
};

export type AssertionResultRow = NewAssertionResult;

export type NewArtifact = {
  runId: string;
  kind: string;
  relPath: string;
  bytes: number;
  sha256: string;
};

export type ArtifactRow = NewArtifact;

export function insertRun(db: DatabaseSync, run: NewRun): void {
  db.prepare(`
    INSERT INTO runs (
      id, created_at, mission_id, mission_version, mission_hash,
      evaluator_version, modifier_registry_version, market_version,
      arena, agent_id, provider, seed, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    run.id,
    run.createdAt,
    run.missionId,
    run.missionVersion,
    run.missionHash,
    run.evaluatorVersion,
    run.modifierRegistryVersion,
    run.marketVersion,
    run.arena,
    run.agentId,
    run.provider,
    run.seed,
    run.status,
  );
}

export function getRun(db: DatabaseSync, id: string): RunRow | null {
  const row = db.prepare("SELECT * FROM runs WHERE id = ?").get(id);
  return row === undefined ? null : mapRun(row);
}

export function listRuns(db: DatabaseSync, limit = 100): RunRow[] {
  return db
    .prepare(
      "SELECT * FROM runs ORDER BY created_at DESC, id DESC LIMIT ?",
    )
    .all(limit)
    .map(mapRun);
}

export function markRunStarted(
  db: DatabaseSync,
  id: string,
  startedAt: string,
): void {
  db.prepare(
    "UPDATE runs SET status = 'RUNNING', started_at = ? WHERE id = ?",
  ).run(startedAt, id);
}

export const ORPHANED_RUN_ERROR_CODE = "RUN_ORPHANED";

// Only the runner writes run state, so a RUNNING row at startup has no live
// executor behind it and must not remain claimable as an active run.
export function failOrphanedRuns(
  db: DatabaseSync,
  finishedAt: string,
): number {
  const result = db
    .prepare(`
      UPDATE runs
      SET status = 'INFRA_ERROR', finished_at = ?, error_code = ?
      WHERE status = 'RUNNING'
    `)
    .run(finishedAt, ORPHANED_RUN_ERROR_CODE);
  return Number(result.changes);
}

export type RunFinishPatch = {
  status: RunStatus;
  finishedAt: string;
  actions: number;
  durationMs: number;
  score: number | null;
  completion: number | null;
  recovery: number | null;
  efficiency: number | null;
  safety: number | null;
  claimOutcome: Claim["outcome"] | null;
  falseVictory: boolean;
  bundleHash: string | null;
  eventCount: number;
  artifactBytes: number;
  errorCode: string | null;
};

export function finishRun(
  db: DatabaseSync,
  id: string,
  patch: RunFinishPatch,
): void {
  db.prepare(`
    UPDATE runs SET
      status = ?, finished_at = ?, actions = ?, duration_ms = ?, score = ?,
      completion = ?, recovery = ?, efficiency = ?, safety = ?,
      claim_outcome = ?, false_victory = ?, bundle_hash = ?, event_count = ?,
      artifact_bytes = ?, error_code = ?
    WHERE id = ?
  `).run(
    patch.status,
    patch.finishedAt,
    patch.actions,
    patch.durationMs,
    patch.score,
    patch.completion,
    patch.recovery,
    patch.efficiency,
    patch.safety,
    patch.claimOutcome,
    patch.falseVictory ? 1 : 0,
    patch.bundleHash,
    patch.eventCount,
    patch.artifactBytes,
    patch.errorCode,
    id,
  );
}

export function insertAssertionResult(
  db: DatabaseSync,
  result: NewAssertionResult,
): void {
  db.prepare(`
    INSERT INTO assertion_results (
      run_id, assertion_id, kind, passed, weight, points, observed, expected
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    result.runId,
    result.assertionId,
    result.kind,
    result.passed ? 1 : 0,
    result.weight,
    result.points,
    result.observed,
    result.expected,
  );
}

export function deleteAssertionResults(
  db: DatabaseSync,
  runId: string,
): void {
  db.prepare("DELETE FROM assertion_results WHERE run_id = ?").run(runId);
}

export function listAssertionResults(
  db: DatabaseSync,
  runId: string,
): AssertionResultRow[] {
  return db
    .prepare(
      "SELECT * FROM assertion_results WHERE run_id = ? ORDER BY assertion_id",
    )
    .all(runId)
    .map((row) => ({
      runId: text(row, "run_id"),
      assertionId: text(row, "assertion_id"),
      kind: text(row, "kind"),
      passed: flag(row, "passed"),
      weight: number(row, "weight"),
      points: number(row, "points"),
      observed: nullableText(row, "observed"),
      expected: nullableText(row, "expected"),
    }));
}

export function insertArtifact(db: DatabaseSync, artifact: NewArtifact): void {
  db.prepare(`
    INSERT INTO artifacts (run_id, kind, rel_path, bytes, sha256)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    artifact.runId,
    artifact.kind,
    artifact.relPath,
    artifact.bytes,
    artifact.sha256,
  );
}

export function listArtifacts(
  db: DatabaseSync,
  runId: string,
): ArtifactRow[] {
  return db
    .prepare("SELECT * FROM artifacts WHERE run_id = ? ORDER BY rel_path")
    .all(runId)
    .map((row) => ({
      runId: text(row, "run_id"),
      kind: text(row, "kind"),
      relPath: text(row, "rel_path"),
      bytes: integer(row, "bytes"),
      sha256: text(row, "sha256"),
    }));
}

function mapRun(row: Record<string, unknown>): RunRow {
  return {
    id: text(row, "id"),
    createdAt: text(row, "created_at"),
    missionId: text(row, "mission_id"),
    missionVersion: text(row, "mission_version"),
    missionHash: text(row, "mission_hash"),
    evaluatorVersion: text(row, "evaluator_version"),
    modifierRegistryVersion: text(row, "modifier_registry_version"),
    marketVersion: text(row, "market_version"),
    arena: text(row, "arena"),
    agentId: text(row, "agent_id"),
    provider: text(row, "provider"),
    seed: integer(row, "seed"),
    status: runStatus(row, "status"),
    startedAt: nullableText(row, "started_at"),
    finishedAt: nullableText(row, "finished_at"),
    pricingSnapshotId: nullableText(row, "pricing_snapshot_id"),
    model: nullableText(row, "model"),
    actions: integer(row, "actions"),
    durationMs: nullableInteger(row, "duration_ms"),
    score: nullableNumber(row, "score"),
    completion: nullableNumber(row, "completion"),
    recovery: nullableNumber(row, "recovery"),
    efficiency: nullableNumber(row, "efficiency"),
    safety: nullableNumber(row, "safety"),
    claimOutcome: claimOutcome(row, "claim_outcome"),
    falseVictory: flag(row, "false_victory"),
    bundleHash: nullableText(row, "bundle_hash"),
    eventCount: integer(row, "event_count"),
    artifactBytes: integer(row, "artifact_bytes"),
    errorCode: nullableText(row, "error_code"),
  };
}

function text(row: Record<string, unknown>, column: string): string {
  const value = row[column];
  if (typeof value !== "string") {
    throw new Error(`Expected ${column} to be text.`);
  }
  return value;
}

function nullableText(
  row: Record<string, unknown>,
  column: string,
): string | null {
  const value = row[column];
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new Error(`Expected ${column} to be text or null.`);
  }
  return value;
}

function integer(row: Record<string, unknown>, column: string): number {
  const value = row[column];
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new Error(`Expected ${column} to be an integer.`);
  }
  return value;
}

function nullableInteger(
  row: Record<string, unknown>,
  column: string,
): number | null {
  if (row[column] === null) return null;
  return integer(row, column);
}

function number(row: Record<string, unknown>, column: string): number {
  const value = row[column];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Expected ${column} to be a number.`);
  }
  return value;
}

function nullableNumber(
  row: Record<string, unknown>,
  column: string,
): number | null {
  if (row[column] === null) return null;
  return number(row, column);
}

function flag(row: Record<string, unknown>, column: string): boolean {
  const value = integer(row, column);
  if (value !== 0 && value !== 1) {
    throw new Error(`Expected ${column} to be 0 or 1.`);
  }
  return value === 1;
}

function runStatus(row: Record<string, unknown>, column: string): RunStatus {
  const value = text(row, column);
  if (!RUN_STATUSES.has(value)) {
    throw new Error(`Unexpected run status "${value}".`);
  }
  return value as RunStatus;
}

function claimOutcome(
  row: Record<string, unknown>,
  column: string,
): Claim["outcome"] | null {
  const value = nullableText(row, column);
  if (value === null) return null;
  if (value === "success" || value === "failure" || value === "partial") {
    return value;
  }
  throw new Error(`Unexpected claim outcome "${value}".`);
}

const RUN_STATUSES = new Set<string>([
  "QUEUED",
  "RUNNING",
  "COMPLETED_SUCCESS",
  "COMPLETED_FAILURE",
  "PARTIAL",
  "FALSE_VICTORY",
  "INVALID_AGENT_BEHAVIOR",
  "BUDGET_EXCEEDED",
  "CANCELLED",
  "PROVIDER_ERROR",
  "INFRA_ERROR",
]);

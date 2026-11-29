import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  openDatabase,
  openRunnerStore,
  migrate,
  type RunnerStore,
  ORPHANED_RUN_ERROR_CODE,
  failOrphanedRuns,
  finishRun,
  getRun,
  insertArtifact,
  insertAssertionResult,
  insertRun,
  listArtifacts,
  listAssertionResults,
  listRuns,
  markRunStarted,
  type NewRun,
} from "../src/store/index.ts";

const run: NewRun = {
  id: "run-1",
  createdAt: "2026-11-21T00:00:00.000Z",
  missionId: "market.shopper",
  missionVersion: "1.0.0",
  missionHash: "sha256:mission",
  evaluatorVersion: "eval.v1",
  modifierRegistryVersion: "modifiers.v1",
  marketVersion: "market.v1",
  arena: "market",
  agentId: "baseline-01",
  provider: "scripted",
  seed: 20260101,
  status: "QUEUED",
};

function withStore(runTest: (store: RunnerStore) => void): void {
  const dataDir = mkdtempSync(join(tmpdir(), "gauntlet-store-"));
  const store = openRunnerStore(dataDir);
  try {
    runTest(store);
  } finally {
    store.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

test("migrations apply once and record their version", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "gauntlet-store-"));
  const db = openDatabase(join(dataDir, "gauntlet.db"));
  try {
    assert.equal(migrate(db), 1);
    assert.equal(migrate(db), 0);

    const rows = db.prepare("SELECT version FROM schema_migrations").all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.version, 1);
  } finally {
    db.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("store uses WAL, enforces foreign keys and waits on locks", () => {
  withStore((store) => {
    assert.equal(
      store.db.prepare("PRAGMA journal_mode").get()?.journal_mode,
      "wal",
    );
    assert.equal(
      store.db.prepare("PRAGMA foreign_keys").get()?.foreign_keys,
      1,
    );
    assert.equal(store.db.prepare("PRAGMA busy_timeout").get()?.timeout, 5000);
  });
});

test("runs round-trip with documented defaults", () => {
  withStore((store) => {
    insertRun(store.db, run);

    assert.deepEqual(getRun(store.db, "run-1"), {
      ...run,
      startedAt: null,
      finishedAt: null,
      pricingSnapshotId: null,
      model: null,
      actions: 0,
      durationMs: null,
      score: null,
      completion: null,
      recovery: null,
      efficiency: null,
      safety: null,
      claimOutcome: null,
      falseVictory: false,
      bundleHash: null,
      eventCount: 0,
      artifactBytes: 0,
      errorCode: null,
    });
    assert.equal(getRun(store.db, "missing"), null);
    assert.throws(() => insertRun(store.db, run), /UNIQUE/);
  });
});

test("runs move from queued to running to a terminal summary", () => {
  withStore((store) => {
    insertRun(store.db, run);
    markRunStarted(store.db, run.id, "2026-11-21T00:00:01.000Z");

    const running = getRun(store.db, run.id);
    assert.equal(running?.status, "RUNNING");
    assert.equal(running?.startedAt, "2026-11-21T00:00:01.000Z");

    finishRun(store.db, run.id, {
      status: "COMPLETED_SUCCESS",
      finishedAt: "2026-11-21T00:00:02.000Z",
      actions: 5,
      durationMs: 1000,
      score: 100,
      completion: 60,
      recovery: 20,
      efficiency: 10,
      safety: 10,
      claimOutcome: "success",
      falseVictory: false,
      bundleHash: "sha256:bundle",
      eventCount: 12,
      artifactBytes: 2048,
      errorCode: null,
    });

    const finished = getRun(store.db, run.id);
    assert.equal(finished?.status, "COMPLETED_SUCCESS");
    assert.equal(finished?.finishedAt, "2026-11-21T00:00:02.000Z");
    assert.equal(finished?.actions, 5);
    assert.equal(finished?.score, 100);
    assert.equal(finished?.claimOutcome, "success");
    assert.equal(finished?.eventCount, 12);
    assert.equal(finished?.artifactBytes, 2048);
    assert.deepEqual(
      listRuns(store.db).map((entry) => entry.id),
      [run.id],
    );
  });
});

test("startup recovery fails only RUNNING rows", () => {
  withStore((store) => {
    insertRun(store.db, { ...run, id: "run-orphan" });
    markRunStarted(store.db, "run-orphan", "2026-11-21T00:00:01.000Z");
    insertRun(store.db, { ...run, id: "run-queued" });

    const orphaned = failOrphanedRuns(
      store.db,
      "2026-11-23T06:00:00.000Z",
    );
    assert.equal(orphaned, 1);

    const recovered = getRun(store.db, "run-orphan");
    assert.equal(recovered?.status, "INFRA_ERROR");
    assert.equal(recovered?.errorCode, ORPHANED_RUN_ERROR_CODE);
    assert.equal(recovered?.finishedAt, "2026-11-23T06:00:00.000Z");
    assert.equal(recovered?.startedAt, "2026-11-21T00:00:01.000Z");

    const queued = getRun(store.db, "run-queued");
    assert.equal(queued?.status, "QUEUED");
    assert.equal(queued?.finishedAt, null);
    assert.equal(queued?.errorCode, null);
  });
});

test("assertion results and artifacts insert, read and cascade", () => {
  withStore((store) => {
    insertRun(store.db, run);

    insertAssertionResult(store.db, {
      runId: run.id,
      assertionId: "order-placed",
      kind: "required",
      passed: true,
      weight: 2,
      points: 2,
      observed: "1 order",
      expected: "1 order",
    });
    insertAssertionResult(store.db, {
      runId: run.id,
      assertionId: "budget",
      kind: "constraint",
      passed: false,
      weight: 1,
      points: 0,
      observed: null,
      expected: null,
    });
    insertArtifact(store.db, {
      runId: run.id,
      kind: "events",
      relPath: "events.jsonl",
      bytes: 1234,
      sha256: "sha256:events",
    });

    assert.deepEqual(listAssertionResults(store.db, run.id), [
      {
        runId: run.id,
        assertionId: "budget",
        kind: "constraint",
        passed: false,
        weight: 1,
        points: 0,
        observed: null,
        expected: null,
      },
      {
        runId: run.id,
        assertionId: "order-placed",
        kind: "required",
        passed: true,
        weight: 2,
        points: 2,
        observed: "1 order",
        expected: "1 order",
      },
    ]);
    assert.deepEqual(listArtifacts(store.db, run.id), [
      {
        runId: run.id,
        kind: "events",
        relPath: "events.jsonl",
        bytes: 1234,
        sha256: "sha256:events",
      },
    ]);

    assert.throws(
      () =>
        insertAssertionResult(store.db, {
          runId: "missing-run",
          assertionId: "orphan",
          kind: "required",
          passed: true,
          weight: 1,
          points: 1,
          observed: null,
          expected: null,
        }),
      /FOREIGN KEY/,
    );

    store.db.prepare("DELETE FROM runs WHERE id = ?").run(run.id);
    assert.deepEqual(listAssertionResults(store.db, run.id), []);
    assert.deepEqual(listArtifacts(store.db, run.id), []);
  });
});

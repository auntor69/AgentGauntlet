import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import type { RunEvent } from "@agent-gauntlet/contracts";

import {
  canonicalJson,
  openRunRecorder,
  RecorderError,
  verifyEventChain,
  type RunRecorder,
} from "../src/recorder/index.ts";
import {
  insertRun,
  listArtifacts,
  openRunnerStore,
  type NewRun,
} from "../src/store/index.ts";

const queuedPayload = {
  missionId: "market.shopper",
  missionVersion: "1.0.0",
  seed: 20260101,
  agentId: "baseline-01",
};

const startedPayload = {
  runnerVersion: "0.0.0",
  nodeVersion: process.version,
  missionHash: "sha256:mission",
  evaluatorVersion: "eval.v1",
};

const runFixture: NewRun = {
  id: "run-1",
  createdAt: "2026-11-22T00:00:00.000Z",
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

type Harness = {
  dataDir: string;
  recorder: RunRecorder;
};

function fixedClock(): () => Date {
  let tick = 0;
  return () => new Date(Date.UTC(2026, 10, 22, 0, 0, tick++));
}

function withRecorder(runTest: (harness: Harness) => void): void {
  const dataDir = mkdtempSync(join(tmpdir(), "gauntlet-recorder-"));
  const recorder = openRunRecorder({
    dataDir,
    runId: "run-1",
    now: fixedClock(),
  });
  try {
    runTest({ dataDir, recorder });
  } finally {
    recorder.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

function isRecorderError(code: RecorderError["code"]) {
  return (error: unknown): boolean =>
    error instanceof RecorderError && error.code === code;
}

test("writes a verifiable JSONL chain and resumes it", () => {
  withRecorder(({ dataDir, recorder }) => {
    const first = recorder.append("run.queued", queuedPayload);
    const second = recorder.append("run.started", startedPayload);

    assert.equal(first.seq, 1);
    assert.equal(first.prev, null);
    assert.match(first.hash, /^sha256:[0-9a-f]{64}$/);
    assert.equal(second.seq, 2);
    assert.equal(second.prev, first.hash);

    const verification = recorder.verify();
    assert.equal(verification.eventCount, 2);
    assert.equal(verification.head, second.hash);
    assert.deepEqual(
      verification.events.map((event) => event.seq),
      [1, 2],
    );

    const lines = readFileSync(recorder.eventsPath, "utf8").split("\n");
    assert.equal(lines.at(-1), "");
    assert.equal(lines.length, 3);
    const fileEvent = JSON.parse(lines[0] ?? "") as RunEvent;
    assert.deepEqual(fileEvent, first);

    recorder.close();

    const reopened = openRunRecorder({
      dataDir,
      runId: "run-1",
      now: fixedClock(),
    });
    try {
      const third = reopened.append("arena.ready", {
        origin: "http://127.0.0.1:4320",
        startupMs: 12,
      });
      assert.equal(third.seq, 3);
      assert.equal(third.prev, second.hash);
      assert.equal(reopened.verify().eventCount, 3);
    } finally {
      reopened.close();
    }
  });
});

test("rejects unknown event types without changing the log", () => {
  withRecorder(({ recorder }) => {
    const accepted = recorder.append("run.queued", queuedPayload);

    assert.throws(
      () => recorder.append("run.exploded", { surprising: true }),
      isRecorderError("INVALID_EVENT"),
    );
    assert.equal(recorder.eventCount, 1);
    assert.equal(recorder.chainHead, accepted.hash);

    const lines = readFileSync(recorder.eventsPath, "utf8")
      .trimEnd()
      .split("\n");
    assert.equal(lines.length, 1);

    assert.throws(
      () => verifyEventChain([{ ...accepted, type: "run.exploded" }]),
      isRecorderError("INVALID_CHAIN"),
    );
  });
});

test("detects tampered event payloads and repeated sequence numbers", () => {
  withRecorder(({ recorder }) => {
    const first = recorder.append("run.queued", queuedPayload);
    recorder.append("run.started", startedPayload);

    const lines = readFileSync(recorder.eventsPath, "utf8")
      .trimEnd()
      .split("\n");
    const firstLine = lines[0];
    assert.ok(firstLine !== undefined);

    const tampered = JSON.parse(firstLine) as {
      payload: Record<string, unknown>;
    };
    tampered.payload.missionId = "market.tampered";
    writeFileSync(
      recorder.eventsPath,
      `${JSON.stringify(tampered)}\n${lines.slice(1).join("\n")}\n`,
    );

    assert.throws(
      () => recorder.verify(),
      (error: unknown) =>
        error instanceof RecorderError &&
        error.code === "INVALID_CHAIN" &&
        /hash/.test(error.message),
    );

    assert.throws(
      () => verifyEventChain([first, first]),
      isRecorderError("INVALID_CHAIN"),
    );
  });
});

test("writes artifacts and frames atomically and records them", () => {
  withRecorder(({ recorder }) => {
    const manifestText = JSON.stringify({ mission: "market.shopper" });
    const manifest = recorder.writeArtifact(
      "manifest",
      "manifest.json",
      manifestText,
    );

    assert.equal(manifest.relPath, "manifest.json");
    assert.equal(manifest.bytes, Buffer.byteLength(manifestText));
    assert.match(manifest.sha256, /^sha256:[0-9a-f]{64}$/);
    assert.equal(
      readFileSync(join(recorder.runDir, "manifest.json"), "utf8"),
      manifestText,
    );
    assert.deepEqual(recorder.artifacts, [manifest]);

    const artifactEvent = recorder.events[0];
    assert.equal(artifactEvent?.type, "artifact.written");
    if (artifactEvent?.type !== "artifact.written") {
      assert.fail("Expected an artifact.written event.");
    }
    assert.equal(artifactEvent.payload.relPath, "manifest.json");
    assert.equal(artifactEvent.payload.sha256, manifest.sha256);

    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
    const frame = recorder.writeFrame(1, jpeg);
    assert.equal(frame.relPath, "frames/0001.jpg");
    assert.deepEqual(recorder.artifacts, [frame, manifest]);
    assert.equal(
      readFileSync(join(recorder.runDir, frame.relPath)).toString("hex"),
      "ffd8ffd9",
    );
    assert.deepEqual(readdirSync(join(recorder.runDir, "frames")), [
      "0001.jpg",
    ]);

    assert.throws(
      () => recorder.writeArtifact("manifest", "manifest.json", "again"),
      isRecorderError("ARTIFACT_CONFLICT"),
    );
    assert.throws(
      () => recorder.writeFrame(0, jpeg),
      isRecorderError("INVALID_FRAME"),
    );
    assert.equal(recorder.verify().eventCount, 2);
  });
});

test("rejects traversal paths, absolute paths and symlinks", (t) => {
  withRecorder(({ dataDir, recorder }) => {
    for (const relPath of [
      "../outside.json",
      "/etc/passwd",
      "frames/../outside.json",
      "a//b.json",
      "./claim.json",
    ]) {
      assert.throws(
        () => recorder.writeArtifact("claim", relPath, "{}"),
        isRecorderError("UNSAFE_PATH"),
        `Expected "${relPath}" to be rejected.`,
      );
    }

    if (!canCreateSymlinks(dataDir, t)) {
      return;
    }

    const outsideFile = join(dataDir, "outside.txt");
    writeFileSync(outsideFile, "outside");
    symlinkSync(outsideFile, join(recorder.runDir, "claim.json"));
    assert.throws(
      () => recorder.writeArtifact("claim", "claim.json", "{}"),
      isRecorderError("UNSAFE_PATH"),
    );

    const outsideDir = join(dataDir, "outside");
    mkdirSync(outsideDir);
    symlinkSync(outsideDir, join(recorder.runDir, "linked"));
    assert.throws(
      () => recorder.writeArtifact("claim", "linked/claim.json", "{}"),
      isRecorderError("UNSAFE_PATH"),
    );
  });
});

// Creating symlinks on Windows needs Developer Mode or elevation.
function canCreateSymlinks(dataDir: string, t: TestContext): boolean {
  const probe = join(dataDir, "symlink-probe");
  try {
    symlinkSync(dataDir, probe);
    rmSync(probe, { force: true });
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EPERM" || code === "EACCES" || code === "ENOTSUP") {
      t.diagnostic(`skipping symlink assertions: symlinks unavailable (${code})`);
      return false;
    }
    throw error;
  }
}

test("registers artifacts in SQLite and reloads the registry", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "gauntlet-recorder-"));
  const store = openRunnerStore(dataDir);
  insertRun(store.db, runFixture);

  const recorder = openRunRecorder({
    dataDir,
    runId: "run-1",
    db: store.db,
    now: fixedClock(),
  });
  try {
    const manifest = recorder.writeArtifact(
      "manifest",
      "manifest.json",
      "{}",
    );
    const frame = recorder.writeFrame(
      1,
      Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]),
    );

    assert.deepEqual(
      listArtifacts(store.db, "run-1").map((artifact) => ({
        kind: artifact.kind,
        relPath: artifact.relPath,
        bytes: artifact.bytes,
        sha256: artifact.sha256,
      })),
      [frame, manifest],
    );

    recorder.close();
    const reopened = openRunRecorder({
      dataDir,
      runId: "run-1",
      db: store.db,
      now: fixedClock(),
    });
    try {
      assert.deepEqual(reopened.artifacts, [frame, manifest]);
      assert.equal(reopened.verify().eventCount, 2);
    } finally {
      reopened.close();
    }
  } finally {
    if (recorder.eventCount >= 0) recorder.close();
    store.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("canonical JSON sorts object keys recursively", () => {
  assert.equal(
    canonicalJson({ b: 1, a: { d: 2, c: 3 } }),
    '{"a":{"c":3,"d":2},"b":1}',
  );
});

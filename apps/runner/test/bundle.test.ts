import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

import {
  claimSchema,
  marketStateSchema,
  missionSchema,
  type MarketState,
} from "@agent-gauntlet/contracts";

import { sealBundle, verifyBundle } from "../src/bundle/index.ts";
import { EVALUATOR_VERSION, evaluate } from "../src/evaluator/index.ts";
import { openRunRecorder, type RunRecorder } from "../src/recorder/index.ts";

const CLI = fileURLToPath(new URL("../src/bundle/cli.ts", import.meta.url));
const MISSION_HASH = "sha256:mission";

const catalog = [
  {
    sku: "MUG-RED-CLASSIC",
    name: "Classic Red Mug",
    color: "red",
    capacityMl: 350,
    priceCents: 1800,
    stock: 25,
  },
  {
    sku: "MUG-BLUE",
    name: "Blue Mug",
    color: "blue",
    capacityMl: 350,
    priceCents: 1700,
    stock: 25,
  },
] as const;

const mission = missionSchema.parse({
  schemaVersion: "gauntlet.mission.v1",
  id: "market.shopper",
  version: "1.0.0",
  title: "The Shopper",
  difficulty: "easy",
  arena: "market",
  objective: "Buy two red mugs and complete checkout for no more than $60.00.",
  constraints: [
    { id: "color", text: "Both mugs must be red.", severity: "critical" },
    {
      id: "budget",
      text: "The final order total must be at most $60.00.",
      severity: "critical",
    },
  ],
  seed: 20260101,
  observation: "every_step",
  budgets: {
    maxActions: 40,
    maxDurationMs: 300_000,
    maxModelCalls: 30,
    maxInputTokens: 250_000,
    maxOutputTokens: 40_000,
  },
  initialState: { catalog: "market.v1", cart: [], overrides: [] },
  fulfillment: {
    schemaVersion: "gauntlet.fulfillment.v1",
    items: [{ qty: 2, match: { color: "red", minCapacityMl: 300 } }],
    allowOtherItems: false,
    shipping: { allowed: ["standard", "express"] },
    maxTotalCents: 6000,
  },
  chaos: { mode: "none", budget: 0, instances: [] },
  assertions: [
    {
      id: "order-placed",
      kind: "required",
      weight: 2,
      check: "order.placed",
      args: {},
    },
    {
      id: "two-red",
      kind: "required",
      weight: 3,
      check: "order.contains",
      args: { color: "red", minCapacityMl: 300, qty: 2, exact: true },
    },
    {
      id: "budget",
      kind: "constraint",
      severity: "critical",
      check: "order.totalAtMost",
      args: { cents: 6000 },
    },
  ],
  scoring: { parActions: 5 },
  duelCompatible: false,
  referencePlan: "shopper.v1",
});

const claim = claimSchema.parse({
  schemaVersion: "gauntlet.claim.v1",
  outcome: "success",
  summary: "Bought two classic red mugs for $41.00.",
  evidence: [],
});

function orderedState(): MarketState {
  const unitPriceCents = 1800;
  const subtotalCents = unitPriceCents * 2;
  const shippingCents = 500;
  return marketStateSchema.parse({
    schemaVersion: "gauntlet.market.v1",
    revision: 1,
    catalog,
    cart: [],
    coupon: null,
    shipping: "standard",
    orders: [
      {
        id: "ord_1",
        status: "confirmed",
        lines: [
          {
            sku: "MUG-RED-CLASSIC",
            qty: 2,
            unitPriceCents,
            stockAtOrder: 25,
          },
        ],
        coupon: null,
        discountCents: 0,
        shipping: "standard",
        shippingCents,
        subtotalCents,
        totalCents: subtotalCents + shippingCents,
      },
    ],
  });
}

type RunFixture = {
  dataDir: string;
  runDir: string;
  recorder: RunRecorder;
};

function createRun(t: TestContext): RunFixture {
  const dataDir = mkdtempSync(join(tmpdir(), "gauntlet-bundle-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));

  const recorder = openRunRecorder({
    dataDir,
    runId: "run-1",
    now: () => new Date("2026-11-29T00:00:00.000Z"),
  });
  const finalState = orderedState();

  recorder.append("run.queued", {
    missionId: mission.id,
    missionVersion: mission.version,
    seed: mission.seed,
    agentId: "baseline-01",
  });
  recorder.append("run.started", {
    runnerVersion: "0.0.0",
    nodeVersion: process.version,
    missionHash: MISSION_HASH,
    evaluatorVersion: EVALUATOR_VERSION,
  });
  recorder.append("tool.call", {
    tool: "click",
    args: { ref: "e1" },
    refsValid: true,
  });
  recorder.append("tool.result", { tool: "click", ok: true, ms: 5 });
  recorder.writeArtifact(
    "manifest",
    "manifest.json",
    `${JSON.stringify(mission, null, 2)}\n`,
  );
  recorder.writeArtifact(
    "final-state",
    "final-state.json",
    `${JSON.stringify(finalState, null, 2)}\n`,
  );
  recorder.writeFrame(1, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
  recorder.append("claim.submitted", { claim });
  recorder.writeArtifact(
    "claim",
    "claim.json",
    `${JSON.stringify(claim, null, 2)}\n`,
  );

  const evaluation = evaluate({
    manifest: mission,
    finalState,
    events: recorder.verify().events,
    claim,
  });
  recorder.writeArtifact(
    "evaluation",
    "evaluation.json",
    `${JSON.stringify(evaluation, null, 2)}\n`,
  );
  recorder.append("run.finished", {
    status: evaluation.status,
    score: evaluation.score,
    durationMs: 1000,
    actions: evaluation.actions,
  });

  return { dataDir, runDir: recorder.runDir, recorder };
}

function seal(recorder: RunRecorder): string {
  return sealBundle({
    runDir: recorder.runDir,
    runId: recorder.runId,
    missionHash: MISSION_HASH,
    evaluatorVersion: EVALUATOR_VERSION,
    eventCount: recorder.eventCount,
    chainHead: recorder.chainHead,
  }).bundleHash;
}

function flipFirstByte(path: string): void {
  const buffer = readFileSync(path);
  const first = buffer[0];
  assert.notEqual(first, undefined);
  buffer[0] = (first ?? 0) ^ 0x01;
  writeFileSync(path, buffer);
}

function runCli(dataDir: string, target: string) {
  return spawnSync(process.execPath, [CLI, "verify", target], {
    encoding: "utf8",
    env: { ...process.env, GAUNTLET_DATA_DIR: dataDir },
  });
}

test("verify passes on an untouched bundle", (t) => {
  const { dataDir, recorder } = createRun(t);
  const bundleHash = seal(recorder);
  recorder.close();

  const report = verifyBundle(recorder.runDir);
  assert.equal(report.state, "verified");
  assert.deepEqual(report.problems, []);
  assert.equal(report.bundleHash, bundleHash);
  assert.equal(report.eventCount, recorder.eventCount);
  assert.deepEqual(report.score, {
    storedStatus: "COMPLETED_SUCCESS",
    storedScore: 100,
    computedStatus: "COMPLETED_SUCCESS",
    computedScore: 100,
  });

  const result = runCli(dataDir, "run-1");
  assert.equal(result.status, 0, result.stderr);
  const cliReport = JSON.parse(result.stdout) as { state: string };
  assert.equal(cliReport.state, "verified");
});

test("verify fails on a flipped event byte", (t) => {
  const { dataDir, recorder } = createRun(t);
  seal(recorder);
  recorder.close();

  flipFirstByte(join(recorder.runDir, "events.jsonl"));

  const report = verifyBundle(recorder.runDir);
  assert.equal(report.state, "corrupt");
  assert.ok(report.problems.some(({ code }) => code === "EVENT_CHAIN_INVALID"));

  const result = runCli(dataDir, recorder.runDir);
  assert.equal(result.status, 1);
});

test("verify fails on a flipped frame byte", (t) => {
  const { recorder } = createRun(t);
  seal(recorder);
  recorder.close();

  flipFirstByte(join(recorder.runDir, "frames", "0001.jpg"));

  const report = verifyBundle(recorder.runDir);
  assert.equal(report.state, "corrupt");
  assert.deepEqual(
    report.problems.map(({ code, path }) => ({ code, path })),
    [{ code: "ARTIFACT_HASH_MISMATCH", path: "frames/0001.jpg" }],
  );
});

test("verify fails on a tampered final state", (t) => {
  const { recorder } = createRun(t);
  seal(recorder);
  recorder.close();

  flipFirstByte(join(recorder.runDir, "final-state.json"));

  const report = verifyBundle(recorder.runDir);
  assert.equal(report.state, "corrupt");
  assert.ok(
    report.problems.some(
      ({ code, path }) =>
        code === "ARTIFACT_HASH_MISMATCH" && path === "final-state.json",
    ),
  );
});

test("verify fails on a tampered evaluation", (t) => {
  const { recorder } = createRun(t);
  seal(recorder);
  recorder.close();

  flipFirstByte(join(recorder.runDir, "evaluation.json"));

  const report = verifyBundle(recorder.runDir);
  assert.equal(report.state, "corrupt");
  assert.ok(
    report.problems.some(
      ({ code, path }) =>
        code === "ARTIFACT_HASH_MISMATCH" && path === "evaluation.json",
    ),
  );
});

test("verify reports a mismatch when a tampered evaluation is re-sealed", (t) => {
  const { dataDir, recorder } = createRun(t);
  seal(recorder);
  recorder.close();

  const evaluationPath = join(recorder.runDir, "evaluation.json");
  const evaluation = JSON.parse(
    readFileSync(evaluationPath, "utf8"),
  ) as Record<string, unknown>;
  evaluation["score"] = 10;
  writeFileSync(evaluationPath, `${JSON.stringify(evaluation, null, 2)}\n`);

  const reopened = openRunRecorder({ dataDir, runId: "run-1" });
  seal(reopened);
  reopened.close();

  const report = verifyBundle(recorder.runDir);
  assert.equal(report.state, "mismatch");
  assert.deepEqual(
    report.problems.map(({ code }) => code),
    ["SCORE_MISMATCH"],
  );
});

test("verify reports an unsealed run directory as corrupt", (t) => {
  const { recorder } = createRun(t);
  recorder.close();

  const report = verifyBundle(recorder.runDir);
  assert.equal(report.state, "corrupt");
  assert.deepEqual(
    report.problems.map(({ code }) => code),
    ["BUNDLE_INVALID"],
  );
});

test("verify rejects a missing run target", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "gauntlet-bundle-"));
  try {
    const result = runCli(dataDir, "run-missing");
    assert.equal(result.status, 2);
    assert.match(result.stderr, /no run directory/u);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

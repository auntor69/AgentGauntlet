import assert from "node:assert/strict";
import test from "node:test";

import {
  createRunRequestSchema,
  missionSummarySchema,
  runEventPageSchema,
  runSummarySchema,
} from "../src/index.ts";

test("run creation requests pin a mission and a known agent", () => {
  const parsed = createRunRequestSchema.safeParse({
    schemaVersion: "gauntlet.run-request.v1",
    missionId: "market.shopper",
    agentId: "baseline",
    seed: 42,
  });
  assert.equal(parsed.success, true);

  assert.equal(
    createRunRequestSchema.safeParse({
      schemaVersion: "gauntlet.run-request.v1",
      missionId: "market.shopper",
      agentId: "baseline",
    }).success,
    true,
  );

  assert.equal(
    createRunRequestSchema.safeParse({
      schemaVersion: "gauntlet.run-request.v1",
      missionId: "market.shopper",
      agentId: "deepseek",
    }).success,
    true,
  );

  for (const value of [
    {
      schemaVersion: "gauntlet.run-request.v1",
      agentId: "baseline",
    },
    {
      schemaVersion: "gauntlet.run-request.v1",
      missionId: "market.shopper",
      agentId: "unknown",
    },
    {
      schemaVersion: "gauntlet.run-request.v1",
      missionId: "market.shopper",
      agentId: "baseline",
      seed: -1,
    },
    {
      schemaVersion: "gauntlet.run-request.v1",
      missionId: "market.shopper",
      agentId: "baseline",
      extra: true,
    },
  ]) {
    assert.equal(createRunRequestSchema.safeParse(value).success, false);
  }
});

test("mission summaries carry plan metadata but no hidden configuration", () => {
  const summary = {
    schemaVersion: "gauntlet.mission-summary.v1",
    id: "market.shopper",
    version: "1.0.0",
    title: "The Shopper",
    difficulty: "easy",
    arena: "market",
    objective: "Buy two red mugs.",
    constraints: [
      { id: "color", text: "Both mugs must be red.", severity: "critical" },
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
    parActions: 5,
    referencePlan: "shopper.v1",
    duelCompatible: false,
    chaosMode: "none",
  };

  assert.equal(missionSummarySchema.safeParse(summary).success, true);
  assert.equal(
    missionSummarySchema.safeParse({ ...summary, assertions: [] }).success,
    false,
  );
});

test("run summaries enforce statuses and score ranges", () => {
  const summary = {
    schemaVersion: "gauntlet.run.v1",
    id: "run-1",
    missionId: "market.shopper",
    missionVersion: "1.0.0",
    missionHash: "sha256:mission",
    evaluatorVersion: "1.0.0",
    modifierRegistryVersion: "gauntlet.modifier.v1",
    marketVersion: "market.v1",
    arena: "market",
    agentId: "baseline",
    provider: "scripted",
    model: null,
    seed: 20260101,
    status: "QUEUED",
    createdAt: "2026-11-23T00:00:00.000Z",
    startedAt: null,
    finishedAt: null,
    actions: 0,
    durationMs: null,
    score: null,
    completion: null,
    recovery: null,
    efficiency: null,
    safety: null,
    claimOutcome: null,
    falseVictory: false,
    eventCount: 1,
    artifactBytes: 0,
    bundleHash: null,
    errorCode: null,
  };

  assert.equal(runSummarySchema.safeParse(summary).success, true);
  assert.equal(
    runSummarySchema.safeParse({ ...summary, status: "DONE" }).success,
    false,
  );
  assert.equal(
    runSummarySchema.safeParse({ ...summary, score: 101 }).success,
    false,
  );
});

test("event pages keep their run id and monotonic cursor", () => {
  const page = {
    schemaVersion: "gauntlet.event-page.v1",
    runId: "run-1",
    events: [],
    nextAfter: 0,
  };
  assert.equal(runEventPageSchema.safeParse(page).success, true);
  assert.equal(
    runEventPageSchema.safeParse({ ...page, nextAfter: -1 }).success,
    false,
  );
});

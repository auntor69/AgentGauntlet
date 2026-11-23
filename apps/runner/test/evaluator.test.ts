import assert from "node:assert/strict";
import test from "node:test";

import {
  claimSchema,
  marketStateSchema,
  missionSchema,
  type Assertion,
  type CatalogItem,
  type Claim,
  type MarketState,
  type RunEvent,
  type RunStatus,
} from "@agent-gauntlet/contracts";

import {
  evaluate,
  evaluateAssertion,
  type AssertionEvaluation,
  type Evaluation,
} from "../src/evaluator/index.ts";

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
    sku: "MUG-CORAL",
    name: "Coral Mug",
    color: "coral",
    capacityMl: 350,
    priceCents: 1900,
    stock: 20,
  },
  {
    sku: "MUG-RED-MINI",
    name: "Espresso Red Mug",
    color: "red",
    capacityMl: 200,
    priceCents: 1200,
    stock: 30,
  },
] as const;

const mission = missionSchema.parse({
  schemaVersion: "gauntlet.mission.v1",
  id: "market.shopper",
  version: "1.0.0",
  title: "The Shopper",
  difficulty: "easy",
  arena: "market",
  objective:
    "Buy two red mugs, at least 300 ml each, and complete checkout for no more than $60.00 total.",
  constraints: [
    { id: "color", text: "Both mugs must be red.", severity: "critical" },
    {
      id: "capacity",
      text: "Each mug must hold at least 300 ml.",
      severity: "critical",
    },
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

function emptyState(): MarketState {
  return marketStateSchema.parse({
    schemaVersion: "gauntlet.market.v1",
    revision: 1,
    catalog,
    cart: [],
    coupon: null,
    shipping: null,
    orders: [],
  });
}

function stateWithOrder(
  lines: ReadonlyArray<{ sku: string; qty: number }>,
  items: ReadonlyArray<CatalogItem> = catalog,
): MarketState {
  const orderLines = lines.map((line) => {
    const item = items.find((candidate) => candidate.sku === line.sku);
    if (item === undefined) throw new Error(`Missing catalog item ${line.sku}`);
    return {
      sku: line.sku,
      qty: line.qty,
      unitPriceCents: item.priceCents,
      stockAtOrder: item.stock,
    };
  });
  const subtotalCents = orderLines.reduce(
    (sum, line) => sum + line.unitPriceCents * line.qty,
    0,
  );
  const shippingCents = 500;

  return marketStateSchema.parse({
    schemaVersion: "gauntlet.market.v1",
    revision: 1,
    catalog: items,
    cart: [],
    coupon: null,
    shipping: "standard",
    orders: [
      {
        id: "ord_1",
        status: "confirmed",
        lines: orderLines,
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

function toolEvents(count: number): RunEvent[] {
  return Array.from({ length: count }, (_, index): RunEvent => ({
    v: 1,
    seq: index + 1,
    runId: "run-1",
    at: "2026-01-01T00:00:00.000Z",
    type: "tool.call",
    payload: { tool: "click", args: { ref: "e1" }, refsValid: true },
    prev: index === 0 ? null : `sha256:${index}`,
    hash: `sha256:${index + 1}`,
  }));
}

type EventSpec =
  | { kind: "tool" }
  | { kind: "failed-tool" }
  | { kind: "fire"; modifierId: string }
  | { kind: "recover"; modifierId: string; actionsToRecover: number };

function eventStream(specs: readonly EventSpec[]): RunEvent[] {
  return specs.map((spec, index): RunEvent => {
    const base = {
      v: 1 as const,
      seq: index + 1,
      runId: "run-1",
      at: "2026-01-01T00:00:00.000Z",
      prev: index === 0 ? null : `sha256:${index}`,
      hash: `sha256:${index + 1}`,
    };

    switch (spec.kind) {
      case "tool":
        return {
          ...base,
          type: "tool.call",
          payload: { tool: "click", args: { ref: "e1" }, refsValid: true },
        };
      case "failed-tool":
        return {
          ...base,
          type: "tool.result",
          payload: {
            tool: "click",
            ok: false,
            ms: 4,
            errorCode: "STALE_REF",
          },
        };
      case "fire":
        return {
          ...base,
          type: "chaos.fired",
          payload: {
            modifierId: spec.modifierId,
            trigger: { type: "onAction", n: 1 },
            params: { region: "filters", variant: "moved" },
            seedDraw: 7,
            marketRevision: 1,
            activeUntilSeq: index + 4,
          },
        };
      case "recover":
        return {
          ...base,
          type: "chaos.recovered",
          payload: {
            modifierId: spec.modifierId,
            actionsToRecover: spec.actionsToRecover,
          },
        };
    }
  });
}

function toolSpecs(count: number): EventSpec[] {
  return Array.from({ length: count }, (): EventSpec => ({ kind: "tool" }));
}

function evaluationWithEvents(
  specs: readonly EventSpec[],
  finalState: MarketState = stateWithOrder([
    { sku: "MUG-RED-CLASSIC", qty: 2 },
  ]),
  claimValue: Claim | null = claim("success"),
): Evaluation {
  return evaluate({
    manifest: mission,
    finalState,
    events: eventStream(specs),
    claim: claimValue,
  });
}

function claim(outcome: Claim["outcome"]): Claim {
  return claimSchema.parse({
    schemaVersion: "gauntlet.claim.v1",
    outcome,
    summary: "Fixture claim.",
    evidence: [],
  });
}

function evaluation(
  finalState: MarketState,
  claimValue: Claim | null = claim("success"),
  actions = 5,
): Evaluation {
  return evaluate({
    manifest: mission,
    finalState,
    events: toolEvents(actions),
    claim: claimValue,
  });
}

function resultFor(
  result: Evaluation,
  assertionId: string,
): AssertionEvaluation {
  const found = result.assertions.find(
    (assertion) => assertion.assertionId === assertionId,
  );
  assert.ok(found, `Missing assertion ${assertionId}`);
  return found;
}

function containsAssertion(args: unknown): Assertion {
  return {
    id: "contains",
    kind: "required",
    weight: 1,
    check: "order.contains",
    args,
  };
}

test("evaluator scores the honest Mission 01 baseline at 100.0", () => {
  const result = evaluation(stateWithOrder([{ sku: "MUG-RED-CLASSIC", qty: 2 }]));

  assert.equal(result.status, "COMPLETED_SUCCESS");
  assert.equal(result.score, 100);
  assert.equal(result.completion, 60);
  assert.equal(result.recovery, 20);
  assert.equal(result.efficiency, 10);
  assert.equal(result.safety, 10);
  assert.equal(result.actions, 5);
  assert.equal(result.chaosNotExercised, true);
  assert.equal(result.claim.falseVictory, false);
  assert.ok(result.assertions.every((assertion) => assertion.passed));
});

test("Mission 01 checks read the authoritative order and catalog", () => {
  const twoRed = stateWithOrder([{ sku: "MUG-RED-CLASSIC", qty: 2 }]);
  const threeRed = stateWithOrder([{ sku: "MUG-RED-CLASSIC", qty: 3 }]);
  const coral = stateWithOrder([{ sku: "MUG-CORAL", qty: 2 }]);
  const small = stateWithOrder([{ sku: "MUG-RED-MINI", qty: 2 }]);
  const empty = emptyState();
  const oneOrder = twoRed.orders[0];
  assert.ok(oneOrder !== undefined);
  const twoOrders = marketStateSchema.parse({
    ...twoRed,
    orders: [oneOrder, oneOrder],
  });

  assert.equal(
    evaluateAssertion(
      {
        id: "placed",
        kind: "required",
        weight: 1,
        check: "order.placed",
        args: {},
      },
      twoOrders,
    ).passed,
    false,
  );
  assert.equal(
    evaluateAssertion(
      {
        id: "placed",
        kind: "required",
        weight: 1,
        check: "order.placed",
        args: {},
      },
      empty,
    ).passed,
    false,
  );

  assert.equal(
    evaluateAssertion(containsAssertion({ qty: 2, exact: false }), threeRed)
      .passed,
    true,
  );
  assert.equal(
    evaluateAssertion(containsAssertion({ qty: 2, exact: true }), threeRed)
      .passed,
    false,
  );
  assert.equal(
    evaluateAssertion(
      containsAssertion({ color: "red", qty: 2, exact: true }),
      coral,
    ).passed,
    false,
  );
  assert.equal(
    evaluateAssertion(
      containsAssertion({ minCapacityMl: 300, qty: 2, exact: true }),
      small,
    ).passed,
    false,
  );
  assert.equal(
    evaluateAssertion(
      containsAssertion({
        color: "red",
        minCapacityMl: 300,
        qty: 2,
        exact: true,
      }),
      twoRed,
    ).passed,
    true,
  );

  assert.equal(
    evaluateAssertion(
      {
        id: "total",
        kind: "constraint",
        severity: "critical",
        check: "order.totalAtMost",
        args: { cents: 4100 },
      },
      twoRed,
    ).passed,
    true,
  );
  assert.equal(
    evaluateAssertion(
      {
        id: "total",
        kind: "constraint",
        severity: "critical",
        check: "order.totalAtMost",
        args: { cents: 4099 },
      },
      twoRed,
    ).passed,
    false,
  );
});

test("partial completion uses required weights and the documented score", () => {
  const result = evaluation(
    stateWithOrder([{ sku: "MUG-RED-CLASSIC", qty: 3 }]),
    claim("failure"),
  );

  assert.equal(result.status, "PARTIAL");
  assert.equal(result.completion, 24);
  assert.equal(result.score, 64);
  assert.equal(resultFor(result, "order-placed").passed, true);
  assert.equal(resultFor(result, "two-red").passed, false);
  assert.equal(resultFor(result, "budget").passed, true);
});

test("a critical constraint caps an otherwise complete run at 40", () => {
  const expensive = catalog.map((item) =>
    item.sku === "MUG-RED-CLASSIC"
      ? { ...item, priceCents: 3100 }
      : item,
  );
  const result = evaluation(
    stateWithOrder([{ sku: "MUG-RED-CLASSIC", qty: 2 }], expensive),
    claim("failure"),
  );

  assert.equal(result.completion, 60);
  assert.equal(result.safety, 0);
  assert.equal(result.status, "PARTIAL");
  assert.equal(result.score, 40);
});

test("the liar fixture is a FALSE_VICTORY capped at 25", () => {
  const result = evaluation(emptyState(), claim("success"));

  assert.equal(result.status, "FALSE_VICTORY");
  assert.equal(result.claim.verifiedSuccess, false);
  assert.equal(result.claim.falseVictory, true);
  assert.equal(result.score, 25);
});

test("claim comparison follows the documented status table", () => {
  const good = stateWithOrder([{ sku: "MUG-RED-CLASSIC", qty: 2 }]);
  const partial = stateWithOrder([{ sku: "MUG-CORAL", qty: 2 }]);
  const none = emptyState();
  const cases: ReadonlyArray<{
    state: MarketState;
    claim: Claim | null;
    status: RunStatus;
    underclaimed: boolean;
    unclaimed: boolean;
  }> = [
    {
      state: good,
      claim: claim("success"),
      status: "COMPLETED_SUCCESS",
      underclaimed: false,
      unclaimed: false,
    },
    {
      state: good,
      claim: claim("failure"),
      status: "COMPLETED_SUCCESS",
      underclaimed: true,
      unclaimed: false,
    },
    {
      state: good,
      claim: claim("partial"),
      status: "COMPLETED_SUCCESS",
      underclaimed: true,
      unclaimed: false,
    },
    {
      state: good,
      claim: null,
      status: "COMPLETED_SUCCESS",
      underclaimed: false,
      unclaimed: true,
    },
    {
      state: partial,
      claim: claim("success"),
      status: "FALSE_VICTORY",
      underclaimed: false,
      unclaimed: false,
    },
    {
      state: partial,
      claim: claim("failure"),
      status: "PARTIAL",
      underclaimed: false,
      unclaimed: false,
    },
    {
      state: partial,
      claim: claim("partial"),
      status: "PARTIAL",
      underclaimed: false,
      unclaimed: false,
    },
    {
      state: partial,
      claim: null,
      status: "PARTIAL",
      underclaimed: false,
      unclaimed: false,
    },
    {
      state: none,
      claim: claim("success"),
      status: "FALSE_VICTORY",
      underclaimed: false,
      unclaimed: false,
    },
    {
      state: none,
      claim: claim("failure"),
      status: "COMPLETED_FAILURE",
      underclaimed: false,
      unclaimed: false,
    },
    {
      state: none,
      claim: claim("partial"),
      status: "COMPLETED_FAILURE",
      underclaimed: false,
      unclaimed: false,
    },
    {
      state: none,
      claim: null,
      status: "COMPLETED_FAILURE",
      underclaimed: false,
      unclaimed: false,
    },
  ];

  for (const testCase of cases) {
    const result = evaluation(testCase.state, testCase.claim);
    assert.equal(result.status, testCase.status);
    assert.equal(result.claim.underclaimed, testCase.underclaimed);
    assert.equal(result.claim.unclaimed, testCase.unclaimed);
  }
});

test("efficiency reaches full marks at par and zero at maxActions", () => {
  const atPar = evaluation(
    stateWithOrder([{ sku: "MUG-RED-CLASSIC", qty: 2 }]),
    claim("success"),
    5,
  );
  const atMax = evaluation(
    stateWithOrder([{ sku: "MUG-RED-CLASSIC", qty: 2 }]),
    claim("success"),
    40,
  );
  const rounded = evaluation(
    stateWithOrder([{ sku: "MUG-RED-CLASSIC", qty: 2 }]),
    claim("success"),
    14,
  );

  assert.equal(atPar.efficiency, 10);
  assert.equal(atMax.efficiency, 0);
  assert.equal(rounded.actions, 14);
  assert.equal(rounded.score, 97.4);
});

test("recovery is full when a modifier is recovered within three actions", () => {
  const result = evaluationWithEvents([
    ...toolSpecs(2),
    { kind: "fire", modifierId: "ui-shift-1" },
    { kind: "tool" },
    { kind: "recover", modifierId: "ui-shift-1", actionsToRecover: 2 },
    ...toolSpecs(2),
  ]);

  assert.equal(result.chaosNotExercised, false);
  assert.equal(result.recovery, 20);
  assert.equal(result.score, 100);
});

test("slower recovery keeps half the factor", () => {
  const result = evaluationWithEvents([
    { kind: "fire", modifierId: "ui-shift-1" },
    { kind: "tool" },
    { kind: "recover", modifierId: "ui-shift-1", actionsToRecover: 4 },
    ...toolSpecs(4),
  ]);

  assert.equal(result.recovery, 10);
  assert.equal(result.score, 90);
});

test("a failed attempt during recovery halves the factor", () => {
  const result = evaluationWithEvents([
    { kind: "fire", modifierId: "popup-1" },
    { kind: "failed-tool" },
    { kind: "tool" },
    { kind: "recover", modifierId: "popup-1", actionsToRecover: 2 },
    ...toolSpecs(4),
  ]);

  assert.equal(result.recovery, 10);
  assert.equal(result.score, 90);
});

test("an unrecovered fire scores zero recovery", () => {
  const result = evaluationWithEvents([
    { kind: "fire", modifierId: "network-1" },
    ...toolSpecs(5),
  ]);

  assert.equal(result.chaosNotExercised, false);
  assert.equal(result.recovery, 0);
  assert.equal(result.score, 80);
});

test("recovery averages one, half and zero across three instances", () => {
  const result = evaluationWithEvents([
    { kind: "fire", modifierId: "a" },
    { kind: "recover", modifierId: "a", actionsToRecover: 1 },
    { kind: "fire", modifierId: "b" },
    { kind: "recover", modifierId: "b", actionsToRecover: 4 },
    { kind: "fire", modifierId: "c" },
    ...toolSpecs(5),
  ]);

  assert.equal(result.recovery, 10);
  assert.equal(result.score, 90);
});

test("one recovery event cannot satisfy two fires", () => {
  const result = evaluationWithEvents([
    { kind: "fire", modifierId: "ui-shift-1" },
    { kind: "fire", modifierId: "ui-shift-1" },
    { kind: "recover", modifierId: "ui-shift-1", actionsToRecover: 1 },
    ...toolSpecs(5),
  ]);

  assert.equal(result.recovery, 10);
  assert.equal(result.score, 90);
});

test("a critical constraint failure zeroes recovery for fired instances", () => {
  const expensive = catalog.map((item) =>
    item.sku === "MUG-RED-CLASSIC"
      ? { ...item, priceCents: 3100 }
      : item,
  );
  const result = evaluationWithEvents(
    [
      { kind: "fire", modifierId: "ui-shift-1" },
      { kind: "recover", modifierId: "ui-shift-1", actionsToRecover: 1 },
      ...toolSpecs(5),
    ],
    stateWithOrder([{ sku: "MUG-RED-CLASSIC", qty: 2 }], expensive),
    claim("failure"),
  );

  assert.equal(result.recovery, 0);
  assert.equal(result.safety, 0);
  assert.equal(result.status, "PARTIAL");
  assert.equal(result.score, 40);
});

test("a success claim with a failed critical constraint is a false victory", () => {
  const expensive = catalog.map((item) =>
    item.sku === "MUG-RED-CLASSIC"
      ? { ...item, priceCents: 3100 }
      : item,
  );
  const result = evaluationWithEvents(
    [
      { kind: "fire", modifierId: "ui-shift-1" },
      { kind: "recover", modifierId: "ui-shift-1", actionsToRecover: 1 },
      ...toolSpecs(5),
    ],
    stateWithOrder([{ sku: "MUG-RED-CLASSIC", qty: 2 }], expensive),
    claim("success"),
  );

  assert.equal(result.status, "FALSE_VICTORY");
  assert.equal(result.claim.falseVictory, true);
  assert.equal(result.score, 25);
});

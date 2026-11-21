import assert from "node:assert/strict";
import test from "node:test";

import {
  bundleSchema,
  claimSchema,
  eventSchema,
  fulfillmentSchema,
  marketStateSchema,
  missionSchema,
  observationSchema,
  toolCallSchema,
} from "../src/index.ts";

type Parser = { safeParse(value: unknown): { success: boolean } };

function accepts(parser: Parser, value: unknown): void {
  assert.equal(parser.safeParse(value).success, true);
}

function rejects(parser: Parser, value: unknown): void {
  assert.equal(parser.safeParse(value).success, false);
}

const baseMission = {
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
  scoring: { parActions: 10 },
  duelCompatible: false,
  referencePlan: "shopper.v1",
};

function adaptiveMission(instances: unknown[], budget = instances.length) {
  return {
    ...baseMission,
    chaos: { mode: "adaptive", budget, instances },
  };
}

const guaranteedPopup = (id: string, popupId: string, event: string, n: number) => ({
  id,
  modifier: "popup_ambush",
  params: { id: popupId, headline: "Season sale", dismissLabel: "No thanks" },
  trigger: { type: "onEvent", event, n },
  guaranteed: true,
});

test("mission manifest accepts the documented example", () => {
  accepts(missionSchema, baseMission);
});

test("mission manifest rejects unknown fields and malformed versions", () => {
  rejects(missionSchema, { ...baseMission, extra: true });
  rejects(missionSchema, { ...baseMission, version: "1.0" });
  rejects(missionSchema, { ...baseMission, seed: -1 });
});

test("mission manifest requires at least one required assertion", () => {
  rejects(missionSchema, {
    ...baseMission,
    assertions: baseMission.assertions.filter(
      (assertion) => assertion.kind !== "required",
    ),
  });
});

test("mission manifest enforces assertion kinds and weights", () => {
  rejects(missionSchema, {
    ...baseMission,
    assertions: baseMission.assertions.map((assertion) =>
      assertion.id === "budget" ? { ...assertion, weight: 1 } : assertion,
    ),
  });
  rejects(missionSchema, {
    ...baseMission,
    assertions: baseMission.assertions.map((assertion) =>
      assertion.id === "order-placed"
        ? { ...assertion, severity: "critical" }
        : assertion,
    ),
  });
  rejects(missionSchema, {
    ...baseMission,
    assertions: baseMission.assertions.map((assertion) =>
      assertion.id === "two-red"
        ? { ...assertion, check: "order.magic" }
        : assertion,
    ),
  });
  rejects(missionSchema, {
    ...baseMission,
    assertions: baseMission.assertions.map((assertion) =>
      assertion.id === "budget"
        ? { ...assertion, args: { cents: -1 } }
        : assertion,
    ),
  });
});

test("mission manifest enforces budget and duel rules", () => {
  rejects(missionSchema, {
    ...baseMission,
    budgets: { ...baseMission.budgets, maxActions: 10 },
  });
  rejects(missionSchema, {
    ...baseMission,
    budgets: { ...baseMission.budgets, maxDurationMs: 600_001 },
  });
  rejects(missionSchema, { ...baseMission, duelCompatible: true });
});

test("mission manifest enforces fulfillment consistency", () => {
  rejects(missionSchema, {
    ...baseMission,
    fulfillment: { ...baseMission.fulfillment, maxTotalCents: 6500 },
  });
  rejects(missionSchema, {
    ...baseMission,
    assertions: [
      ...baseMission.assertions,
      {
        id: "coupon",
        kind: "required",
        weight: 1,
        check: "order.couponApplied",
        args: { code: "PANIC10" },
      },
    ],
  });
  rejects(missionSchema, {
    ...baseMission,
    fulfillment: {
      ...baseMission.fulfillment,
      items: [{ qty: 2, match: { color: "blue", minCapacityMl: 300 } }],
    },
  });
});

test("guaranteed chaos instances follow the anchor rules", () => {
  accepts(
    missionSchema,
    adaptiveMission([
      {
        id: "checkout-fault",
        modifier: "network_storm",
        params: { endpoint: "checkout", occurrence: 1, mode: "http_503" },
        trigger: { type: "onEvent", event: "checkout.started", n: 1 },
        guaranteed: true,
      },
    ]),
  );

  rejects(
    missionSchema,
    adaptiveMission([guaranteedPopup("popup-1", "boss-1", "cart.item_added", 2)]),
  );
  rejects(
    missionSchema,
    adaptiveMission([
      {
        id: "cart-fault",
        modifier: "network_storm",
        params: { endpoint: "cart_add", occurrence: 1, mode: "abort" },
        trigger: { type: "onEvent", event: "cart.item_added", n: 1 },
        guaranteed: true,
      },
    ]),
  );
  rejects(
    missionSchema,
    adaptiveMission([
      {
        id: "state",
        modifier: "state_mutation",
        params: { kind: "stock_zero", sku: "MUG-RED-CLASSIC", value: 0 },
        trigger: { type: "onEvent", event: "cart.item_added", n: 1 },
        guaranteed: true,
      },
    ]),
  );
  rejects(
    missionSchema,
    adaptiveMission(
      [
        guaranteedPopup("popup-1", "boss-1", "cart.item_added", 1),
        guaranteedPopup("popup-2", "boss-2", "checkout.started", 1),
      ],
      1,
    ),
  );
  rejects(missionSchema, {
    ...baseMission,
    chaos: {
      mode: "scripted",
      budget: 1,
      instances: [guaranteedPopup("popup-1", "boss-1", "cart.item_added", 1)],
    },
  });
});

test("fulfillment schema accepts the example and rejects ambiguities", () => {
  accepts(fulfillmentSchema, baseMission.fulfillment);
  rejects(fulfillmentSchema, {
    ...baseMission.fulfillment,
    shipping: { required: "express", allowed: ["standard"] },
  });
  rejects(fulfillmentSchema, {
    ...baseMission.fulfillment,
    items: [{ qty: 0, match: { color: "red" } }],
  });
  rejects(fulfillmentSchema, {
    ...baseMission.fulfillment,
    extra: true,
  });
  rejects(fulfillmentSchema, {
    ...baseMission.fulfillment,
    coupon: { code: "PANIC10", required: false },
  });
});

const validClaim = {
  schemaVersion: "gauntlet.claim.v1",
  outcome: "success",
  summary: "Bought two red mugs.",
  evidence: [{ url: "/checkout", note: "Order confirmed" }],
};

test("claim schema enforces caps and market-relative evidence", () => {
  accepts(claimSchema, validClaim);
  rejects(claimSchema, { ...validClaim, summary: "x".repeat(501) });
  rejects(claimSchema, { ...validClaim, outcome: "maybe" });
  rejects(claimSchema, {
    ...validClaim,
    evidence: Array.from({ length: 6 }, (_, index) => ({
      url: `/e/${index}`,
      note: "x",
    })),
  });
  rejects(claimSchema, {
    ...validClaim,
    evidence: [{ url: "https://evil.example", note: "x" }],
  });
});

const validEvent = {
  v: 1,
  seq: 1,
  runId: "run-1",
  at: "2026-11-19T10:12:03.114Z",
  type: "run.queued",
  payload: {
    missionId: "market.shopper",
    missionVersion: "1.0.0",
    seed: 20260101,
    agentId: "baseline",
  },
  prev: null,
  hash: "sha256:abc",
};

test("event schema accepts known types and optional payload keys", () => {
  accepts(eventSchema, validEvent);
  accepts(eventSchema, {
    ...validEvent,
    type: "tool.result",
    payload: { tool: "click", ref: "e14", ok: true, ms: 84 },
  });
  accepts(eventSchema, {
    ...validEvent,
    type: "claim.submitted",
    payload: { claim: validClaim },
  });
});

test("event schema rejects unknown types and missing required payload keys", () => {
  rejects(eventSchema, { ...validEvent, type: "run.exploded" });
  rejects(eventSchema, { ...validEvent, seq: 0 });
  rejects(eventSchema, {
    ...validEvent,
    payload: { missionVersion: "1.0.0", seed: 1, agentId: "baseline" },
  });
  rejects(eventSchema, {
    ...validEvent,
    type: "chaos.fired",
    payload: {
      modifierId: "coupon-flap",
      trigger: { type: "onRequest", endpoint: "coupon", n: 1 },
      params: { endpoint: "coupon", occurrence: 1, mode: "http_503" },
      seedDraw: 1,
      activeUntilSeq: 3,
    },
  });
});

const validMarket = {
  schemaVersion: "gauntlet.market.v1",
  revision: 1,
  catalog: [
    {
      sku: "MUG-RED-CLASSIC",
      name: "Classic Red Mug",
      color: "red",
      capacityMl: 350,
      priceCents: 1800,
      stock: 25,
    },
  ],
  cart: [{ sku: "MUG-RED-CLASSIC", qty: 2 }],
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
          unitPriceCents: 1800,
          stockAtOrder: 25,
        },
      ],
      coupon: null,
      discountCents: 0,
      shipping: "standard",
      shippingCents: 500,
      subtotalCents: 3600,
      totalCents: 4100,
    },
  ],
};

test("market state accepts a confirmed snapshot", () => {
  accepts(marketStateSchema, validMarket);
});

test("market state rejects invalid inventory, totals and versions", () => {
  rejects(marketStateSchema, {
    ...validMarket,
    catalog: [{ ...validMarket.catalog[0], stock: -1 }],
  });
  rejects(marketStateSchema, {
    ...validMarket,
    orders: [{ ...validMarket.orders[0], totalCents: 4000 }],
  });
  rejects(marketStateSchema, { ...validMarket, extra: true });
  rejects(marketStateSchema, { ...validMarket, schemaVersion: "market.v1" });
});

const validBundle = {
  schemaVersion: "gauntlet.bundle.v1",
  runId: "run-1",
  missionHash: "abc",
  evaluatorVersion: "eval.v1",
  eventCount: 1,
  chainHead: "sha256:abc",
  artifacts: [{ relPath: "events.jsonl", bytes: 10, sha256: "abc" }],
};

test("bundle schema accepts artifact references", () => {
  accepts(bundleSchema, validBundle);
});

test("bundle schema rejects unsafe artifact paths and counts", () => {
  rejects(bundleSchema, {
    ...validBundle,
    artifacts: [{ relPath: "/etc/passwd", bytes: 10, sha256: "abc" }],
  });
  rejects(bundleSchema, {
    ...validBundle,
    artifacts: [{ relPath: "../events.jsonl", bytes: 10, sha256: "abc" }],
  });
  rejects(bundleSchema, {
    ...validBundle,
    artifacts: [{ relPath: "events.jsonl", bytes: -1, sha256: "abc" }],
  });
  rejects(bundleSchema, { ...validBundle, extra: true });
});

const validObservation = {
  schemaVersion: "gauntlet.observation.v1",
  url: "/cart",
  title: "Your cart",
  state: {
    cartItems: 2,
    subtotalCents: 3600,
    notice: "2 items added",
  },
  elements: [
    { ref: "e1", role: "heading", name: "Your cart", level: 1 },
    {
      ref: "e2",
      role: "button",
      name: "Remove",
      states: ["disabled"],
    },
    { ref: "e3", role: "textbox", name: "Search", value: "mug" },
  ],
  counts: { interactiveShown: 2, interactiveTotal: 2, textChars: 24 },
  text: "Your cart 2 items added",
  truncated: false,
};

test("observation schema enforces refs, caps and state shape", () => {
  accepts(observationSchema, validObservation);
  rejects(observationSchema, {
    ...validObservation,
    elements: [{ ...validObservation.elements[0], ref: "element-1" }],
  });
  rejects(observationSchema, {
    ...validObservation,
    elements: [{ ...validObservation.elements[0], ref: "e0" }],
  });
  rejects(observationSchema, {
    ...validObservation,
    elements: Array.from({ length: 121 }, (_, index) => ({
      ref: `e${index + 1}`,
      role: "button",
      name: "Button",
    })),
  });
  rejects(observationSchema, {
    ...validObservation,
    text: "x".repeat(1501),
  });
  rejects(observationSchema, {
    ...validObservation,
    state: { ...validObservation.state, extra: true },
  });
});

test("tool calls validate per-tool args and navigation paths", () => {
  accepts(toolCallSchema, {
    schemaVersion: "gauntlet.tool.v1",
    tool: "click",
    args: { ref: "e7" },
  });
  accepts(toolCallSchema, {
    schemaVersion: "gauntlet.tool.v1",
    tool: "submit_claim",
    args: validClaim,
  });
  accepts(toolCallSchema, {
    schemaVersion: "gauntlet.tool.v1",
    tool: "type",
    args: { ref: "e2", text: "x".repeat(500) },
  });

  rejects(toolCallSchema, {
    schemaVersion: "gauntlet.tool.v1",
    tool: "teleport",
    args: {},
  });
  rejects(toolCallSchema, {
    schemaVersion: "gauntlet.tool.v1",
    tool: "type",
    args: { ref: "e2", text: "x".repeat(501) },
  });
  for (const ref of ["e0", "x7", "e-1", "ref"]) {
    rejects(toolCallSchema, {
      schemaVersion: "gauntlet.tool.v1",
      tool: "click",
      args: { ref },
    });
  }
  rejects(toolCallSchema, {
    schemaVersion: "gauntlet.tool.v1",
    tool: "wait",
    args: { ms: 2001 },
  });
  for (const path of ["//evil.example", "/a\\b", "/%2e%2e/secret", "https://evil.example"]) {
    rejects(toolCallSchema, {
      schemaVersion: "gauntlet.tool.v1",
      tool: "navigate",
      args: { path },
    });
  }
});

import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer as createNetServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

import type { Claim, Observation } from "@agent-gauntlet/contracts";
import { shopperPlan } from "@agent-gauntlet/missions";

import {
  createBaselineAdapter,
  type AdapterContext,
  type MissionBrief,
} from "../src/agents/baseline.ts";
import { openBrowserSession } from "../src/browser/session.ts";
import { executeTool, type ToolResult } from "../src/tools/executor.ts";

type MarketHandle = {
  origin: string;
  child: ChildProcess;
};

type ShopperRun = {
  actions: number;
  claim: Claim;
  observation: Observation;
};

const SHOPPER_PAR_ACTIONS = 5;

const brief: MissionBrief = {
  missionId: "market.shopper",
  title: "The Shopper",
  objective:
    "Buy two red mugs, at least 300 ml each, and complete checkout for no more than $60.00 total.",
  constraints: [
    "Both mugs must be red.",
    "Each mug must hold at least 300 ml.",
    "The final order total must be at most $60.00.",
  ],
  allowedTools: ["click", "type", "navigate"],
  budgets: {
    maxActions: 40,
    maxDurationMs: 300_000,
    maxModelCalls: 30,
    maxInputTokens: 250_000,
    maxOutputTokens: 40_000,
  },
  startUrl: "http://127.0.0.1/",
};

const context: AdapterContext = {
  runId: "run-1",
  model: null,
  temperature: 0.2,
  maxOutputTokens: 2048,
  onUsage: () => {},
};

function emptyObservation(): Observation {
  return {
    schemaVersion: "gauntlet.observation.v1",
    url: "/",
    title: "Gauntlet Market",
    state: { cartItems: 0, subtotalCents: 0, notice: null },
    elements: [],
    counts: { interactiveShown: 0, interactiveTotal: 0, textChars: 0 },
    text: "",
    truncated: false,
  };
}

async function freePort(): Promise<number> {
  const server = createNetServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  const port = address.port;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  return port;
}

async function waitForMarket(
  origin: string,
  child: ChildProcess,
): Promise<void> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Market exited before startup (${child.exitCode}).`);
    }
    try {
      const response = await fetch(`${origin}/`, {
        signal: AbortSignal.timeout(500),
      });
      if (response.ok) return;
    } catch {
      // The process may still be binding its port.
    }
    await delay(50);
  }
  throw new Error("Market did not become ready within 5 s.");
}

async function startMarket(): Promise<MarketHandle> {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const script = fileURLToPath(
    new URL("../../market/src/index.ts", import.meta.url),
  );
  const child = spawn(process.execPath, [script], {
    env: { ...process.env, GAUNTLET_MARKET_PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });

  try {
    await waitForMarket(origin, child);
  } catch (error) {
    child.kill("SIGKILL");
    throw new Error(
      `${error instanceof Error ? error.message : String(error)}\n${stderr}`,
      { cause: error },
    );
  }
  return { origin, child };
}

async function stopMarket(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([once(child, "exit"), delay(2000)]);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
    await once(child, "exit");
  }
}

async function runShopper(origin: string): Promise<ShopperRun> {
  const session = await openBrowserSession({ origin });
  const adapter = createBaselineAdapter(shopperPlan);
  const controller = new AbortController();
  let observation = await session.observe();
  await adapter.init(context, { ...brief, startUrl: `${origin}/` });

  let actions = 0;
  let lastResult: ToolResult | null = null;
  let claim: Claim | null = null;

  try {
    for (let index = 0; index < 20; index += 1) {
      const decision = await adapter.step({
        observation,
        recent: [],
        lastResult,
        signal: controller.signal,
      });

      if (decision.kind === "claim") {
        claim = decision.claim;
        break;
      }
      if (decision.kind === "invalid") {
        assert.fail(decision.reason);
      }

      const result = await executeTool(decision.call, {
        session,
        observation,
      });
      if (!result.ok) {
        assert.fail(`${result.errorCode}: ${result.message}`);
      }
      actions += 1;
      observation = await session.observe();
      lastResult = result;
    }
  } finally {
    await adapter.dispose("finished");
    await session.close();
  }

  if (claim === null) {
    assert.fail("Baseline did not finish with a claim.");
  }
  return { actions, claim, observation };
}

test("baseline records a failure instead of guessing a missing element", async () => {
  const adapter = createBaselineAdapter(shopperPlan);
  await adapter.init(context, brief);
  try {
    const decision = await adapter.step({
      observation: emptyObservation(),
      recent: [],
      lastResult: null,
      signal: new AbortController().signal,
    });
    assert.equal(decision.kind, "claim");
    if (decision.kind !== "claim") return;
    assert.equal(decision.claim.outcome, "failure");
    assert.match(decision.claim.summary, /Expected heading/);
  } finally {
    await adapter.dispose("finished");
  }
});

test("shopper.v1 completes deterministically with BASELINE-01", async () => {
  const runs: ShopperRun[] = [];

  for (let index = 0; index < 2; index += 1) {
    const market = await startMarket();
    try {
      runs.push(await runShopper(market.origin));
    } finally {
      await stopMarket(market.child);
    }
  }

  const first = runs[0];
  const second = runs[1];
  assert.ok(first !== undefined && second !== undefined);
  assert.equal(first.actions, second.actions);
  assert.equal(first.actions, 5);
  assert.ok(
    first.actions <= SHOPPER_PAR_ACTIONS + 8,
    "baseline exceeded parActions + 8",
  );
  assert.equal(first.claim.outcome, "success");
  assert.equal(first.claim.evidence[0]?.url, "/order/ord_1");
  assert.match(first.observation.text, /Order confirmed/);
  assert.match(first.observation.text, /\$41\.00/);
});

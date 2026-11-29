import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";

import {
  marketStateSchema,
  missionListSchema,
  runEventPageSchema,
  runListSchema,
  runSummarySchema,
  type RunEvent,
  type RunSummary,
} from "@agent-gauntlet/contracts";

import { verifyBundle } from "../src/bundle/index.ts";
import type { RunnerConfig } from "../src/config.ts";
import { createLogger } from "../src/logger.ts";
import { readEventChain } from "../src/recorder/index.ts";
import {
  RunService,
  type RunServiceOptions,
} from "../src/run/service.ts";
import type {
  RunExecutionResult,
  RunExecutor,
} from "../src/run/types.ts";
import { createRunnerServer } from "../src/server.ts";
import {
  insertRun,
  markRunStarted,
  openRunnerStore,
  ORPHANED_RUN_ERROR_CODE,
  type NewRun,
  type RunnerStore,
} from "../src/store/index.ts";

const TOKEN = "test-runner-token";
const RUN_REQUEST = {
  schemaVersion: "gauntlet.run-request.v1",
  missionId: "market.shopper",
  agentId: "baseline",
} as const;

type Api = {
  port: number;
  dataDir: string;
  service: RunService;
  store: RunnerStore;
};

type ApiResponse = {
  status: number;
  headers: Headers;
  body: unknown;
};

type RequestOptions = {
  method?: string;
  body?: unknown;
  token?: string;
  contentType?: string;
};

async function withApi(
  run: (api: Api) => Promise<void>,
  options: Partial<RunServiceOptions> = {},
  prepare?: (store: RunnerStore) => void,
): Promise<void> {
  const dataDir = mkdtempSync(join(tmpdir(), "gauntlet-api-"));
  const store = openRunnerStore(dataDir);
  prepare?.(store);
  const logger = createLogger({ level: "error", write: () => {} });
  const config: RunnerConfig = {
    dataDir,
    port: 0,
    studioOrigin: "http://localhost:3000",
    logLevel: "error",
    providerConfigured: false,
  };
  const service = new RunService({
    config,
    logger,
    store,
    runnerVersion: "9.9.9",
    ...options,
  });
  const server = createRunnerServer({
    config,
    logger,
    runnerVersion: "9.9.9",
    token: TOKEN,
    runs: service,
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");

  try {
    await run({ port: address.port, dataDir, service, store });
  } finally {
    await service.close();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    store.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

async function request(
  port: number,
  path: string,
  options: RequestOptions = {},
): Promise<ApiResponse> {
  const headers: Record<string, string> = {};
  if (options.token !== undefined) {
    headers["X-Gauntlet-Token"] = options.token;
  }
  if (options.contentType !== undefined) {
    headers["Content-Type"] = options.contentType;
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: options.method ?? "GET",
    headers,
    ...(options.body === undefined
      ? {}
      : { body: JSON.stringify(options.body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    body: text.length === 0 ? null : (JSON.parse(text) as unknown),
  };
}

async function createRun(
  port: number,
  overrides: Record<string, unknown> = {},
): Promise<RunSummary> {
  const response = await request(port, "/v1/runs", {
    method: "POST",
    token: TOKEN,
    body: { ...RUN_REQUEST, ...overrides },
  });
  assert.equal(response.status, 202, JSON.stringify(response.body));
  return runSummarySchema.parse(response.body);
}

async function waitForRun(
  port: number,
  id: string,
  predicate: (run: RunSummary) => boolean,
  timeoutMs = 5000,
): Promise<RunSummary> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await request(port, `/v1/runs/${id}`);
    const run = runSummarySchema.parse(response.body);
    if (predicate(run)) return run;
    await delay(25);
  }
  assert.fail(`Run ${id} did not reach the expected state.`);
}

function errorCode(body: unknown): string {
  if (
    typeof body !== "object" ||
    body === null ||
    !("error" in body) ||
    typeof body.error !== "object" ||
    body.error === null ||
    !("code" in body.error)
  ) {
    return "";
  }
  return String(body.error.code);
}

function queuedRun(id: string): NewRun {
  return {
    id,
    createdAt: "2026-11-23T05:00:00.000Z",
    missionId: "market.shopper",
    missionVersion: "1.0.0",
    missionHash: "sha256:mission",
    evaluatorVersion: "eval.v1",
    modifierRegistryVersion: "modifiers.v1",
    marketVersion: "market.v1",
    arena: "market",
    agentId: "baseline",
    provider: "scripted",
    seed: 20260101,
    status: "QUEUED",
  };
}

function successResult(actions = 0): RunExecutionResult {
  return {
    status: "COMPLETED_SUCCESS",
    score: 100,
    evaluation: null,
    actions,
    durationMs: 0,
    claim: null,
    errorCode: null,
  };
}

function cancelledResult(): RunExecutionResult {
  return {
    status: "CANCELLED",
    score: null,
    evaluation: null,
    actions: 0,
    durationMs: 0,
    claim: null,
    errorCode: null,
  };
}

function gatedExecutor(): {
  executor: RunExecutor;
  release: (runId: string) => void;
} {
  const gates = new Map<string, () => void>();
  return {
    executor: async ({ run, signal }) => {
      await new Promise<void>((resolve) => {
        gates.set(run.id, resolve);
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
      return signal.aborted ? cancelledResult() : successResult();
    },
    release: (runId) => {
      gates.get(runId)?.();
    },
  };
}

test("queue accepts five waiting runs, rejects a sixth and starts FIFO", async () => {
  const gated = gatedExecutor();

  await withApi(
    async ({ port }) => {
      const first = await createRun(port);
      assert.equal(first.status, "RUNNING");

      const waiting: RunSummary[] = [];
      for (let index = 0; index < 5; index += 1) {
        waiting.push(await createRun(port));
      }
      assert.ok(waiting.every((run) => run.status === "QUEUED"));

      const rejected = await request(port, "/v1/runs", {
        method: "POST",
        token: TOKEN,
        body: RUN_REQUEST,
      });
      assert.equal(rejected.status, 429);
      assert.equal(errorCode(rejected.body), "QUEUE_FULL");

      gated.release(first.id);
      await waitForRun(
        port,
        first.id,
        (run) => run.status === "COMPLETED_SUCCESS",
      );

      const second = waiting[0];
      assert.ok(second !== undefined);
      await waitForRun(port, second.id, (run) => run.status === "RUNNING");

      const extra = await createRun(port);
      assert.equal(extra.status, "QUEUED");

      gated.release(second.id);
      await waitForRun(
        port,
        second.id,
        (run) => run.status === "COMPLETED_SUCCESS",
      );
    },
    { executor: gated.executor },
  );
});

test("cancelling queued and running runs writes terminal events", async () => {
  const gated = gatedExecutor();

  await withApi(
    async ({ port, dataDir }) => {
      const running = await createRun(port);
      const queued = await createRun(port);
      assert.equal(queued.status, "QUEUED");

      const cancelQueued = await request(
        port,
        `/v1/runs/${queued.id}/cancel`,
        { method: "POST", token: TOKEN, contentType: "application/json" },
      );
      assert.equal(cancelQueued.status, 202);
      assert.equal(
        runSummarySchema.parse(cancelQueued.body).status,
        "CANCELLED",
      );

      const queuedChain = readEventChain(
        join(dataDir, "runs", queued.id, "events.jsonl"),
        queued.id,
      );
      assert.equal(
        queuedChain.events.some((event) => event.type === "run.started"),
        false,
      );
      const queuedLast = queuedChain.events.at(-1);
      assert.equal(queuedLast?.type, "run.cancelled");
      if (queuedLast?.type === "run.cancelled") {
        assert.equal(queuedLast.payload.phase, "queued");
      }

      const cancelRunning = await request(
        port,
        `/v1/runs/${running.id}/cancel`,
        { method: "POST", token: TOKEN, contentType: "application/json" },
      );
      assert.equal(cancelRunning.status, 202);

      await waitForRun(
        port,
        running.id,
        (run) => run.status === "CANCELLED",
      );
      const runningChain = readEventChain(
        join(dataDir, "runs", running.id, "events.jsonl"),
        running.id,
      );
      assert.ok(
        runningChain.events.some((event) => event.type === "run.started"),
      );
      const runningLast = runningChain.events.at(-1);
      assert.equal(runningLast?.type, "run.cancelled");
      if (runningLast?.type === "run.cancelled") {
        assert.equal(runningLast.payload.phase, "running");
      }

      const tooLate = await request(
        port,
        `/v1/runs/${running.id}/cancel`,
        { method: "POST", token: TOKEN, contentType: "application/json" },
      );
      assert.equal(tooLate.status, 409);
      assert.equal(errorCode(tooLate.body), "NOT_CANCELLABLE");
    },
    { executor: gated.executor },
  );
});

test("SSE replays recorded events and streams live events in order", async () => {
  const gates = new Map<string, () => void>();
  const executor: RunExecutor = async ({ run, recorder, signal }) => {
    recorder.append("arena.ready", {
      origin: "http://127.0.0.1:1",
      startupMs: 1,
    });
    recorder.append("tool.call", {
      tool: "click",
      args: { ref: "e1" },
      refsValid: true,
    });
    await new Promise<void>((resolve) => {
      gates.set(run.id, resolve);
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
    if (signal.aborted) return cancelledResult();
    recorder.append("tool.result", { tool: "click", ok: true, ms: 2 });
    return successResult(1);
  };

  await withApi(
    async ({ port }) => {
      const created = await createRun(port);
      const response = await fetch(
        `http://127.0.0.1:${port}/v1/runs/${created.id}/stream`,
        { signal: AbortSignal.timeout(5000) },
      );
      assert.equal(response.status, 200);
      assert.match(
        response.headers.get("content-type") ?? "",
        /text\/event-stream/,
      );

      const reader = response.body?.getReader();
      assert.ok(reader !== null && reader !== undefined);
      const decoder = new TextDecoder();
      const events: RunEvent[] = [];
      let buffer = "";

      const pump = async (): Promise<boolean> => {
        const next = await reader.read();
        if (next.done) return false;
        buffer += decoder.decode(next.value, { stream: true });
        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const data = frame
            .split("\n")
            .find((line) => line.startsWith("data: "));
          if (data !== undefined) {
            events.push(JSON.parse(data.slice("data: ".length)) as RunEvent);
          }
          boundary = buffer.indexOf("\n\n");
        }
        return true;
      };

      for (let attempt = 0; attempt < 100 && events.length === 0; attempt += 1) {
        if (!(await pump())) break;
      }
      assert.ok(events.length > 0);
      assert.equal(events[0]?.type, "run.queued");
      assert.ok(events.some((event) => event.type === "tool.call"));

      gates.get(created.id)?.();
      while (await pump()) {
        // Drain until the runner closes the stream on the terminal event.
      }

      const seqs = events.map((event) => event.seq);
      assert.deepEqual(seqs, [...seqs].sort((left, right) => left - right));
      assert.equal(new Set(seqs).size, seqs.length);
      assert.equal(events.at(-1)?.type, "run.finished");
      assert.ok(events.some((event) => event.type === "tool.result"));

      const summary = await request(port, `/v1/runs/${created.id}`);
      assert.equal(summary.status, 200);
      assert.equal(
        runSummarySchema.parse(summary.body).status,
        "COMPLETED_SUCCESS",
      );
    },
    { executor },
  );
});

test("SSE closes immediately when resuming a finished run at or past its terminal event", async () => {
  const executor: RunExecutor = async () => successResult();

  await withApi(
    async ({ port }) => {
      const created = await createRun(port);
      await waitForRun(
        port,
        created.id,
        (run) => run.status === "COMPLETED_SUCCESS",
      );

      const eventResponse = await request(
        port,
        `/v1/runs/${created.id}/events`,
      );
      const page = runEventPageSchema.parse(eventResponse.body);
      const terminal = page.events.at(-1);
      assert.equal(terminal?.type, "run.finished");
      assert.ok(terminal !== undefined);

      for (const after of [terminal.seq, terminal.seq + 10]) {
        const response = await fetch(
          `http://127.0.0.1:${port}/v1/runs/${created.id}/stream?after=${after}`,
          { signal: AbortSignal.timeout(1000) },
        );
        assert.equal(response.status, 200);
        assert.match(
          response.headers.get("content-type") ?? "",
          /text\/event-stream/,
        );
        assert.equal(await response.text(), "");
      }

      const replay = await fetch(
        `http://127.0.0.1:${port}/v1/runs/${created.id}/stream`,
        { signal: AbortSignal.timeout(1000) },
      );
      assert.equal(replay.status, 200);
      assert.match(await replay.text(), /"type":"run.finished"/);
    },
    { executor },
  );
});

test("startup marks RUNNING rows from a previous process as INFRA_ERROR", async () => {
  const recoveredAt = new Date("2026-11-23T06:00:00.000Z");

  await withApi(
    async ({ port, service }) => {
      const recovered = service.get("run-orphan");
      assert.equal(recovered?.status, "INFRA_ERROR");
      assert.equal(recovered?.errorCode, ORPHANED_RUN_ERROR_CODE);
      assert.equal(recovered?.finishedAt, recoveredAt.toISOString());

      const response = await request(port, "/v1/runs/run-orphan");
      assert.equal(response.status, 200);
      assert.equal(
        runSummarySchema.parse(response.body).status,
        "INFRA_ERROR",
      );

      const stream = await fetch(
        `http://127.0.0.1:${port}/v1/runs/run-orphan/stream`,
        { signal: AbortSignal.timeout(1000) },
      );
      assert.equal(stream.status, 200);
      assert.equal(await stream.text(), "");
    },
    { now: () => recoveredAt },
    (store) => {
      insertRun(store.db, queuedRun("run-orphan"));
      markRunStarted(
        store.db,
        "run-orphan",
        "2026-11-23T05:00:01.000Z",
      );
    },
  );
});

test("run mutations require the token, JSON and a valid request", async () => {
  await withApi(async ({ port }) => {
    const noToken = await request(port, "/v1/runs", {
      method: "POST",
      body: RUN_REQUEST,
    });
    assert.equal(noToken.status, 401);
    assert.equal(errorCode(noToken.body), "UNAUTHORIZED");

    const wrongType = await request(port, "/v1/runs", {
      method: "POST",
      token: TOKEN,
      contentType: "text/plain",
      body: RUN_REQUEST,
    });
    assert.equal(wrongType.status, 415);

    const invalid = await request(port, "/v1/runs", {
      method: "POST",
      token: TOKEN,
      body: { schemaVersion: "gauntlet.run-request.v1" },
    });
    assert.equal(invalid.status, 400);
    assert.equal(errorCode(invalid.body), "INVALID_BODY");

    const unknownMission = await request(port, "/v1/runs", {
      method: "POST",
      token: TOKEN,
      body: { ...RUN_REQUEST, missionId: "market.missing" },
    });
    assert.equal(unknownMission.status, 400);
    assert.equal(errorCode(unknownMission.body), "UNKNOWN_MISSION");

    const missions = await request(port, "/v1/missions");
    assert.equal(missions.status, 200);
    const missionList = missionListSchema.parse(missions.body);
    assert.deepEqual(
      missionList.missions.map((mission) => mission.id),
      ["market.shopper"],
    );

    const list = await request(port, "/v1/runs");
    assert.equal(list.status, 200);
    assert.deepEqual(runListSchema.parse(list.body).runs, []);

    const badLimit = await request(port, "/v1/runs?limit=nope");
    assert.equal(badLimit.status, 400);
    assert.equal(errorCode(badLimit.body), "INVALID_LIMIT");

    const missing = await request(port, "/v1/runs/run-missing");
    assert.equal(missing.status, 404);
    assert.equal(errorCode(missing.body), "RUN_NOT_FOUND");

    const badAfter = await request(
      port,
      "/v1/runs/run-missing/events?after=-1",
    );
    assert.equal(badAfter.status, 400);
    assert.equal(errorCode(badAfter.body), "INVALID_AFTER");

    const missingStream = await request(
      port,
      "/v1/runs/run-missing/stream",
    );
    assert.equal(missingStream.status, 404);

    const cancelNoToken = await request(
      port,
      "/v1/runs/run-missing/cancel",
      { method: "POST", contentType: "application/json" },
    );
    assert.equal(cancelNoToken.status, 401);
  });
});

test("deepseek runs refuse to start without a provider key", async () => {
  await withApi(async ({ port }) => {
    const response = await request(port, "/v1/runs", {
      method: "POST",
      token: TOKEN,
      body: { ...RUN_REQUEST, agentId: "deepseek" },
    });

    assert.equal(response.status, 503);
    assert.deepEqual(response.body, {
      error: {
        code: "PROVIDER_NOT_CONFIGURED",
        message: "DEEPSEEK_API_KEY is not configured on the runner.",
      },
    });
  });
});

test("a baseline run completes through the API and records evidence", async () => {
  await withApi(async ({ port, dataDir }) => {
    const created = await createRun(port);
    const finished = await waitForRun(
      port,
      created.id,
      (run) => run.status !== "QUEUED" && run.status !== "RUNNING",
      30_000,
    );

    assert.equal(finished.status, "COMPLETED_SUCCESS");
    assert.equal(finished.score, 100);
    assert.equal(finished.actions, 5);
    assert.equal(finished.completion, 60);
    assert.equal(finished.recovery, 20);
    assert.equal(finished.efficiency, 10);
    assert.equal(finished.safety, 10);
    assert.equal(finished.claimOutcome, "success");
    assert.equal(finished.falseVictory, false);

    const finalState = marketStateSchema.parse(
      JSON.parse(
        readFileSync(
          join(dataDir, "runs", created.id, "final-state.json"),
          "utf8",
        ),
      ) as unknown,
    );
    assert.equal(finalState.orders.length, 1);
    assert.equal(finalState.orders[0]?.totalCents, 4100);

    const eventResponse = await request(
      port,
      `/v1/runs/${created.id}/events`,
    );
    assert.equal(eventResponse.status, 200);
    const page = runEventPageSchema.parse(eventResponse.body);
    assert.equal(page.events.length, finished.eventCount);
    assert.equal(page.events.at(-1)?.type, "run.finished");

    const chain = readEventChain(
      join(dataDir, "runs", created.id, "events.jsonl"),
      created.id,
    );
    assert.equal(chain.eventCount, finished.eventCount);

    const bundle = verifyBundle(join(dataDir, "runs", created.id));
    assert.equal(bundle.state, "verified", JSON.stringify(bundle.problems));
    assert.equal(bundle.bundleHash, finished.bundleHash);

    const frame = await fetch(
      `http://127.0.0.1:${port}/v1/runs/${created.id}/frames/1`,
    );
    assert.equal(frame.status, 200);
    assert.match(frame.headers.get("content-type") ?? "", /image\/jpeg/);
    const bytes = Buffer.from(await frame.arrayBuffer());
    assert.equal(bytes[0], 0xff);
    assert.equal(bytes[1], 0xd8);
  });
});

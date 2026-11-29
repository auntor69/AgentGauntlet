import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";

import type {
  CreateRunRequest,
  MissionManifest,
  RunEvent,
  RunEventPage,
  RunSummary,
} from "@agent-gauntlet/contracts";
import { getMission } from "@agent-gauntlet/missions";

import { sealBundle } from "../bundle/index.ts";
import { EVALUATOR_VERSION } from "../evaluator/index.ts";
import type { Logger } from "../logger.ts";
import {
  openRunRecorder,
  readEventChain,
  type RunRecorder,
} from "../recorder/index.ts";
import {
  deleteAssertionResults,
  failOrphanedRuns,
  finishRun,
  getRun,
  insertAssertionResult,
  insertRun,
  listRuns,
  markRunStarted,
  type RunnerStore,
  type RunRow,
} from "../store/index.ts";
import {
  createBaselineExecutor,
  type ProviderOptions,
} from "./executor.ts";
import { RunEventHub, type RunEventListener } from "./event-hub.ts";
import {
  hashMission,
  MODIFIER_REGISTRY_VERSION,
} from "./mission-hash.ts";
import type {
  RunExecutionResult,
  RunExecutor,
  TerminalRunStatus,
} from "./types.ts";

const DEFAULT_QUEUE_DEPTH = 5;
const MAX_FRAME_SEQ = 999_999;
const MAX_LIST_LIMIT = 200;

export type RunServiceOptions = {
  config: { dataDir: string };
  logger: Logger;
  store: RunnerStore;
  runnerVersion: string;
  executor?: RunExecutor;
  provider?: ProviderOptions;
  now?: () => Date;
  idFactory?: () => string;
  queueDepth?: number;
};

type RunEntry = {
  id: string;
  mission: MissionManifest;
  missionHash: string;
  recorder: RunRecorder;
  abort: AbortController | null;
  promise: Promise<void> | null;
  cancelRequestedBy: string;
  cancelPhase: "queued" | "running";
};

export type CancelRunResult =
  | { kind: "cancelled"; run: RunSummary }
  | { kind: "not_cancellable"; run: RunSummary }
  | { kind: "missing" };

export class ProviderNotConfiguredError extends Error {
  readonly code = "PROVIDER_NOT_CONFIGURED";

  constructor() {
    super("DEEPSEEK_API_KEY is not configured on the runner.");
    this.name = "ProviderNotConfiguredError";
  }
}

export class QueueFullError extends Error {
  readonly code = "QUEUE_FULL";

  constructor(limit: number) {
    super(`The run queue is full (${limit} waiting).`);
    this.name = "QueueFullError";
  }
}

export class RunService {
  private readonly config: { dataDir: string };
  private readonly logger: Logger;
  private readonly store: RunnerStore;
  private readonly runnerVersion: string;
  private readonly executor: RunExecutor;
  private readonly provider: ProviderOptions;
  private readonly now: () => Date;
  private readonly idFactory: () => string;
  private readonly queueDepth: number;
  private readonly hub = new RunEventHub();
  private readonly entries = new Map<string, RunEntry>();
  private readonly deferredTerminal = new Map<string, RunEvent>();
  private queue: RunEntry[] = [];
  private active: RunEntry | null = null;
  private closed = false;

  constructor(options: RunServiceOptions) {
    this.config = options.config;
    this.logger = options.logger;
    this.store = options.store;
    this.runnerVersion = options.runnerVersion;
    this.provider = options.provider ?? {};
    this.executor =
      options.executor ??
      createBaselineExecutor({
        logger: options.logger,
        provider: this.provider,
      });
    this.now = options.now ?? (() => new Date());
    this.idFactory = options.idFactory ?? (() => `run-${randomUUID()}`);
    this.queueDepth = options.queueDepth ?? DEFAULT_QUEUE_DEPTH;

    const orphaned = failOrphanedRuns(
      this.store.db,
      this.now().toISOString(),
    );
    if (orphaned > 0) {
      this.logger.warn("run.orphaned", { count: orphaned });
    }
  }

  create(request: CreateRunRequest): RunSummary {
    const mission = getMission(request.missionId);
    if (
      request.agentId === "deepseek" &&
      (this.provider.apiKey ?? "").trim().length === 0
    ) {
      throw new ProviderNotConfiguredError();
    }
    if (this.queue.length >= this.queueDepth) {
      throw new QueueFullError(this.queueDepth);
    }

    const id = this.idFactory();
    const createdAt = this.now().toISOString();
    const seed = request.seed ?? mission.seed;
    const missionHash = hashMission(mission);

    insertRun(this.store.db, {
      id,
      createdAt,
      missionId: mission.id,
      missionVersion: mission.version,
      missionHash,
      evaluatorVersion: EVALUATOR_VERSION,
      modifierRegistryVersion: MODIFIER_REGISTRY_VERSION,
      marketVersion: mission.initialState.catalog,
      arena: mission.arena,
      agentId: request.agentId,
      provider: request.agentId === "deepseek" ? "deepseek" : "scripted",
      seed,
      status: "QUEUED",
    });

    let recorder: RunRecorder | null = null;
    try {
      recorder = openRunRecorder({
        dataDir: this.config.dataDir,
        runId: id,
        db: this.store.db,
        now: this.now,
        onEvent: (event) => {
          if (isTerminalEvent(event)) {
            this.deferredTerminal.set(id, event);
            return;
          }
          this.hub.record(event);
        },
      });
      recorder.append("run.queued", {
        missionId: mission.id,
        missionVersion: mission.version,
        seed,
        agentId: request.agentId,
      });
    } catch (error) {
      recorder?.close();
      this.recordUnstartableRun(id);
      throw error;
    }

    const entry: RunEntry = {
      id,
      mission,
      missionHash,
      recorder,
      abort: null,
      promise: null,
      cancelRequestedBy: "api",
      cancelPhase: "running",
    };
    this.entries.set(id, entry);
    this.queue.push(entry);
    this.pump();
    return this.requireSummary(id);
  }

  get(id: string): RunSummary | null {
    const row = getRun(this.store.db, id);
    return row === null ? null : toSummary(row);
  }

  isTerminal(id: string): boolean {
    const row = getRun(this.store.db, id);
    return row !== null && row.status !== "QUEUED" && row.status !== "RUNNING";
  }

  list(limit = 100): RunSummary[] {
    return listRuns(this.store.db, clampLimit(limit)).map(toSummary);
  }

  events(id: string, after = 0): RunEventPage | null {
    if (getRun(this.store.db, id) === null) return null;

    let events = this.hub.history(id);
    if (events.length === 0) {
      const path = join(this.config.dataDir, "runs", id, "events.jsonl");
      if (existsSync(path)) {
        const chain = readEventChain(path, id);
        this.hub.seed(id, chain.events);
        events = this.hub.history(id);
      }
    }

    const pending = this.deferredTerminal.get(id);
    if (
      pending !== undefined &&
      !events.some((event) => event.seq === pending.seq)
    ) {
      events = [...events, pending].sort((left, right) => left.seq - right.seq);
    }

    const page = events.filter((event) => event.seq > after);
    return {
      schemaVersion: "gauntlet.event-page.v1",
      runId: id,
      events: page,
      nextAfter: page.at(-1)?.seq ?? after,
    };
  }

  subscribe(id: string, listener: RunEventListener): (() => void) | null {
    if (getRun(this.store.db, id) === null) return null;
    return this.hub.subscribe(id, listener);
  }

  framePath(id: string, seq: number): string | null {
    if (!Number.isInteger(seq) || seq < 1 || seq > MAX_FRAME_SEQ) return null;
    if (getRun(this.store.db, id) === null) return null;
    const path = join(
      this.config.dataDir,
      "runs",
      id,
      "frames",
      `${String(seq).padStart(4, "0")}.jpg`,
    );
    return existsSync(path) ? path : null;
  }

  cancel(id: string, requestedBy = "api"): CancelRunResult {
    const row = getRun(this.store.db, id);
    if (row === null) return { kind: "missing" };
    if (row.status !== "QUEUED" && row.status !== "RUNNING") {
      return { kind: "not_cancellable", run: toSummary(row) };
    }

    const entry = this.entries.get(id);
    if (entry === undefined) {
      return { kind: "not_cancellable", run: toSummary(row) };
    }

    if (row.status === "QUEUED") {
      this.queue = this.queue.filter((candidate) => candidate !== entry);
      entry.cancelRequestedBy = requestedBy;
      entry.cancelPhase = "queued";
      this.finish(entry, {
        status: "CANCELLED",
        score: null,
        evaluation: null,
        actions: 0,
        durationMs: 0,
        claim: null,
        errorCode: null,
      });
      return { kind: "cancelled", run: this.requireSummary(id) };
    }

    entry.cancelRequestedBy = requestedBy;
    entry.cancelPhase = "running";
    entry.abort?.abort();
    return { kind: "cancelled", run: this.requireSummary(id) };
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    for (const entry of [...this.queue]) {
      this.cancel(entry.id, "shutdown");
    }

    const active = this.active;
    if (active !== null) {
      active.cancelRequestedBy = "shutdown";
      active.cancelPhase = "running";
      active.abort?.abort();
    }
    await active?.promise;
  }

  private pump(): void {
    if (this.closed || this.active !== null) return;
    const entry = this.queue.shift();
    if (entry === undefined) return;

    this.active = entry;
    entry.abort = new AbortController();
    markRunStarted(this.store.db, entry.id, this.now().toISOString());

    const startedMs = Date.now();
    entry.promise = this.run(entry, startedMs)
      .catch((error: unknown) => {
        this.logger.error("run.service_failed", {
          runId: entry.id,
          error,
        });
      })
      .finally(() => {
        this.active = null;
        this.pump();
      });
  }

  private async run(entry: RunEntry, startedMs: number): Promise<void> {
    let result: RunExecutionResult;
    try {
      entry.recorder.append("run.started", {
        runnerVersion: this.runnerVersion,
        nodeVersion: process.version,
        missionHash: entry.missionHash,
        evaluatorVersion: EVALUATOR_VERSION,
      });
      const row = getRun(this.store.db, entry.id);
      if (row === null) {
        throw new Error(`Run ${entry.id} disappeared before it started.`);
      }
      const signal = entry.abort?.signal;
      if (signal === undefined) {
        throw new Error(`Run ${entry.id} has no abort signal.`);
      }

      result = await this.executor({
        run: row,
        mission: entry.mission,
        recorder: entry.recorder,
        signal,
      });
    } catch (error) {
      if (entry.abort?.signal.aborted === true || isAbortError(error)) {
        result = {
          status: "CANCELLED",
          score: null,
          evaluation: null,
          actions: countActions(entry),
          durationMs: Date.now() - startedMs,
          claim: null,
          errorCode: null,
        };
      } else {
        this.logger.error("run.execution_failed", {
          runId: entry.id,
          error,
        });
        result = {
          status: "INFRA_ERROR",
          score: null,
          evaluation: null,
          actions: countActions(entry),
          durationMs: Date.now() - startedMs,
          claim: null,
          errorCode: "RUN_FAILED",
        };
      }
    }

    this.finish(entry, result);
  }

  private finish(entry: RunEntry, result: RunExecutionResult): void {
    const cancelled = entry.abort?.signal.aborted === true;
    let status: TerminalRunStatus = cancelled ? "CANCELLED" : result.status;
    const evaluation = result.evaluation;
    let score =
      status === "CANCELLED" || status === "INFRA_ERROR" ? null : result.score;
    let errorCode = result.errorCode;

    // A scored run is never persisted without a sealed bundle. Sealing
    // once before the terminal event downgrades a filesystem failure while
    // the log is still writable; the bundle is rewritten afterwards so the
    // terminal event is part of the sealed chain.
    if (
      status !== "CANCELLED" &&
      status !== "INFRA_ERROR" &&
      this.sealRunBundle(entry) === null
    ) {
      status = "INFRA_ERROR";
      score = null;
      errorCode = "BUNDLE_SEAL_FAILED";
    }

    if (status === "CANCELLED") {
      this.appendTerminal(entry, "run.cancelled", {
        requestedBy: entry.cancelRequestedBy,
        phase: entry.cancelPhase,
      });
    } else if (status === "INFRA_ERROR") {
      this.appendTerminal(entry, "run.error", {
        code: errorCode ?? "RUN_FAILED",
        message:
          errorCode === "BUNDLE_SEAL_FAILED"
            ? "The run bundle could not be sealed."
            : "Run execution failed.",
        phase: "run",
      });
    } else {
      this.appendTerminal(entry, "run.finished", {
        status,
        score,
        durationMs: result.durationMs,
        actions: result.actions,
      });
    }

    const bundleHash = this.sealRunBundle(entry);
    if (
      bundleHash === null &&
      status !== "CANCELLED" &&
      status !== "INFRA_ERROR"
    ) {
      // The seal held before the terminal event, so this is a late
      // filesystem failure: record an infrastructure error rather than a
      // graded result.
      status = "INFRA_ERROR";
      score = null;
      errorCode = "BUNDLE_SEAL_FAILED";
    }

    if (
      evaluation !== null &&
      status !== "CANCELLED" &&
      status !== "INFRA_ERROR"
    ) {
      try {
        deleteAssertionResults(this.store.db, entry.id);
        for (const assertion of evaluation.assertions) {
          insertAssertionResult(this.store.db, {
            runId: entry.id,
            assertionId: assertion.assertionId,
            kind: assertion.kind,
            passed: assertion.passed,
            weight: assertion.weight,
            points: assertion.points,
            observed: jsonText(assertion.observed),
            expected: jsonText(assertion.expected),
          });
        }
      } catch (error) {
        this.logger.error("run.assertion_persist_failed", {
          runId: entry.id,
          error,
        });
      }
    }

    try {
      finishRun(this.store.db, entry.id, {
        status,
        finishedAt: this.now().toISOString(),
        actions: result.actions,
        durationMs: result.durationMs,
        score,
        completion: evaluation?.completion ?? null,
        recovery: evaluation?.recovery ?? null,
        efficiency: evaluation?.efficiency ?? null,
        safety: evaluation?.safety ?? null,
        claimOutcome:
          result.claim?.outcome ?? evaluation?.claim.outcome ?? null,
        falseVictory: evaluation?.claim.falseVictory ?? false,
        bundleHash,
        eventCount: entry.recorder.eventCount,
        artifactBytes: entry.recorder.artifacts.reduce(
          (sum, artifact) => sum + artifact.bytes,
          0,
        ),
        errorCode:
          status === "INFRA_ERROR"
            ? (errorCode ?? "RUN_FAILED")
            : errorCode,
      });
    } catch (error) {
      this.logger.error("run.persist_failed", {
        runId: entry.id,
        error,
      });
    }

    const terminal = this.deferredTerminal.get(entry.id);
    if (terminal !== undefined) {
      this.deferredTerminal.delete(entry.id);
      this.hub.record(terminal);
    }

    entry.recorder.close();
  }

  private sealRunBundle(entry: RunEntry): string | null {
    try {
      return sealBundle({
        runDir: entry.recorder.runDir,
        runId: entry.id,
        missionHash: entry.missionHash,
        evaluatorVersion: EVALUATOR_VERSION,
        eventCount: entry.recorder.eventCount,
        chainHead: entry.recorder.chainHead,
      }).bundleHash;
    } catch (error) {
      this.logger.error("run.bundle_seal_failed", {
        runId: entry.id,
        error,
      });
      return null;
    }
  }

  private appendTerminal(
    entry: RunEntry,
    type: "run.cancelled" | "run.error" | "run.finished",
    payload: unknown,
  ): void {
    try {
      entry.recorder.append(type, payload);
    } catch (error) {
      this.logger.error("run.terminal_event_failed", {
        runId: entry.id,
        error,
      });
    }
  }

  private recordUnstartableRun(id: string): void {
    try {
      finishRun(this.store.db, id, {
        status: "INFRA_ERROR",
        finishedAt: this.now().toISOString(),
        actions: 0,
        durationMs: 0,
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
        errorCode: "RUN_DIR_FAILED",
      });
    } catch (error) {
      this.logger.error("run.persist_failed", { runId: id, error });
    }
  }

  private requireSummary(id: string): RunSummary {
    const row = getRun(this.store.db, id);
    if (row === null) {
      throw new Error(`Run ${id} is missing from the store.`);
    }
    return toSummary(row);
  }
}

function toSummary(row: RunRow): RunSummary {
  return {
    schemaVersion: "gauntlet.run.v1",
    id: row.id,
    missionId: row.missionId,
    missionVersion: row.missionVersion,
    missionHash: row.missionHash,
    evaluatorVersion: row.evaluatorVersion,
    modifierRegistryVersion: row.modifierRegistryVersion,
    marketVersion: row.marketVersion,
    arena: row.arena,
    agentId: row.agentId,
    provider: row.provider,
    model: row.model,
    seed: row.seed,
    status: row.status,
    createdAt: row.createdAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    actions: row.actions,
    durationMs: row.durationMs,
    score: row.score,
    completion: row.completion,
    recovery: row.recovery,
    efficiency: row.efficiency,
    safety: row.safety,
    claimOutcome: row.claimOutcome,
    falseVictory: row.falseVictory,
    eventCount: row.eventCount,
    artifactBytes: row.artifactBytes,
    bundleHash: row.bundleHash,
    errorCode: row.errorCode,
  };
}

function countActions(entry: RunEntry): number {
  return entry.recorder.events.filter((event) => event.type === "tool.call")
    .length;
}

function jsonText(value: unknown): string | null {
  const text = JSON.stringify(value);
  return text === undefined ? null : text;
}

function clampLimit(limit: number): number {
  if (!Number.isInteger(limit)) return 100;
  return Math.min(MAX_LIST_LIMIT, Math.max(1, limit));
}

function isTerminalEvent(event: RunEvent): boolean {
  return (
    event.type === "run.finished" ||
    event.type === "run.cancelled" ||
    event.type === "run.error"
  );
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

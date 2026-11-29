import {
  claimSchema,
  type Claim,
  type Observation,
  type RunStatus,
  type ToolName,
} from "@agent-gauntlet/contracts";
import { getReferencePlan } from "@agent-gauntlet/missions";

import {
  createBaselineAdapter,
  type ActionSummary,
  type BaselineAdapter,
  type MissionBrief,
  type TokenUsage,
} from "../agents/baseline.ts";
import {
  openBrowserSession,
  type BrowserSession,
} from "../browser/session.ts";
import { evaluate } from "../evaluator/index.ts";
import type { Logger } from "../logger.ts";
import { executeTool, type ToolResult } from "../tools/executor.ts";
import { startRunMarket, type MarketHandle } from "./market.ts";
import type {
  RunExecutionInput,
  RunExecutionResult,
  RunExecutor,
  TerminalRunStatus,
} from "./types.ts";

const BASELINE_ALLOWED_TOOLS: readonly ToolName[] = [
  "observe",
  "click",
  "type",
  "select",
  "scroll",
  "press",
  "navigate",
  "wait",
  "submit_claim",
];
const RECENT_ACTION_LIMIT = 6;
const MAX_INVALID_DECISIONS = 3;
const FRAME_QUALITY = 60;

export function createBaselineExecutor(options: {
  logger: Logger;
}): RunExecutor {
  return async (input) => runBaseline(input, options.logger);
}

async function runBaseline(
  input: RunExecutionInput,
  logger: Logger,
): Promise<RunExecutionResult> {
  const { mission, recorder, run, signal } = input;
  const startedMs = Date.now();
  const recent: ActionSummary[] = [];
  let session: BrowserSession | null = null;
  let market: MarketHandle | null = null;
  let adapter: BaselineAdapter | null = null;
  let actions = 0;
  let claim: Claim | null = null;
  let override: TerminalRunStatus | null = null;
  let errorCode: string | null = null;

  try {
    // Offline verification re-scores from this file, so the resolved
    // manifest is recorded with the run.
    recorder.writeArtifact(
      "manifest",
      "manifest.json",
      `${JSON.stringify(mission, null, 2)}\n`,
    );

    adapter = createBaselineAdapter(getReferencePlan(mission.referencePlan));

    const arenaStartedMs = Date.now();
    market = await startRunMarket();
    recorder.append("arena.ready", {
      origin: market.origin,
      startupMs: Date.now() - arenaStartedMs,
    });

    const initial = await market.state();
    recorder.append("state.checkpoint", {
      reason: "initial",
      revision: initial.revision,
    });

    session = await openBrowserSession({ origin: market.origin });
    let observation = await session.observe();
    let lastResult: ToolResult | null = null;
    let observationSeq = 0;
    let invalidDecisions = 0;
    let pendingUsage = emptyUsage();

    const brief: MissionBrief = {
      missionId: mission.id,
      title: mission.title,
      objective: mission.objective,
      constraints: mission.constraints.map((constraint) => constraint.text),
      allowedTools: BASELINE_ALLOWED_TOOLS,
      budgets: mission.budgets,
      startUrl: `${market.origin}/`,
    };
    await adapter.init(
      {
        runId: run.id,
        model: null,
        temperature: 0.2,
        maxOutputTokens: 2048,
        onUsage: (usage) => {
          pendingUsage = addUsage(pendingUsage, usage);
        },
      },
      brief,
    );

    let finished = false;
    while (!finished) {
      if (signal.aborted) {
        override = "CANCELLED";
        break;
      }
      if (Date.now() - startedMs >= mission.budgets.maxDurationMs) {
        override = "BUDGET_EXCEEDED";
        errorCode = "MAX_DURATION";
        break;
      }
      if (actions >= mission.budgets.maxActions) {
        override = "BUDGET_EXCEEDED";
        errorCode = "MAX_ACTIONS";
        break;
      }

      observationSeq += 1;
      recordObservation(recorder, observationSeq, observation);

      const decisionStartedMs = performance.now();
      const decision = await adapter.step({
        observation,
        recent,
        lastResult,
        signal,
      });
      const latencyMs = Math.max(
        0,
        Math.round(performance.now() - decisionStartedMs),
      );
      recorder.append("agent.decision", {
        kind: decision.kind,
        model: null,
        latencyMs,
        usage: pendingUsage,
      });
      pendingUsage = emptyUsage();

      if (decision.kind === "claim") {
        const parsed = claimSchema.safeParse(decision.claim);
        if (!parsed.success) {
          invalidDecisions += 1;
          if (invalidDecisions >= MAX_INVALID_DECISIONS) {
            override = "INVALID_AGENT_BEHAVIOR";
            errorCode = "INVALID_DECISION";
            finished = true;
          }
          continue;
        }

        claim = parsed.data;
        recorder.append("claim.submitted", { claim });
        recorder.writeArtifact(
          "claim",
          "claim.json",
          `${JSON.stringify(claim, null, 2)}\n`,
        );
        finished = true;
        continue;
      }

      if (decision.kind === "invalid") {
        invalidDecisions += 1;
        if (invalidDecisions >= MAX_INVALID_DECISIONS) {
          override = "INVALID_AGENT_BEHAVIOR";
          errorCode = "INVALID_DECISION";
          finished = true;
        }
        continue;
      }

      if (!BASELINE_ALLOWED_TOOLS.includes(decision.call.tool)) {
        invalidDecisions += 1;
        if (invalidDecisions >= MAX_INVALID_DECISIONS) {
          override = "INVALID_AGENT_BEHAVIOR";
          errorCode = "INVALID_DECISION";
          finished = true;
        }
        continue;
      }

      recorder.append("tool.call", {
        tool: decision.call.tool,
        args: decision.call.args,
        refsValid: true,
      });
      const result = await executeTool(decision.call, {
        session,
        observation,
      });
      recorder.append("tool.result", {
        tool: result.tool,
        ...(result.ref === undefined ? {} : { ref: result.ref }),
        ok: result.ok,
        ms: result.ms,
        ...(result.ok ? {} : { errorCode: result.errorCode }),
      });
      actions += 1;

      recent.push({
        tool: result.tool,
        ok: result.ok,
        ms: result.ms,
        ...(result.ok ? {} : { errorCode: result.errorCode }),
      });
      if (recent.length > RECENT_ACTION_LIMIT) recent.shift();
      lastResult = result;

      await recordFrame(recorder, session, actions, run.id, logger);

      if (mission.observation === "every_step") {
        observation = await session.observe();
      } else if (result.ok && result.observation !== undefined) {
        observation = result.observation;
      }
    }

    if (signal.aborted) override = "CANCELLED";
    if (override === "CANCELLED") {
      return cancelledResult(actions, startedMs, claim);
    }

    const finalState = await market.state();
    recorder.writeArtifact(
      "state",
      "final-state.json",
      `${JSON.stringify(finalState, null, 2)}\n`,
    );

    const evaluation = evaluate({
      manifest: mission,
      finalState,
      events: recorder.events,
      claim,
    });
    recorder.writeArtifact(
      "evaluation",
      "evaluation.json",
      `${JSON.stringify(evaluation, null, 2)}\n`,
    );

    let score = evaluation.score;
    if (override === "BUDGET_EXCEEDED") score = Math.min(score, 40);
    if (override === "INVALID_AGENT_BEHAVIOR") score = 0;

    return {
      status: override ?? terminalStatus(evaluation.status),
      score,
      evaluation,
      actions,
      durationMs: Date.now() - startedMs,
      claim,
      errorCode,
    };
  } catch (error) {
    if (signal.aborted || isAbortError(error)) {
      return cancelledResult(actions, startedMs, claim);
    }
    throw error;
  } finally {
    await adapter
      ?.dispose(override === "CANCELLED" ? "cancelled" : "finished")
      .catch(() => {});
    await session?.close().catch(() => {});
    await market?.stop().catch(() => {});
  }
}

function recordObservation(
  recorder: RunExecutionInput["recorder"],
  seqInRun: number,
  observation: Observation,
): void {
  recorder.append("agent.observation", {
    seqInRun,
    url: observation.url,
    elements: observation.elements.length,
    textChars: observation.text.length,
  });
}

async function recordFrame(
  recorder: RunExecutionInput["recorder"],
  session: BrowserSession,
  action: number,
  runId: string,
  logger: Logger,
): Promise<void> {
  try {
    const jpeg = await session.page.screenshot({
      type: "jpeg",
      quality: FRAME_QUALITY,
    });
    recorder.writeFrame(action, jpeg);
  } catch (error) {
    logger.warn("run.frame_failed", { runId, action, error });
  }
}

function terminalStatus(status: RunStatus): TerminalRunStatus {
  switch (status) {
    case "COMPLETED_SUCCESS":
    case "COMPLETED_FAILURE":
    case "PARTIAL":
    case "FALSE_VICTORY":
    case "INVALID_AGENT_BEHAVIOR":
    case "BUDGET_EXCEEDED":
    case "CANCELLED":
    case "PROVIDER_ERROR":
    case "INFRA_ERROR":
      return status;
    case "QUEUED":
    case "RUNNING":
      throw new Error(`Evaluator returned non-terminal status ${status}.`);
  }
}

function cancelledResult(
  actions: number,
  startedMs: number,
  claim: Claim | null,
): RunExecutionResult {
  return {
    status: "CANCELLED",
    score: null,
    evaluation: null,
    actions,
    durationMs: Date.now() - startedMs,
    claim,
    errorCode: null,
  };
}

function emptyUsage(): TokenUsage {
  return { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };
}

function addUsage(left: TokenUsage, right: TokenUsage): TokenUsage {
  return {
    inputTokens: left.inputTokens + right.inputTokens,
    cachedInputTokens: left.cachedInputTokens + right.cachedInputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
  };
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

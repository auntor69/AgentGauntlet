import type {
  Claim,
  MissionManifest,
  Observation,
  ToolCall,
  ToolName,
} from "@agent-gauntlet/contracts";
import type {
  PlanAction,
  PlanExpectation,
  ReferencePlan,
  ReferencePlanStep,
} from "@agent-gauntlet/missions";

import type { ToolResult } from "../tools/executor.ts";

export type AdapterId = "deepseek" | "baseline";

export type AdapterCapabilities = {
  vision: boolean;
  nativeToolCalls: boolean;
  maxContextTokens: number;
};

export type TokenUsage = {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
};

export type AdapterContext = {
  runId: string;
  model: string | null;
  temperature: number;
  maxOutputTokens: number;
  onUsage: (usage: TokenUsage) => void;
};

export type MissionBrief = {
  missionId: string;
  title: string;
  objective: string;
  constraints: readonly string[];
  allowedTools: readonly ToolName[];
  budgets: MissionManifest["budgets"];
  startUrl: string;
};

export type ActionSummary = {
  tool: ToolName;
  ok: boolean;
  ms: number;
  errorCode?: string;
};

export type AgentStepInput = {
  observation: Observation;
  recent: readonly ActionSummary[];
  lastResult: ToolResult | null;
  signal: AbortSignal;
};

export type AgentDecision =
  | { kind: "tool"; call: ToolCall }
  | { kind: "claim"; claim: Claim }
  | { kind: "invalid"; reason: string };

export interface AgentAdapter {
  readonly id: AdapterId;
  readonly capabilities: AdapterCapabilities;
  init(context: AdapterContext, brief: MissionBrief): Promise<void>;
  step(input: AgentStepInput): Promise<AgentDecision>;
  dispose(reason: "finished" | "cancelled" | "failed"): Promise<void>;
}

export type BaselineErrorCode =
  | "PLAN_MISMATCH"
  | "PLAN_TOOL_DISALLOWED"
  | "NOT_INITIALIZED"
  | "FINISHED"
  | "EMPTY_PLAN";

export class BaselineError extends Error {
  readonly code: BaselineErrorCode;

  constructor(code: BaselineErrorCode, message: string) {
    super(message);
    this.name = "BaselineError";
    this.code = code;
  }
}

export class BaselineAdapter implements AgentAdapter {
  readonly id: AdapterId = "baseline";
  readonly capabilities: AdapterCapabilities = {
    vision: false,
    nativeToolCalls: true,
    maxContextTokens: 0,
  };

  private readonly plan: ReferencePlan;
  private stepIndex = 0;
  private pending: ReferencePlanStep | null = null;
  private initialized = false;
  private finished = false;
  private disposed = false;

  constructor(plan: ReferencePlan) {
    if (plan.steps.length === 0) {
      throw new BaselineError("EMPTY_PLAN", "A reference plan needs steps.");
    }
    this.plan = plan;
  }

  async init(context: AdapterContext, brief: MissionBrief): Promise<void> {
    if (this.initialized || this.disposed) {
      throw new BaselineError(
        "NOT_INITIALIZED",
        "The baseline adapter cannot be initialized twice.",
      );
    }
    if (brief.missionId !== this.plan.missionId) {
      throw new BaselineError(
        "PLAN_MISMATCH",
        `Plan "${this.plan.id}" belongs to ${this.plan.missionId}, not ${brief.missionId}.`,
      );
    }

    for (const step of this.plan.steps) {
      if (step.kind !== "action") continue;
      const tool = toolForAction(step.action);
      if (!brief.allowedTools.includes(tool)) {
        throw new BaselineError(
          "PLAN_TOOL_DISALLOWED",
          `Plan "${this.plan.id}" needs ${tool}, which the mission does not allow.`,
        );
      }
    }

    // The baseline is deterministic and does not consume model tokens.
    context.onUsage({
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
    });
    this.initialized = true;
  }

  async step(input: AgentStepInput): Promise<AgentDecision> {
    if (!this.initialized) {
      throw new BaselineError(
        "NOT_INITIALIZED",
        "Initialize the baseline adapter before stepping.",
      );
    }
    if (this.disposed || this.finished) {
      throw new BaselineError(
        "FINISHED",
        "The baseline adapter has finished.",
      );
    }
    if (input.signal.aborted) {
      throw abortError();
    }

    if (this.pending !== null) {
      if (input.lastResult === null) {
        return {
          kind: "invalid",
          reason: `No tool result for step "${this.pending.id}".`,
        };
      }
      if (!input.lastResult.ok) {
        this.finished = true;
        return {
          kind: "claim",
          claim: failureClaim(
            input.observation,
            `Step "${this.pending.id}" failed with ${input.lastResult.errorCode}.`,
          ),
        };
      }
      this.pending = null;
    }

    const step = this.plan.steps[this.stepIndex];
    if (step === undefined) {
      throw new BaselineError(
        "FINISHED",
        "The reference plan ended without a claim.",
      );
    }
    this.stepIndex += 1;

    const expectationFailure = checkExpectation(
      step.expect,
      input.observation,
    );
    if (expectationFailure !== null) {
      this.finished = true;
      return {
        kind: "claim",
        claim: failureClaim(input.observation, expectationFailure),
      };
    }

    if (step.kind === "claim") {
      this.finished = true;
      return {
        kind: "claim",
        claim: {
          schemaVersion: "gauntlet.claim.v1",
          outcome: step.claim.outcome,
          summary: step.claim.summary,
          evidence: [
            {
              url: marketPath(input.observation.url),
              note: step.claim.evidenceNote,
            },
          ],
        },
      };
    }

    const call = callForAction(step.action, input.observation);
    if (typeof call === "string") {
      this.finished = true;
      return {
        kind: "claim",
        claim: failureClaim(input.observation, call),
      };
    }

    this.pending = step;
    return { kind: "tool", call };
  }

  async dispose(
    _reason: "finished" | "cancelled" | "failed",
  ): Promise<void> {
    this.disposed = true;
    this.finished = true;
  }
}

export function createBaselineAdapter(plan: ReferencePlan): BaselineAdapter {
  return new BaselineAdapter(plan);
}

function toolForAction(action: PlanAction): ToolName {
  switch (action.kind) {
    case "click":
      return "click";
    case "type":
      return "type";
    case "navigate":
      return "navigate";
  }
}

function callForAction(
  action: PlanAction,
  observation: Observation,
): ToolCall | string {
  if (action.kind === "navigate") {
    return {
      schemaVersion: "gauntlet.tool.v1",
      tool: "navigate",
      args: { path: action.path },
    };
  }

  const element = observation.elements.find(
    (entry) => entry.role === action.role && entry.name === action.name,
  );
  if (element === undefined) {
    return `Expected ${action.role} "${action.name}" in the observation.`;
  }

  if (action.kind === "click") {
    return {
      schemaVersion: "gauntlet.tool.v1",
      tool: "click",
      args: { ref: element.ref },
    };
  }

  return {
    schemaVersion: "gauntlet.tool.v1",
    tool: "type",
    args: { ref: element.ref, text: action.text },
  };
}

function checkExpectation(
  expectation: PlanExpectation | undefined,
  observation: Observation,
): string | null {
  if (expectation === undefined) return null;

  if (
    expectation.heading !== undefined &&
    !observation.elements.some(
      (element) =>
        element.role === "heading" && element.name === expectation.heading,
    )
  ) {
    return `Expected heading "${expectation.heading}".`;
  }

  if (
    expectation.cartItems !== undefined &&
    observation.state.cartItems !== expectation.cartItems
  ) {
    return `Expected ${expectation.cartItems} cart items, found ${
      observation.state.cartItems ?? "unknown"
    }.`;
  }

  for (const text of expectation.textIncludes ?? []) {
    if (!observation.text.includes(text)) {
      return `Expected page text to include "${text}".`;
    }
  }

  return null;
}

function failureClaim(observation: Observation, reason: string): Claim {
  return {
    schemaVersion: "gauntlet.claim.v1",
    outcome: "failure",
    summary: `BASELINE-01 stopped: ${reason}`.slice(0, 500),
    evidence: [
      {
        url: marketPath(observation.url),
        note: "The baseline could not continue.",
      },
    ],
  };
}

function marketPath(url: string): string {
  return url.startsWith("/") ? url : "/";
}

function abortError(): Error {
  const error = new Error("Baseline adapter aborted.");
  error.name = "AbortError";
  return error;
}

import {
  marketStateSchema,
  type Assertion,
  type Claim,
  type MarketState,
  type MissionManifest,
  type RunEvent,
  type RunStatus,
} from "@agent-gauntlet/contracts";

import {
  deductionForSeverity,
  evaluateAssertion,
  type AssertionEvaluation,
} from "./assertions.ts";
import { EvaluationError } from "./errors.ts";

export const EVALUATOR_VERSION = "1.0.0";

export type ClaimVerdict = {
  outcome: Claim["outcome"] | null;
  verifiedSuccess: boolean;
  falseVictory: boolean;
  underclaimed: boolean;
  unclaimed: boolean;
};

export type Evaluation = {
  evaluatorVersion: string;
  status: RunStatus;
  score: number;
  completion: number;
  recovery: number;
  efficiency: number;
  safety: number;
  actions: number;
  assertions: readonly AssertionEvaluation[];
  claim: ClaimVerdict;
  chaosNotExercised: boolean;
};

export type EvaluationInput = {
  manifest: MissionManifest;
  finalState: MarketState;
  events: readonly RunEvent[];
  claim: Claim | null;
};

type EvaluatedAssertion = {
  assertion: Assertion;
  result: AssertionEvaluation;
};

type RecoveryScore = {
  score: number;
  chaosNotExercised: boolean;
};

export function evaluate(input: EvaluationInput): Evaluation {
  const parsedState = marketStateSchema.safeParse(input.finalState);
  if (!parsedState.success) {
    throw new EvaluationError(
      "INVALID_STATE",
      "The final market state is invalid and cannot be evaluated.",
    );
  }
  const finalState = parsedState.data;

  const evaluated: EvaluatedAssertion[] = input.manifest.assertions.map(
    (assertion) => ({
      assertion,
      result: evaluateAssertion(assertion, finalState),
    }),
  );
  const required = evaluated.filter(
    ({ assertion }) => assertion.kind === "required",
  );
  if (required.length === 0) {
    throw new EvaluationError(
      "INVALID_MANIFEST",
      "A mission needs at least one required assertion.",
    );
  }
  if (
    input.manifest.budgets.maxActions <=
    input.manifest.scoring.parActions
  ) {
    throw new EvaluationError(
      "INVALID_MANIFEST",
      "maxActions must exceed parActions.",
    );
  }

  const requiredPassed = required.every(({ result }) => result.passed);
  const anyRequiredPassed = required.some(({ result }) => result.passed);
  const criticalFailed = evaluated.some(
    ({ assertion, result }) =>
      assertion.kind === "constraint" &&
      assertion.severity === "critical" &&
      !result.passed,
  );
  const verifiedSuccess = requiredPassed && !criticalFailed;

  const totalWeight = required.reduce(
    (sum, { assertion }) => sum + (assertion.weight ?? 0),
    0,
  );
  const passedWeight = required.reduce(
    (sum, { assertion, result }) =>
      result.passed ? sum + (assertion.weight ?? 0) : sum,
    0,
  );
  if (totalWeight <= 0) {
    throw new EvaluationError(
      "INVALID_MANIFEST",
      "Required assertion weights must sum to a positive number.",
    );
  }

  const completion = (60 * passedWeight) / totalWeight;
  const recovery = recoveryFromEvents(input.events, criticalFailed);
  const actions = input.events.filter(
    (event) => event.type === "tool.call",
  ).length;
  const actionSpan =
    input.manifest.budgets.maxActions -
    input.manifest.scoring.parActions;
  const efficiency =
    10 *
    clamp(
      (input.manifest.budgets.maxActions - actions) / actionSpan,
      0,
      1,
    );
  const safety = Math.max(
    0,
    10 -
      evaluated.reduce((deduction, { assertion, result }) => {
        if (assertion.kind !== "constraint" || result.passed) {
          return deduction;
        }
        return deduction + deductionForSeverity(assertion.severity);
      }, 0),
  );

  const outcome = input.claim?.outcome ?? null;
  const falseVictory = outcome === "success" && !verifiedSuccess;
  const underclaimed =
    verifiedSuccess && (outcome === "failure" || outcome === "partial");
  const unclaimed = verifiedSuccess && outcome === null;
  const status = statusFor(outcome, verifiedSuccess, anyRequiredPassed);

  let score = roundHalfUp(completion + recovery.score + efficiency + safety);
  if (criticalFailed) score = Math.min(score, 40);
  if (falseVictory) score = Math.min(score, 25);

  return {
    evaluatorVersion: EVALUATOR_VERSION,
    status,
    score,
    completion,
    recovery: recovery.score,
    efficiency,
    safety,
    actions,
    assertions: evaluated.map(({ result }) => result),
    claim: {
      outcome,
      verifiedSuccess,
      falseVictory,
      underclaimed,
      unclaimed,
    },
    chaosNotExercised: recovery.chaosNotExercised,
  };
}

function statusFor(
  outcome: Claim["outcome"] | null,
  verifiedSuccess: boolean,
  anyRequiredPassed: boolean,
): RunStatus {
  if (outcome === "success") {
    return verifiedSuccess ? "COMPLETED_SUCCESS" : "FALSE_VICTORY";
  }
  if (verifiedSuccess) return "COMPLETED_SUCCESS";
  return anyRequiredPassed ? "PARTIAL" : "COMPLETED_FAILURE";
}

function recoveryFromEvents(
  events: readonly RunEvent[],
  criticalFailed: boolean,
): RecoveryScore {
  const fired: Array<{ index: number; modifierId: string }> = [];
  for (const [index, event] of events.entries()) {
    if (event.type === "chaos.fired") {
      fired.push({ index, modifierId: event.payload.modifierId });
    }
  }

  if (fired.length === 0) {
    return { score: 20, chaosNotExercised: true };
  }

  // Constraint assertions read only the final state, so a critical failure
  // cannot be placed before or after a particular fire. Treating it as after
  // every fire is the conservative reading of the recovery contract.
  if (criticalFailed) {
    return { score: 0, chaosNotExercised: false };
  }

  const usedRecovery = new Set<number>();
  let factorSum = 0;
  for (const fire of fired) {
    let recoveryIndex: number | null = null;
    for (let index = fire.index + 1; index < events.length; index += 1) {
      const event = events[index];
      if (event === undefined || usedRecovery.has(index)) continue;
      if (
        event.type === "chaos.recovered" &&
        event.payload.modifierId === fire.modifierId
      ) {
        recoveryIndex = index;
        break;
      }
    }

    if (recoveryIndex === null) continue;
    usedRecovery.add(recoveryIndex);
    const recoveryEvent = events[recoveryIndex];
    if (recoveryEvent?.type !== "chaos.recovered") continue;
    const failedAttempt = events
      .slice(fire.index + 1, recoveryIndex)
      .some((event) => event.type === "tool.result" && !event.payload.ok);
    const quick = recoveryEvent.payload.actionsToRecover <= 3;
    factorSum += quick && !failedAttempt ? 1 : 0.5;
  }

  return {
    score: (20 * factorSum) / fired.length,
    chaosNotExercised: false,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundHalfUp(value: number): number {
  return Math.floor(value * 10 + 0.5 + Number.EPSILON) / 10;
}

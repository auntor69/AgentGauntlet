import { z } from "zod";

import { claimSchema } from "./claim.ts";
import {
  modifierParamsSchema,
  triggerSchema,
} from "./chaos.ts";
import {
  isoDatetimeSchema,
  runStatusSchema,
  safeRelPathSchema,
  tokenUsageSchema,
} from "./primitives.ts";
import { toolNameSchema } from "./tool.ts";

export const eventTypeSchema = z.enum([
  "run.queued",
  "run.started",
  "arena.ready",
  "agent.observation",
  "agent.decision",
  "tool.call",
  "tool.result",
  "chaos.armed",
  "chaos.fired",
  "chaos.recovered",
  "director.decision",
  "claim.submitted",
  "state.checkpoint",
  "evaluator.assertion",
  "run.finished",
  "run.error",
  "run.cancelled",
  "artifact.written",
]);
export type EventType = z.infer<typeof eventTypeSchema>;

const runQueuedPayload = z.looseObject({
  missionId: z.string().min(1),
  missionVersion: z.string().min(1),
  seed: z.number().int().nonnegative().max(0xffff_ffff),
  agentId: z.string().min(1),
});

const runStartedPayload = z.looseObject({
  runnerVersion: z.string().min(1),
  nodeVersion: z.string().min(1),
  missionHash: z.string().min(1),
  evaluatorVersion: z.string().min(1),
});

const arenaReadyPayload = z.looseObject({
  origin: z.string().min(1),
  startupMs: z.number().int().nonnegative(),
});

const agentObservationPayload = z.looseObject({
  seqInRun: z.number().int().nonnegative(),
  url: z.string().min(1),
  elements: z.number().int().nonnegative(),
  textChars: z.number().int().nonnegative(),
});

const agentDecisionPayload = z.looseObject({
  kind: z.enum(["tool", "claim", "invalid"]),
  model: z.string().nullable(),
  latencyMs: z.number().int().nonnegative(),
  usage: tokenUsageSchema,
});

const toolCallPayload = z.looseObject({
  tool: toolNameSchema,
  args: z.unknown(),
  refsValid: z.boolean(),
});

const toolResultPayload = z.looseObject({
  tool: toolNameSchema,
  ref: z.string().min(1).optional(),
  ok: z.boolean(),
  ms: z.number().int().nonnegative(),
  errorCode: z.string().min(1).optional(),
});

const chaosArmedPayload = z.looseObject({
  modifierId: z.string().min(1),
  trigger: triggerSchema,
  plannedSeq: z.number().int().nonnegative(),
});

const chaosFiredPayload = z.looseObject({
  modifierId: z.string().min(1),
  trigger: triggerSchema,
  params: modifierParamsSchema,
  seedDraw: z.number().int(),
  marketRevision: z.number().int().nonnegative(),
  activeUntilSeq: z.number().int().nonnegative(),
});

const chaosRecoveredPayload = z.looseObject({
  modifierId: z.string().min(1),
  actionsToRecover: z.number().int().nonnegative(),
});

const directorDecisionPayload = z.looseObject({
  level: z.number().int().min(0).max(3),
  action: z.enum(["fire", "skip"]),
  reason: z.string().min(1),
  budgetRemaining: z.number().int().nonnegative(),
  instance: z.string().min(1).optional(),
  seedDraw: z.number().int().optional(),
});

const claimSubmittedPayload = z.looseObject({
  claim: claimSchema,
});

const stateCheckpointPayload = z.looseObject({
  reason: z.string().min(1),
  revision: z.number().int().nonnegative(),
});

const evaluatorAssertionPayload = z.looseObject({
  assertionId: z.string().min(1),
  passed: z.boolean(),
  observed: z.unknown(),
  expected: z.unknown(),
});

const runFinishedPayload = z.looseObject({
  status: runStatusSchema,
  score: z.number().finite().min(0).max(100).nullable(),
  durationMs: z.number().int().nonnegative(),
  actions: z.number().int().nonnegative(),
});

const runErrorPayload = z.looseObject({
  code: z.string().min(1),
  message: z.string(),
  phase: z.string().min(1),
});

const runCancelledPayload = z.looseObject({
  requestedBy: z.string().min(1),
  phase: z.string().min(1),
});

const artifactWrittenPayload = z.looseObject({
  kind: z.string().min(1),
  relPath: safeRelPathSchema,
  bytes: z.number().int().nonnegative(),
  sha256: z.string().min(1),
});

const eventFields = {
  v: z.literal(1),
  seq: z.number().int().positive(),
  runId: z.string().min(1),
  at: isoDatetimeSchema,
  prev: z.string().nullable(),
  hash: z.string().min(1),
};

const eventOf = <T extends EventType, P extends z.ZodType>(
  type: T,
  payload: P,
) =>
  z.strictObject({
    ...eventFields,
    type: z.literal(type),
    payload,
  });

export const eventSchema = z.union([
  eventOf("run.queued", runQueuedPayload),
  eventOf("run.started", runStartedPayload),
  eventOf("arena.ready", arenaReadyPayload),
  eventOf("agent.observation", agentObservationPayload),
  eventOf("agent.decision", agentDecisionPayload),
  eventOf("tool.call", toolCallPayload),
  eventOf("tool.result", toolResultPayload),
  eventOf("chaos.armed", chaosArmedPayload),
  eventOf("chaos.fired", chaosFiredPayload),
  eventOf("chaos.recovered", chaosRecoveredPayload),
  eventOf("director.decision", directorDecisionPayload),
  eventOf("claim.submitted", claimSubmittedPayload),
  eventOf("state.checkpoint", stateCheckpointPayload),
  eventOf("evaluator.assertion", evaluatorAssertionPayload),
  eventOf("run.finished", runFinishedPayload),
  eventOf("run.error", runErrorPayload),
  eventOf("run.cancelled", runCancelledPayload),
  eventOf("artifact.written", artifactWrittenPayload),
]);
export type RunEvent = z.infer<typeof eventSchema>;

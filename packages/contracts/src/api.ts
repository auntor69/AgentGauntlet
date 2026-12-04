import { z } from "zod";

import { eventSchema } from "./event.ts";
import { budgetSchema, constraintSchema } from "./mission.ts";
import { isoDatetimeSchema, runStatusSchema } from "./primitives.ts";

export const runAgentIdSchema = z.enum(["baseline", "deepseek"]);
export type RunAgentId = z.infer<typeof runAgentIdSchema>;

export const createRunRequestSchema = z.strictObject({
  schemaVersion: z.literal("gauntlet.run-request.v1"),
  missionId: z.string().min(1),
  agentId: runAgentIdSchema,
  seed: z.number().int().nonnegative().max(0xffff_ffff).optional(),
});
export type CreateRunRequest = z.infer<typeof createRunRequestSchema>;

export const missionSummarySchema = z.strictObject({
  schemaVersion: z.literal("gauntlet.mission-summary.v1"),
  id: z.string().min(1),
  version: z.string().min(1),
  title: z.string().min(1),
  difficulty: z
    .enum(["easy", "easy/medium", "medium", "hard", "nightmare"])
    .optional(),
  arena: z.string().min(1),
  objective: z.string().min(1),
  constraints: z.array(constraintSchema),
  seed: z.number().int().nonnegative().max(0xffff_ffff),
  observation: z.enum(["every_step", "on_demand"]),
  budgets: budgetSchema,
  parActions: z.number().int().nonnegative(),
  referencePlan: z.string().min(1),
  duelCompatible: z.boolean(),
  chaosMode: z.enum(["none", "scripted", "adaptive"]),
});
export type MissionSummary = z.infer<typeof missionSummarySchema>;

export const missionListSchema = z.strictObject({
  schemaVersion: z.literal("gauntlet.mission-list.v1"),
  missions: z.array(missionSummarySchema),
});
export type MissionList = z.infer<typeof missionListSchema>;

const nullableMetric = z.number().finite().nonnegative().nullable();

export const runSummarySchema = z.strictObject({
  schemaVersion: z.literal("gauntlet.run.v1"),
  id: z.string().min(1),
  missionId: z.string().min(1),
  missionVersion: z.string().min(1),
  missionHash: z.string().min(1),
  evaluatorVersion: z.string().min(1),
  modifierRegistryVersion: z.string().min(1),
  marketVersion: z.string().min(1),
  arena: z.string().min(1),
  agentId: z.string().min(1),
  provider: z.string().min(1),
  model: z.string().min(1).nullable(),
  seed: z.number().int().nonnegative().max(0xffff_ffff),
  status: runStatusSchema,
  createdAt: isoDatetimeSchema,
  startedAt: isoDatetimeSchema.nullable(),
  finishedAt: isoDatetimeSchema.nullable(),
  actions: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative().nullable(),
  score: z.number().finite().min(0).max(100).nullable(),
  completion: nullableMetric,
  recovery: nullableMetric,
  efficiency: nullableMetric,
  safety: nullableMetric,
  claimOutcome: z.enum(["success", "failure", "partial"]).nullable(),
  falseVictory: z.boolean(),
  eventCount: z.number().int().nonnegative(),
  artifactBytes: z.number().int().nonnegative(),
  bundleHash: z.string().min(1).nullable(),
  errorCode: z.string().min(1).nullable(),
});
export type RunSummary = z.infer<typeof runSummarySchema>;

export const runListSchema = z.strictObject({
  schemaVersion: z.literal("gauntlet.run-list.v1"),
  runs: z.array(runSummarySchema),
});
export type RunList = z.infer<typeof runListSchema>;

export const runEventPageSchema = z.strictObject({
  schemaVersion: z.literal("gauntlet.event-page.v1"),
  runId: z.string().min(1),
  events: z.array(eventSchema),
  nextAfter: z.number().int().nonnegative(),
});
export type RunEventPage = z.infer<typeof runEventPageSchema>;

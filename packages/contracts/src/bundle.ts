import { z } from "zod";

import { safeRelPathSchema } from "./primitives.ts";

export const artifactRefSchema = z.strictObject({
  relPath: safeRelPathSchema,
  bytes: z.number().int().nonnegative(),
  sha256: z.string().min(1),
});
export type ArtifactRef = z.infer<typeof artifactRefSchema>;

export const bundleSchema = z.strictObject({
  schemaVersion: z.literal("gauntlet.bundle.v1"),
  runId: z.string().min(1),
  missionHash: z.string().min(1),
  evaluatorVersion: z.string().min(1),
  eventCount: z.number().int().nonnegative(),
  chainHead: z.string().min(1),
  artifacts: z.array(artifactRefSchema),
});
export type RunBundle = z.infer<typeof bundleSchema>;

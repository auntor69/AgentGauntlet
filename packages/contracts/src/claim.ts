import { z } from "zod";

import { marketPathSchema } from "./primitives.ts";

export const claimSchema = z.strictObject({
  schemaVersion: z.literal("gauntlet.claim.v1"),
  outcome: z.enum(["success", "failure", "partial"]),
  summary: z.string().min(1).max(500),
  evidence: z
    .array(
      z.strictObject({
        url: marketPathSchema,
        note: z.string(),
      }),
    )
    .max(5),
});
export type Claim = z.infer<typeof claimSchema>;

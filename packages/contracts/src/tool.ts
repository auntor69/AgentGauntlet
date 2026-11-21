import { z } from "zod";

import { claimSchema } from "./claim.ts";
import { elementRefSchema, marketPathSchema } from "./primitives.ts";

export const toolNameSchema = z.enum([
  "observe",
  "click",
  "type",
  "select",
  "scroll",
  "press",
  "navigate",
  "wait",
  "screenshot",
  "submit_claim",
]);
export type ToolName = z.infer<typeof toolNameSchema>;

const toolCallOf = <T extends ToolName, A extends z.ZodType>(
  tool: T,
  args: A,
) =>
  z.strictObject({
    schemaVersion: z.literal("gauntlet.tool.v1"),
    tool: z.literal(tool),
    args,
  });

export const toolCallSchema = z.union([
  toolCallOf("observe", z.strictObject({})),
  toolCallOf("click", z.strictObject({ ref: elementRefSchema })),
  toolCallOf(
    "type",
    z.strictObject({
      ref: elementRefSchema,
      text: z.string().max(500),
      submit: z.boolean().optional(),
    }),
  ),
  toolCallOf(
    "select",
    z.strictObject({
      ref: elementRefSchema,
      value: z.string().min(1),
    }),
  ),
  toolCallOf(
    "scroll",
    z.strictObject({
      direction: z.enum(["up", "down"]),
      amount: z.enum(["half", "page"]).optional(),
    }),
  ),
  toolCallOf(
    "press",
    z.strictObject({
      key: z.enum(["Enter", "Escape", "Tab"]),
    }),
  ),
  toolCallOf(
    "navigate",
    z.strictObject({
      path: marketPathSchema,
    }),
  ),
  toolCallOf(
    "wait",
    z.strictObject({
      ms: z.number().int().min(0).max(2000),
    }),
  ),
  toolCallOf(
    "screenshot",
    z.strictObject({
      detail: z.enum(["low", "high"]).optional(),
    }),
  ),
  toolCallOf("submit_claim", claimSchema),
]);
export type ToolCall = z.infer<typeof toolCallSchema>;

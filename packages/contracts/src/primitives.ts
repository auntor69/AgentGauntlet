import { z } from "zod";

export const semverSchema = z
  .string()
  .regex(
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/,
    "Expected a semantic version (major.minor.patch)",
  );

export const isoDatetimeSchema = z.iso.datetime();

export const runStatusSchema = z.enum([
  "QUEUED",
  "RUNNING",
  "COMPLETED_SUCCESS",
  "COMPLETED_FAILURE",
  "PARTIAL",
  "FALSE_VICTORY",
  "INVALID_AGENT_BEHAVIOR",
  "BUDGET_EXCEEDED",
  "CANCELLED",
  "PROVIDER_ERROR",
  "INFRA_ERROR",
]);
export type RunStatus = z.infer<typeof runStatusSchema>;

export const shippingMethodSchema = z.enum(["standard", "express"]);
export type ShippingMethod = z.infer<typeof shippingMethodSchema>;

export const severitySchema = z.enum(["critical", "major", "minor"]);
export type Severity = z.infer<typeof severitySchema>;

export const tokenUsageSchema = z.strictObject({
  inputTokens: z.number().int().nonnegative(),
  cachedInputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
});
export type TokenUsage = z.infer<typeof tokenUsageSchema>;

export const safeRelPathSchema = z
  .string()
  .min(1)
  .refine(
    (value) =>
      !value.startsWith("/") &&
      !value.includes("\\") &&
      !value.split("/").includes(".."),
    "Expected a relative path without traversal",
  );

export const elementRefSchema = z
  .string()
  .regex(/^e[1-9]\d*$/, "Expected an element ref like e1");

export const marketPathSchema = z
  .string()
  .min(1)
  .refine(
    (value) =>
      value.startsWith("/") &&
      !value.startsWith("//") &&
      !value.includes("\\") &&
      !/%2e|%2f|%5c/i.test(value),
    "Expected a path on the market origin",
  );

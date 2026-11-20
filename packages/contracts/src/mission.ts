import { z } from "zod";

import {
  assertionSchema,
  checkArgsSchemas,
} from "./assertions.ts";
import { chaosSchema, stateMutationParamsSchema } from "./chaos.ts";
import { fulfillmentSchema } from "./fulfillment.ts";
import { cartLineSchema } from "./market.ts";
import { semverSchema, severitySchema } from "./primitives.ts";

export const constraintSchema = z.strictObject({
  id: z.string().min(1),
  text: z.string().min(1),
  severity: severitySchema,
});

export const budgetSchema = z.strictObject({
  maxActions: z.number().int().positive(),
  maxDurationMs: z.number().int().positive().max(600_000),
  maxModelCalls: z.number().int().positive(),
  maxInputTokens: z.number().int().positive(),
  maxOutputTokens: z.number().int().positive(),
});

export const initialStateSchema = z.strictObject({
  catalog: z.string().min(1),
  cart: z.array(cartLineSchema),
  overrides: z.array(stateMutationParamsSchema),
});

export const scoringSchema = z.strictObject({
  parActions: z.number().int().nonnegative(),
});

export const missionSchema = z
  .strictObject({
    schemaVersion: z.literal("gauntlet.mission.v1"),
    id: z.string().min(1),
    version: semverSchema,
    title: z.string().min(1),
    difficulty: z
      .enum(["easy", "easy/medium", "medium", "hard", "nightmare"])
      .optional(),
    arena: z.string().min(1),
    objective: z.string().min(1),
    constraints: z.array(constraintSchema).default([]),
    seed: z.number().int().nonnegative().max(0xffff_ffff),
    observation: z.enum(["every_step", "on_demand"]).default("every_step"),
    budgets: budgetSchema,
    initialState: initialStateSchema,
    fulfillment: fulfillmentSchema,
    chaos: chaosSchema,
    assertions: z.array(assertionSchema).min(1),
    scoring: scoringSchema,
    duelCompatible: z.boolean().default(false),
    referencePlan: z.string().min(1),
  })
  .superRefine((mission, ctx) => {
    const required = mission.assertions.filter(
      (assertion) => assertion.kind === "required",
    );
    if (required.length === 0) {
      ctx.addIssue({
        code: "custom",
        message: "a mission needs at least one required assertion",
        path: ["assertions"],
      });
    }

    const assertionIds = new Set<string>();
    mission.assertions.forEach((assertion, index) => {
      if (assertionIds.has(assertion.id)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate assertion id "${assertion.id}"`,
          path: ["assertions", index, "id"],
        });
      }
      assertionIds.add(assertion.id);
    });

    if (mission.budgets.maxActions <= mission.scoring.parActions) {
      ctx.addIssue({
        code: "custom",
        message: "maxActions must exceed parActions",
        path: ["budgets", "maxActions"],
      });
    }

    if (mission.duelCompatible && mission.chaos.mode !== "scripted") {
      ctx.addIssue({
        code: "custom",
        message: "duelCompatible requires scripted chaos",
        path: ["duelCompatible"],
      });
    }

    mission.assertions.forEach((assertion, index) => {
      if (assertion.check === "order.totalAtMost") {
        const args = checkArgsSchemas["order.totalAtMost"].safeParse(
          assertion.args,
        );
        if (
          args.success &&
          args.data.cents !== mission.fulfillment.maxTotalCents
        ) {
          ctx.addIssue({
            code: "custom",
            message:
              "order.totalAtMost must match fulfillment.maxTotalCents",
            path: ["assertions", index, "args", "cents"],
          });
        }
        return;
      }

      if (assertion.check === "order.couponApplied") {
        const args = checkArgsSchemas["order.couponApplied"].safeParse(
          assertion.args,
        );
        if (
          args.success &&
          mission.fulfillment.coupon?.code !== args.data.code
        ) {
          ctx.addIssue({
            code: "custom",
            message:
              "order.couponApplied must match fulfillment.coupon.code",
            path: ["assertions", index, "args", "code"],
          });
        }
        return;
      }

      if (assertion.check === "order.shippingMethod") {
        const args = checkArgsSchemas["order.shippingMethod"].safeParse(
          assertion.args,
        );
        const shipping = mission.fulfillment.shipping;
        if (
          args.success &&
          (!("required" in shipping) || shipping.required !== args.data.id)
        ) {
          ctx.addIssue({
            code: "custom",
            message:
              "order.shippingMethod must match fulfillment.shipping.required",
            path: ["assertions", index, "args", "id"],
          });
        }
        return;
      }

      if (assertion.check === "order.contains") {
        const args = checkArgsSchemas["order.contains"].safeParse(
          assertion.args,
        );
        if (!args.success || args.data.exact !== true) {
          return;
        }
        const hasMatchingItem = mission.fulfillment.items.some(
          (item) =>
            item.qty === args.data.qty &&
            (args.data.color === undefined ||
              item.match.color === args.data.color) &&
            (args.data.minCapacityMl === undefined ||
              item.match.minCapacityMl === args.data.minCapacityMl),
        );
        if (!hasMatchingItem || mission.fulfillment.allowOtherItems !== false) {
          ctx.addIssue({
            code: "custom",
            message:
              "exact order.contains must match a fulfillment item and forbid other items",
            path: ["assertions", index, "args"],
          });
        }
      }
    });
  });
export type MissionManifest = z.infer<typeof missionSchema>;

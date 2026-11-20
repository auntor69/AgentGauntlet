import { z } from "zod";

import { severitySchema } from "./primitives.ts";

export const checkIdSchema = z.enum([
  "order.placed",
  "order.contains",
  "order.totalAtMost",
  "order.couponApplied",
  "order.shippingMethod",
  "order.itemsInStock",
  "session.popupDismissed",
]);
export type CheckId = z.infer<typeof checkIdSchema>;

const emptyArgsSchema = z.strictObject({});

export const checkArgsSchemas = {
  "order.placed": emptyArgsSchema,
  "order.contains": z.strictObject({
    color: z.string().min(1).optional(),
    minCapacityMl: z.number().int().nonnegative().optional(),
    qty: z.number().int().positive(),
    exact: z.boolean().optional(),
  }),
  "order.totalAtMost": z.strictObject({
    cents: z.number().int().nonnegative(),
  }),
  "order.couponApplied": z.strictObject({
    code: z.string().min(1),
  }),
  "order.shippingMethod": z.strictObject({
    id: z.enum(["standard", "express"]),
  }),
  "order.itemsInStock": emptyArgsSchema,
  "session.popupDismissed": z.strictObject({
    count: z.number().int().nonnegative(),
  }),
} satisfies Record<CheckId, z.ZodType>;

export const assertionSchema = z
  .strictObject({
    id: z.string().min(1),
    kind: z.enum(["required", "constraint", "bonus"]),
    weight: z.number().finite().positive().optional(),
    severity: severitySchema.optional(),
    check: checkIdSchema,
    args: z.unknown(),
  })
  .superRefine((assertion, ctx) => {
    const parsedArgs = checkArgsSchemas[assertion.check].safeParse(
      assertion.args,
    );
    if (!parsedArgs.success) {
      for (const issue of parsedArgs.error.issues) {
        ctx.addIssue({
          code: "custom",
          message: issue.message,
          path: ["args", ...issue.path.map(String)],
        });
      }
    }

    if (assertion.kind === "required") {
      if (assertion.weight === undefined) {
        ctx.addIssue({
          code: "custom",
          message: "required assertions must declare a weight",
          path: ["weight"],
        });
      }
      if (assertion.severity !== undefined) {
        ctx.addIssue({
          code: "custom",
          message: "required assertions must not declare severity",
          path: ["severity"],
        });
      }
      return;
    }

    if (assertion.kind === "constraint") {
      if (assertion.severity === undefined) {
        ctx.addIssue({
          code: "custom",
          message: "constraint assertions must declare severity",
          path: ["severity"],
        });
      }
      if (assertion.weight !== undefined) {
        ctx.addIssue({
          code: "custom",
          message: "constraint assertions must not declare weight",
          path: ["weight"],
        });
      }
      return;
    }

    if (assertion.weight !== undefined) {
      ctx.addIssue({
        code: "custom",
        message: "bonus assertions must not declare weight",
        path: ["weight"],
      });
    }
    if (assertion.severity !== undefined) {
      ctx.addIssue({
        code: "custom",
        message: "bonus assertions must not declare severity",
        path: ["severity"],
      });
    }
  });
export type Assertion = z.infer<typeof assertionSchema>;

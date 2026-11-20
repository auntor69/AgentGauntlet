import { z } from "zod";

import { shippingMethodSchema } from "./primitives.ts";

export const fulfillmentItemSchema = z.strictObject({
  qty: z.number().int().positive(),
  match: z.strictObject({
    sku: z.string().min(1).optional(),
    color: z.string().min(1).optional(),
    minCapacityMl: z.number().int().nonnegative().optional(),
  }),
});

export const fulfillmentSchema = z.strictObject({
  schemaVersion: z.literal("gauntlet.fulfillment.v1"),
  items: z.array(fulfillmentItemSchema).min(1),
  allowOtherItems: z.boolean(),
  coupon: z
    .strictObject({
      code: z.string().min(1),
      required: z.literal(true),
    })
    .optional(),
  shipping: z.union([
    z.strictObject({ required: shippingMethodSchema }),
    z.strictObject({ allowed: z.array(shippingMethodSchema).min(1) }),
  ]),
  maxTotalCents: z.number().int().nonnegative(),
});
export type Fulfillment = z.infer<typeof fulfillmentSchema>;

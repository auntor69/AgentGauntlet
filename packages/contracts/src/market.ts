import { z } from "zod";

import { shippingMethodSchema } from "./primitives.ts";

export const catalogItemSchema = z.strictObject({
  sku: z.string().min(1),
  name: z.string().min(1),
  color: z.string().min(1),
  capacityMl: z.number().int().positive(),
  priceCents: z.number().int().nonnegative(),
  stock: z.number().int().nonnegative(),
});

export const cartLineSchema = z.strictObject({
  sku: z.string().min(1),
  qty: z.number().int().positive(),
});
export type CatalogItem = z.infer<typeof catalogItemSchema>;
export type CartLine = z.infer<typeof cartLineSchema>;

export const appliedCouponSchema = z.strictObject({
  code: z.string().min(1),
  rate: z.number().finite().min(0).max(1),
  discountCents: z.number().int().nonnegative(),
});

export type AppliedCoupon = z.infer<typeof appliedCouponSchema>;

export const orderLineSchema = z.strictObject({
  sku: z.string().min(1),
  qty: z.number().int().positive(),
  unitPriceCents: z.number().int().nonnegative(),
  stockAtOrder: z.number().int().nonnegative(),
});
export type OrderLine = z.infer<typeof orderLineSchema>;

export const orderSchema = z
  .strictObject({
    id: z.string().min(1),
    status: z.literal("confirmed"),
    lines: z.array(orderLineSchema).min(1),
    coupon: z.string().nullable(),
    discountCents: z.number().int().nonnegative(),
    shipping: shippingMethodSchema,
    shippingCents: z.number().int().nonnegative(),
    subtotalCents: z.number().int().nonnegative(),
    totalCents: z.number().int().nonnegative(),
  })
  .superRefine((order, ctx) => {
    const subtotal = order.lines.reduce(
      (sum, line) => sum + line.unitPriceCents * line.qty,
      0,
    );
    if (subtotal !== order.subtotalCents) {
      ctx.addIssue({
        code: "custom",
        message: "order subtotal does not match its lines",
        path: ["subtotalCents"],
      });
    }
    if (order.discountCents > order.subtotalCents) {
      ctx.addIssue({
        code: "custom",
        message: "order discount exceeds its subtotal",
        path: ["discountCents"],
      });
    }
    if (
      order.subtotalCents - order.discountCents + order.shippingCents !==
      order.totalCents
    ) {
      ctx.addIssue({
        code: "custom",
        message: "order total does not match subtotal, discount and shipping",
        path: ["totalCents"],
      });
    }
    if (order.coupon === null && order.discountCents !== 0) {
      ctx.addIssue({
        code: "custom",
        message: "an order without a coupon cannot carry a discount",
        path: ["discountCents"],
      });
    }
  });
export type Order = z.infer<typeof orderSchema>;

export const marketStateSchema = z.strictObject({
  schemaVersion: z.literal("gauntlet.market.v1"),
  revision: z.number().int().nonnegative(),
  catalog: z.array(catalogItemSchema).min(1),
  cart: z.array(cartLineSchema),
  coupon: appliedCouponSchema.nullable(),
  shipping: shippingMethodSchema.nullable(),
  orders: z.array(orderSchema),
});
export type MarketState = z.infer<typeof marketStateSchema>;

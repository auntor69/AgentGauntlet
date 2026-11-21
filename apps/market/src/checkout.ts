import type {
  CartLine,
  CatalogItem,
  Order,
  ShippingMethod,
} from "@agent-gauntlet/contracts";

import { computeTotals } from "./cart.ts";
import { couponPercent, findProductBySku } from "./catalog.ts";

export type CheckoutErrorCode = "EMPTY_CART" | "UNKNOWN_ITEM" | "OUT_OF_STOCK";

export class CheckoutError extends Error {
  readonly code: CheckoutErrorCode;

  constructor(code: CheckoutErrorCode, message: string) {
    super(message);
    this.name = "CheckoutError";
    this.code = code;
  }
}

export type CreateOrderInput = {
  id: string;
  cart: readonly CartLine[];
  catalog: readonly CatalogItem[];
  couponCode: string | null;
  shipping: ShippingMethod;
};

export function createOrder(input: CreateOrderInput): Order {
  if (input.cart.length === 0) {
    throw new CheckoutError("EMPTY_CART", "The cart is empty.");
  }

  const lines = input.cart.map((line) => {
    const item = findProductBySku(input.catalog, line.sku);
    if (!item) {
      throw new CheckoutError("UNKNOWN_ITEM", `Unknown SKU "${line.sku}".`);
    }
    if (item.stock < line.qty) {
      throw new CheckoutError(
        "OUT_OF_STOCK",
        `Only ${item.stock} of ${item.name} remain in stock.`,
      );
    }
    return {
      sku: item.sku,
      qty: line.qty,
      unitPriceCents: item.priceCents,
      stockAtOrder: item.stock,
    };
  });

  const percent = couponPercent(input.couponCode);
  const totals = computeTotals(lines, percent, input.shipping);

  return {
    id: input.id,
    status: "confirmed",
    lines,
    coupon: percent === null ? null : input.couponCode,
    discountCents: totals.discountCents,
    shipping: input.shipping,
    shippingCents: totals.shippingCents,
    subtotalCents: totals.subtotalCents,
    totalCents: totals.totalCents,
  };
}

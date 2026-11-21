import type { CartLine, ShippingMethod } from "@agent-gauntlet/contracts";

import { shippingOption } from "./catalog.ts";

export type PricedLine = {
  unitPriceCents: number;
  qty: number;
};

export type Totals = {
  subtotalCents: number;
  discountCents: number;
  shippingCents: number;
  totalCents: number;
};

export function cartQuantity(lines: readonly CartLine[]): number {
  return lines.reduce((sum, line) => sum + line.qty, 0);
}

export function computeTotals(
  lines: readonly PricedLine[],
  couponPercent: number | null,
  shipping: ShippingMethod,
): Totals {
  const subtotalCents = lines.reduce(
    (sum, line) => sum + line.unitPriceCents * line.qty,
    0,
  );

  if (subtotalCents === 0) {
    return {
      subtotalCents: 0,
      discountCents: 0,
      shippingCents: 0,
      totalCents: 0,
    };
  }

  // Integer percent avoids binary floating-point rounding surprises; the
  // blueprint defines half-up rounding on the item subtotal.
  const discountCents =
    couponPercent === null
      ? 0
      : Math.floor((subtotalCents * couponPercent + 50) / 100);
  const shippingCents = shippingOption(shipping).cents;

  return {
    subtotalCents,
    discountCents,
    shippingCents,
    totalCents: subtotalCents - discountCents + shippingCents,
  };
}

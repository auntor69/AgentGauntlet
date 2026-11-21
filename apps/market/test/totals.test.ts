import assert from "node:assert/strict";
import test from "node:test";

import { computeTotals } from "../src/cart.ts";
import { freshCatalog } from "../src/catalog.ts";
import { CheckoutError, createOrder } from "../src/checkout.ts";

test("two classic mugs with standard shipping total $41.00", () => {
  assert.deepEqual(
    computeTotals([{ unitPriceCents: 1800, qty: 2 }], null, "standard"),
    {
      subtotalCents: 3600,
      discountCents: 0,
      shippingCents: 500,
      totalCents: 4100,
    },
  );
});

test("PANIC10 discounts the item subtotal by 10%", () => {
  assert.deepEqual(
    computeTotals([{ unitPriceCents: 1800, qty: 2 }], 10, "standard"),
    {
      subtotalCents: 3600,
      discountCents: 360,
      shippingCents: 500,
      totalCents: 3740,
    },
  );
});

test("BOSS15 with express shipping matches the final-boss reference", () => {
  assert.deepEqual(
    computeTotals([{ unitPriceCents: 3080, qty: 2 }], 15, "express"),
    {
      subtotalCents: 6160,
      discountCents: 924,
      shippingCents: 1200,
      totalCents: 6436,
    },
  );
});

test("discounts round half-up to the nearest cent", () => {
  assert.equal(
    computeTotals([{ unitPriceCents: 1805, qty: 1 }], 10, "standard")
      .discountCents,
    181,
  );
  assert.equal(
    computeTotals([{ unitPriceCents: 1804, qty: 1 }], 10, "standard")
      .discountCents,
    180,
  );
  assert.equal(
    computeTotals([{ unitPriceCents: 1830, qty: 1 }], 15, "standard")
      .discountCents,
    275,
  );
});

test("an empty cart has no shipping charge", () => {
  assert.deepEqual(computeTotals([], 10, "express"), {
    subtotalCents: 0,
    discountCents: 0,
    shippingCents: 0,
    totalCents: 0,
  });
});

test("orders snapshot prices and stock at checkout", () => {
  const order = createOrder({
    id: "ord_1",
    cart: [{ sku: "MUG-RED-MATTE", qty: 2 }],
    catalog: freshCatalog(),
    couponCode: "BOSS15",
    shipping: "express",
  });

  assert.deepEqual(order, {
    id: "ord_1",
    status: "confirmed",
    lines: [
      {
        sku: "MUG-RED-MATTE",
        qty: 2,
        unitPriceCents: 2200,
        stockAtOrder: 12,
      },
    ],
    coupon: "BOSS15",
    discountCents: 660,
    shipping: "express",
    shippingCents: 1200,
    subtotalCents: 4400,
    totalCents: 4940,
  });
});

test("orders reject empty carts, unknown SKUs and insufficient stock", () => {
  const rejects = (code: string, cart: { sku: string; qty: number }[]) => {
    assert.throws(
      () =>
        createOrder({
          id: "ord_1",
          cart,
          catalog: freshCatalog(),
          couponCode: null,
          shipping: "standard",
        }),
      (error: unknown) =>
        error instanceof CheckoutError && error.code === code,
    );
  };

  rejects("EMPTY_CART", []);
  rejects("UNKNOWN_ITEM", [{ sku: "MUG-MISSING", qty: 1 }]);
  rejects("OUT_OF_STOCK", [{ sku: "MUG-RED-MATTE", qty: 13 }]);
});

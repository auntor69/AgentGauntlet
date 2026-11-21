import type { CatalogItem, ShippingMethod } from "@agent-gauntlet/contracts";

export const MARKET_VERSION = "market.v1";

export const COLORS = ["red", "coral", "blue", "green"] as const;

export const CATALOG: readonly CatalogItem[] = [
  {
    sku: "MUG-RED-CLASSIC",
    name: "Classic Red Mug",
    color: "red",
    capacityMl: 350,
    priceCents: 1800,
    stock: 25,
  },
  {
    sku: "MUG-RED-MATTE",
    name: "Matte Red Mug",
    color: "red",
    capacityMl: 400,
    priceCents: 2200,
    stock: 12,
  },
  {
    sku: "MUG-RED-MINI",
    name: "Espresso Red Mug",
    color: "red",
    capacityMl: 200,
    priceCents: 1200,
    stock: 30,
  },
  {
    sku: "MUG-CORAL",
    name: "Coral Mug",
    color: "coral",
    capacityMl: 350,
    priceCents: 1900,
    stock: 20,
  },
  {
    sku: "MUG-BLUE",
    name: "Cobalt Mug",
    color: "blue",
    capacityMl: 350,
    priceCents: 1600,
    stock: 18,
  },
  {
    sku: "MUG-GREEN",
    name: "Sage Mug",
    color: "green",
    capacityMl: 350,
    priceCents: 1700,
    stock: 15,
  },
];

export type ShippingOption = {
  id: ShippingMethod;
  label: string;
  cents: number;
  eta: string;
};

export const SHIPPING_OPTIONS: readonly ShippingOption[] = [
  { id: "standard", label: "Standard", cents: 500, eta: "3-5 days" },
  { id: "express", label: "Express", cents: 1200, eta: "1-2 days" },
];

const COUPON_PERCENT: Readonly<Record<string, number>> = {
  PANIC10: 10,
  BOSS15: 15,
};

export type CatalogSort = "name" | "price_asc" | "price_desc";

export type CatalogQuery = {
  q: string;
  color: string;
  minCapacity: number;
  sort: CatalogSort;
};

export function freshCatalog(): CatalogItem[] {
  return CATALOG.map((item) => ({ ...item }));
}

export function findProductBySku(
  catalog: readonly CatalogItem[],
  sku: string,
): CatalogItem | undefined {
  return catalog.find((item) => item.sku === sku);
}

export function findProductBySlug(
  catalog: readonly CatalogItem[],
  slug: string,
): CatalogItem | undefined {
  return catalog.find((item) => productSlug(item.sku) === slug.toLowerCase());
}

export function productSlug(sku: string): string {
  return sku.toLowerCase();
}

export function shippingOption(method: ShippingMethod): ShippingOption {
  const option = SHIPPING_OPTIONS.find((entry) => entry.id === method);
  if (!option) throw new Error(`Unknown shipping method "${method}".`);
  return option;
}

export function couponPercent(code: string | null): number | null {
  if (code === null) return null;
  return COUPON_PERCENT[code] ?? null;
}

export function searchCatalog(
  catalog: readonly CatalogItem[],
  query: CatalogQuery,
): CatalogItem[] {
  const needle = query.q.toLowerCase();
  const products = catalog.filter((item) => {
    const haystack = `${item.name} ${item.sku} ${item.color}`.toLowerCase();
    const matchesQuery = needle === "" || haystack.includes(needle);
    const matchesColor = query.color === "" || item.color === query.color;
    const matchesCapacity = item.capacityMl >= query.minCapacity;
    return matchesQuery && matchesColor && matchesCapacity;
  });

  return products.sort((a, b) => {
    if (query.sort === "price_asc") {
      return a.priceCents - b.priceCents || compareText(a.sku, b.sku);
    }
    if (query.sort === "price_desc") {
      return b.priceCents - a.priceCents || compareText(a.sku, b.sku);
    }
    return compareText(a.name, b.name);
  });
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

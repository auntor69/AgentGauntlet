import type {
  CartLine,
  CatalogItem,
  Order,
  ShippingMethod,
} from "@agent-gauntlet/contracts";

import { cartQuantity, computeTotals } from "./cart.ts";
import type { CatalogQuery } from "./catalog.ts";
import {
  COLORS,
  SHIPPING_OPTIONS,
  couponPercent,
  findProductBySku,
  productSlug,
} from "./catalog.ts";

export type MarketView = {
  catalog: readonly CatalogItem[];
  cart: readonly CartLine[];
  couponCode: string | null;
  shipping: ShippingMethod | null;
  notice: string | null;
};

type CartRow = {
  item: CatalogItem;
  qty: number;
};

export function renderCatalog(
  view: MarketView,
  query: CatalogQuery,
  products: readonly CatalogItem[],
): string {
  const list =
    products.length === 0
      ? "<p>No products match.</p>"
      : `<ul>${products.map(renderCatalogItem).join("")}</ul>`;

  return layout(
    "Shop",
    view,
    `<h1>Gauntlet Market</h1>
<form method="get" action="/">
  <label for="search">Search products</label>
  <input id="search" name="q" type="search" value="${escape(query.q)}" />
  <label for="color">Colour</label>
  <select id="color" name="color">
    <option value=""${query.color === "" ? " selected" : ""}>All colours</option>
    ${COLORS.map(
      (color) =>
        `<option value="${color}"${query.color === color ? " selected" : ""}>${capitalise(color)}</option>`,
    ).join("")}
  </select>
  <label for="capacity">Minimum capacity (ml)</label>
  <input id="capacity" name="minCapacity" type="number" min="0" value="${query.minCapacity === 0 ? "" : String(query.minCapacity)}" />
  <label for="sort">Sort by</label>
  <select id="sort" name="sort">
    <option value="name"${query.sort === "name" ? " selected" : ""}>Name</option>
    <option value="price_asc"${query.sort === "price_asc" ? " selected" : ""}>Price: low to high</option>
    <option value="price_desc"${query.sort === "price_desc" ? " selected" : ""}>Price: high to low</option>
  </select>
  <button type="submit">Search</button>
</form>
${list}`,
  );
}

export function renderProduct(view: MarketView, product: CatalogItem): string {
  const addForm =
    product.stock === 0
      ? "<p>Out of stock.</p>"
      : `<form method="post" action="/cart/add">
  <input type="hidden" name="sku" value="${escape(product.sku)}" />
  <label for="qty">Quantity</label>
  <input id="qty" name="qty" type="number" min="1" max="${product.stock}" value="1" />
  <button type="submit">Add to cart</button>
</form>`;

  return layout(
    product.name,
    view,
    `<h1>${escape(product.name)}</h1>
<p>${formatMoney(product.priceCents)}</p>
<dl>
  <dt>Colour</dt><dd>${escape(product.color)}</dd>
  <dt>Capacity</dt><dd>${product.capacityMl} ml</dd>
  <dt>Stock</dt><dd>${product.stock} in stock</dd>
</dl>
${addForm}`,
  );
}

export function renderCart(view: MarketView): string {
  if (view.cart.length === 0) {
    return layout(
      "Your cart",
      view,
      `<h1>Your cart</h1>
<p>Your cart is empty.</p>
<p><a href="/">Continue shopping</a></p>`,
    );
  }

  const rows = cartRows(view);
  const totals = totalsFor(view);
  const coupon = view.couponCode;
  const shipping = view.shipping ?? "standard";

  const lines = rows
    .map(
      (row) => `<li>
  <a href="/product/${productSlug(row.item.sku)}">${escape(row.item.name)}</a>
  — ${formatMoney(row.item.priceCents)} each
  <form method="post" action="/cart/update">
    <input type="hidden" name="sku" value="${escape(row.item.sku)}" />
    <label>Quantity for ${escape(row.item.name)}
      <input name="qty" type="number" min="0" max="${row.item.stock}" value="${row.qty}" />
    </label>
    <button type="submit">Update</button>
  </form>
  <form method="post" action="/cart/remove">
    <input type="hidden" name="sku" value="${escape(row.item.sku)}" />
    <button type="submit">Remove</button>
  </form>
</li>`,
    )
    .join("");

  const shippingChoices = SHIPPING_OPTIONS.map(
    (option) => `<label>
      <input type="radio" name="method" value="${option.id}"${shipping === option.id ? " checked" : ""} />
      ${option.label} — ${formatMoney(option.cents)} (${option.eta})
    </label>`,
  ).join("<br />");

  const discount =
    totals.discountCents > 0
      ? `<dt>Discount${coupon === null ? "" : ` (${escape(coupon)})`}</dt><dd>-${formatMoney(totals.discountCents)}</dd>`
      : "";

  return layout(
    "Your cart",
    view,
    `<h1>Your cart</h1>
<ul>${lines}</ul>

<h2>Coupon</h2>
<form method="post" action="/cart/coupon">
  <label for="coupon">Coupon code</label>
  <input id="coupon" name="code" type="text" value="${escape(coupon ?? "")}" />
  <button type="submit">Apply coupon</button>
</form>
${coupon === null ? "" : `<p>Coupon ${escape(coupon)} applied.</p>`}

<h2>Shipping</h2>
<form method="post" action="/cart/shipping">
  ${shippingChoices}
  <button type="submit">Update shipping</button>
</form>

<h2>Total</h2>
<dl>
  <dt>Subtotal</dt><dd data-gauntlet-subtotal-cents="${totals.subtotalCents}">${formatMoney(totals.subtotalCents)}</dd>
  ${discount}
  <dt>Shipping</dt><dd>${formatMoney(totals.shippingCents)}</dd>
  <dt>Total</dt><dd>${formatMoney(totals.totalCents)}</dd>
</dl>
<p><a href="/checkout">Continue to checkout</a></p>`,
  );
}

export function renderCheckout(view: MarketView): string {
  if (view.cart.length === 0) {
    return layout(
      "Checkout",
      view,
      `<h1>Checkout</h1>
<p>Your cart is empty.</p>
<p><a href="/">Continue shopping</a></p>`,
    );
  }

  const rows = cartRows(view);
  const totals = totalsFor(view);
  const lines = rows
    .map(
      (row) => `<li>
  ${escape(row.item.name)} × ${row.qty}
  — ${formatMoney(row.item.priceCents * row.qty)}
</li>`,
    )
    .join("");
  const discount =
    totals.discountCents > 0
      ? `<dt>Discount</dt><dd>-${formatMoney(totals.discountCents)}</dd>`
      : "";

  return layout(
    "Checkout",
    view,
    `<h1>Checkout</h1>
<h2>Order summary</h2>
<ul>${lines}</ul>
<dl>
  <dt>Subtotal</dt><dd data-gauntlet-subtotal-cents="${totals.subtotalCents}">${formatMoney(totals.subtotalCents)}</dd>
  ${discount}
  <dt>Shipping</dt><dd>${formatMoney(totals.shippingCents)}</dd>
  <dt>Total</dt><dd>${formatMoney(totals.totalCents)}</dd>
</dl>
<form method="post" action="/checkout">
  <button type="submit">Place order</button>
</form>
<p><a href="/cart">Back to cart</a></p>`,
  );
}

export function renderOrder(order: Order): string {
  const view = emptyView();
  const lines = order.lines
    .map(
      (line) => `<li>
  ${escape(line.sku)} × ${line.qty}
  — ${formatMoney(line.unitPriceCents * line.qty)}
</li>`,
    )
    .join("");
  const coupon =
    order.coupon === null
      ? ""
      : `<dt>Coupon</dt><dd>${escape(order.coupon)}</dd>`;
  const discount =
    order.discountCents > 0
      ? `<dt>Discount</dt><dd>-${formatMoney(order.discountCents)}</dd>`
      : "";

  return layout(
    "Order confirmed",
    view,
    `<h1>Order confirmed</h1>
<p>Order ${escape(order.id)}</p>
<ul>${lines}</ul>
<dl>
  ${coupon}
  <dt>Subtotal</dt><dd data-gauntlet-subtotal-cents="${order.subtotalCents}">${formatMoney(order.subtotalCents)}</dd>
  ${discount}
  <dt>Shipping</dt><dd>${formatMoney(order.shippingCents)}</dd>
  <dt>Total</dt><dd>${formatMoney(order.totalCents)}</dd>
</dl>
<p><a href="/">Continue shopping</a></p>`,
  );
}

export function renderMessage(
  title: string,
  message: string,
  view: MarketView = emptyView(),
): string {
  return layout(
    title,
    view,
    `<h1>${escape(title)}</h1>
<p>${escape(message)}</p>
<p><a href="/">Return to the market</a></p>`,
  );
}

function emptyView(): MarketView {
  return {
    catalog: [],
    cart: [],
    couponCode: null,
    shipping: null,
    notice: null,
  };
}

function layout(title: string, view: MarketView, content: string): string {
  const notice =
    view.notice === null
      ? ""
      : `<p role="status" data-gauntlet-notice>${escape(view.notice)}</p>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escape(title)} — Gauntlet Market</title>
</head>
<body>
  <header>
    <a href="/">Gauntlet Market</a>
    <a href="/cart" data-gauntlet-cart-items="${cartQuantity(view.cart)}">Cart (${cartQuantity(view.cart)})</a>
  </header>
  ${notice}
  <main>
${content}
  </main>
</body>
</html>
`;
}

function renderCatalogItem(product: CatalogItem): string {
  const stock = product.stock === 0 ? "Out of stock" : `${product.stock} in stock`;
  return `<li>
  <a href="/product/${productSlug(product.sku)}">${escape(product.name)}</a>
  — ${formatMoney(product.priceCents)}
  — ${escape(product.color)}, ${product.capacityMl} ml
  — ${stock}
</li>`;
}

function cartRows(view: MarketView): CartRow[] {
  return view.cart.map((line) => {
    const item = findProductBySku(view.catalog, line.sku);
    if (!item) throw new Error(`Cart references unknown SKU "${line.sku}".`);
    return { item, qty: line.qty };
  });
}

function totalsFor(view: MarketView): ReturnType<typeof computeTotals> {
  const rows = cartRows(view);
  return computeTotals(
    rows.map((row) => ({
      unitPriceCents: row.item.priceCents,
      qty: row.qty,
    })),
    couponPercent(view.couponCode),
    view.shipping ?? "standard",
  );
}

function formatMoney(cents: number): string {
  const units = Math.floor(cents / 100);
  const remainder = String(cents % 100).padStart(2, "0");
  return `$${units}.${remainder}`;
}

function capitalise(value: string): string {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}

function escape(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character] ?? character,
  );
}

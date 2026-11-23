import { timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";

import {
  marketStateSchema,
  type CartLine,
  type CatalogItem,
  type MarketState as MarketSnapshot,
  type Order,
  type ShippingMethod,
} from "@agent-gauntlet/contracts";

import {
  couponPercent,
  findProductBySku,
  findProductBySlug,
  freshCatalog,
  MARKET_VERSION,
  searchCatalog,
  type CatalogQuery,
  type CatalogSort,
} from "./catalog.ts";
import { CheckoutError, createOrder } from "./checkout.ts";
import {
  renderCart,
  renderCatalog,
  renderCheckout,
  renderMessage,
  renderOrder,
  renderProduct,
  type MarketView,
} from "./pages.ts";

const LOOPBACK_HOST = "127.0.0.1";
const MAX_FORM_BYTES = 8192;

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
};

type MarketState = {
  catalog: CatalogItem[];
  cart: CartLine[];
  couponCode: string | null;
  shipping: ShippingMethod | null;
  orders: Order[];
  nextOrderId: number;
  checkoutStarted: boolean;
  notice: string | null;
  revision: number;
};

export type RunningMarket = {
  server: Server;
  port: number;
  url: string;
};

export type MarketServerOptions = {
  adminToken?: string;
};

export function createMarketServer(
  options: MarketServerOptions = {},
): Server {
  const state = createMarketState();

  return createServer((request, response) => {
    void route(request, response, state, options).catch((error: unknown) => {
      console.error("[market] request failed", error);
      if (response.headersSent) {
        response.end();
        return;
      }
      sendHtml(
        response,
        500,
        renderMessage(
          "Market error",
          "The market could not process this request.",
        ),
      );
    });
  });
}

export async function startMarketServer(
  port: number,
  options: MarketServerOptions = {},
): Promise<RunningMarket> {
  const server = createMarketServer(options);
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      reject(error);
    };
    server.once("error", onError);
    server.listen(port, LOOPBACK_HOST, () => {
      server.off("error", onError);
      resolve();
    });
  });

  const address = server.address();
  if (typeof address !== "object" || address === null) {
    throw new Error("Market server did not bind to a TCP port.");
  }
  return {
    server,
    port: address.port,
    url: `http://${LOOPBACK_HOST}:${address.port}`,
  };
}

async function route(
  request: IncomingMessage,
  response: ServerResponse,
  state: MarketState,
  options: MarketServerOptions,
): Promise<void> {
  const method = request.method ?? "GET";
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const path = url.pathname;

  if (path.startsWith("/__gauntlet/")) {
    handleAdmin(path, request, response, state, options.adminToken);
    return;
  }

  if (method === "GET" || method === "HEAD") {
    handleGet(path, url, response, state);
    return;
  }

  if (method === "POST") {
    try {
      await handlePost(path, request, response, state);
    } catch (error) {
      if (error instanceof HttpError) {
        sendHtml(
          response,
          error.status,
          renderMessage("Request rejected", error.message, view(state)),
        );
        return;
      }
      throw error;
    }
    return;
  }

  sendHtml(
    response,
    405,
    renderMessage("Method not allowed", "This route accepts GET or POST."),
    { Allow: "GET, HEAD, POST" },
  );
}

function handleGet(
  path: string,
  url: URL,
  response: ServerResponse,
  state: MarketState,
): void {
  if (path === "/") {
    const query = parseCatalogQuery(url.searchParams);
    sendHtml(
      response,
      200,
      renderCatalog(view(state), query, searchCatalog(state.catalog, query)),
    );
    return;
  }

  if (path === "/cart") {
    sendHtml(response, 200, renderCart(view(state)));
    return;
  }

  if (path === "/checkout") {
    state.checkoutStarted = true;
    sendHtml(response, 200, renderCheckout(view(state)));
    return;
  }

  if (path.startsWith("/product/")) {
    const product = findProductBySlug(
      state.catalog,
      path.slice("/product/".length),
    );
    if (!product) {
      sendHtml(
        response,
        404,
        renderMessage("Product not found", "That product does not exist."),
      );
      return;
    }
    sendHtml(response, 200, renderProduct(view(state), product));
    return;
  }

  if (path.startsWith("/order/")) {
    const id = path.slice("/order/".length);
    const order = state.orders.find((entry) => entry.id === id);
    if (!order) {
      sendHtml(
        response,
        404,
        renderMessage("Order not found", "That order does not exist."),
      );
      return;
    }
    sendHtml(response, 200, renderOrder(order));
    return;
  }

  sendHtml(response, 404, renderMessage("Not found", "That page does not exist."));
}

async function handlePost(
  path: string,
  request: IncomingMessage,
  response: ServerResponse,
  state: MarketState,
): Promise<void> {
  if (path === "/cart/add") {
    addToCart(state, await readForm(request));
    redirect(response, "/cart");
    return;
  }

  if (path === "/cart/update") {
    updateCart(state, await readForm(request));
    redirect(response, "/cart");
    return;
  }

  if (path === "/cart/remove") {
    removeFromCart(state, await readForm(request));
    redirect(response, "/cart");
    return;
  }

  if (path === "/cart/coupon") {
    applyCoupon(state, await readForm(request));
    redirect(response, "/cart");
    return;
  }

  if (path === "/cart/shipping") {
    selectShipping(state, await readForm(request));
    redirect(response, "/cart");
    return;
  }

  if (path === "/checkout") {
    placeOrder(response, state);
    return;
  }

  sendHtml(response, 404, renderMessage("Not found", "That page does not exist."));
}

function addToCart(state: MarketState, form: URLSearchParams): void {
  const sku = (form.get("sku") ?? "").trim();
  const product = findProductBySku(state.catalog, sku);
  if (!product) {
    state.notice = "That product does not exist.";
    return;
  }

  const qty = parseQuantity(form.get("qty"));
  if (qty === null || qty < 1) {
    state.notice = "Enter a quantity of at least 1.";
    return;
  }

  const line = state.cart.find((entry) => entry.sku === sku);
  const nextQty = (line?.qty ?? 0) + qty;
  if (nextQty > product.stock) {
    state.notice = `Only ${product.stock} of ${product.name} ${
      product.stock === 1 ? "is" : "are"
    } in stock.`;
    return;
  }

  if (line) {
    line.qty = nextQty;
  } else {
    state.cart.push({ sku, qty });
  }
  state.revision += 1;
  state.notice = `${qty} × ${product.name} added to cart.`;
}

function updateCart(state: MarketState, form: URLSearchParams): void {
  const sku = (form.get("sku") ?? "").trim();
  const index = state.cart.findIndex((entry) => entry.sku === sku);
  if (index === -1) {
    state.notice = "That item is not in your cart.";
    return;
  }

  const qty = parseQuantity(form.get("qty"));
  if (qty === null || qty < 0) {
    state.notice = "Enter a quantity of 0 or more.";
    return;
  }

  if (qty === 0) {
    state.cart.splice(index, 1);
    state.revision += 1;
    state.notice = "Item removed from cart.";
    return;
  }

  const product = findProductBySku(state.catalog, sku);
  if (!product) {
    state.notice = "That product does not exist.";
    return;
  }
  if (qty > product.stock) {
    state.notice = `Only ${product.stock} of ${product.name} remain in stock.`;
    return;
  }

  const line = state.cart[index];
  if (!line) return;
  line.qty = qty;
  state.revision += 1;
  state.notice = "Cart updated.";
}

function removeFromCart(state: MarketState, form: URLSearchParams): void {
  const sku = (form.get("sku") ?? "").trim();
  const next = state.cart.filter((entry) => entry.sku !== sku);
  if (next.length === state.cart.length) {
    state.notice = "That item is not in your cart.";
    return;
  }
  state.cart = next;
  state.revision += 1;
  state.notice = "Item removed from cart.";
}

function applyCoupon(state: MarketState, form: URLSearchParams): void {
  const code = (form.get("code") ?? "").trim().slice(0, 50);
  if (code === "") {
    state.notice = "Enter a coupon code.";
    return;
  }
  if (couponPercent(code) === null) {
    state.notice = `Coupon "${code}" not recognised.`;
    return;
  }
  if (state.cart.length === 0) {
    state.notice = "Add an item before applying a coupon.";
    return;
  }
  state.couponCode = code;
  state.revision += 1;
  state.notice = null;
}

function selectShipping(state: MarketState, form: URLSearchParams): void {
  const method = form.get("method");
  if (method !== "standard" && method !== "express") {
    state.notice = "Choose standard or express shipping.";
    return;
  }
  state.shipping = method;
  state.revision += 1;
  state.notice = null;
}

function placeOrder(response: ServerResponse, state: MarketState): void {
  if (!state.checkoutStarted) {
    sendHtml(
      response,
      409,
      renderMessage(
        "Checkout not started",
        "Open the checkout page before placing an order.",
        view(state),
      ),
    );
    return;
  }
  if (state.cart.length === 0) {
    sendHtml(
      response,
      409,
      renderMessage(
        "Cart is empty",
        "Add an item before placing an order.",
        view(state),
      ),
    );
    return;
  }

  try {
    const order = createOrder({
      id: `ord_${state.nextOrderId}`,
      cart: state.cart,
      catalog: state.catalog,
      couponCode: state.couponCode,
      shipping: state.shipping ?? "standard",
    });

    for (const line of order.lines) {
      const product = findProductBySku(state.catalog, line.sku);
      if (product) product.stock -= line.qty;
    }

    state.orders.push(order);
    state.nextOrderId += 1;
    state.cart = [];
    state.couponCode = null;
    state.shipping = null;
    state.checkoutStarted = false;
    state.revision += 1;
    redirect(response, `/order/${order.id}`);
  } catch (error) {
    if (error instanceof CheckoutError) {
      sendHtml(
        response,
        409,
        renderMessage("Order not placed", error.message, view(state)),
      );
      return;
    }
    throw error;
  }
}

function handleAdmin(
  path: string,
  request: IncomingMessage,
  response: ServerResponse,
  state: MarketState,
  adminToken: string | undefined,
): void {
  if (adminToken === undefined) {
    sendJson(response, 503, {
      error: {
        code: "ADMIN_DISABLED",
        message: "Market admin routes require a run token.",
      },
    });
    return;
  }

  if (!isAdminAuthorized(request.headers["x-gauntlet-token"], adminToken)) {
    sendJson(response, 401, {
      error: { code: "UNAUTHORIZED", message: "A valid run token is required." },
    });
    return;
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    sendJson(
      response,
      405,
      {
        error: { code: "METHOD_NOT_ALLOWED", message: "Admin routes are read-only." },
      },
      { Allow: "GET, HEAD" },
    );
    return;
  }

  if (path === "/__gauntlet/health") {
    sendJson(response, 200, { status: "ok", marketVersion: MARKET_VERSION });
    return;
  }

  if (path === "/__gauntlet/state") {
    sendJson(response, 200, stateSnapshot(state));
    return;
  }

  sendJson(response, 404, {
    error: { code: "NOT_FOUND", message: "Unknown admin route." },
  });
}

function isAdminAuthorized(
  provided: string | string[] | undefined,
  adminToken: string,
): boolean {
  if (typeof provided !== "string") return false;
  const left = Buffer.from(provided, "utf8");
  const right = Buffer.from(adminToken, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

function stateSnapshot(state: MarketState): MarketSnapshot {
  const subtotalCents = state.cart.reduce((sum, line) => {
    const product = findProductBySku(state.catalog, line.sku);
    return sum + (product?.priceCents ?? 0) * line.qty;
  }, 0);
  const percent = couponPercent(state.couponCode);
  const coupon =
    state.couponCode !== null && percent !== null
      ? {
          code: state.couponCode,
          rate: percent / 100,
          discountCents: Math.floor((subtotalCents * percent + 50) / 100),
        }
      : null;

  return marketStateSchema.parse({
    schemaVersion: "gauntlet.market.v1",
    revision: state.revision,
    catalog: state.catalog.map((item) => ({ ...item })),
    cart: state.cart.map((line) => ({ ...line })),
    coupon,
    shipping: state.shipping,
    orders: state.orders,
  });
}

function createMarketState(): MarketState {
  return {
    catalog: freshCatalog(),
    cart: [],
    couponCode: null,
    shipping: null,
    orders: [],
    nextOrderId: 1,
    checkoutStarted: false,
    notice: null,
    revision: 0,
  };
}

function view(state: MarketState): MarketView {
  const notice = state.notice;
  state.notice = null;
  return {
    catalog: state.catalog,
    cart: state.cart,
    couponCode: state.couponCode,
    shipping: state.shipping,
    notice,
  };
}

function parseCatalogQuery(params: URLSearchParams): CatalogQuery {
  const rawSort = params.get("sort");
  const sort: CatalogSort =
    rawSort === "price_asc" || rawSort === "price_desc" ? rawSort : "name";
  const rawCapacity = params.get("minCapacity") ?? "";
  const minCapacity = /^\d{1,6}$/.test(rawCapacity)
    ? Number(rawCapacity)
    : 0;

  return {
    q: (params.get("q") ?? "").trim().slice(0, 100),
    color: params.get("color") ?? "",
    minCapacity,
    sort,
  };
}

function parseQuantity(raw: string | null): number | null {
  if (raw === null || raw.trim() === "") return null;
  const trimmed = raw.trim();
  if (!/^\d{1,3}$/.test(trimmed)) return null;
  return Number(trimmed);
}

async function readForm(
  request: IncomingMessage,
): Promise<URLSearchParams> {
  const contentType = request.headers["content-type"] ?? "";
  if (!contentType.toLowerCase().startsWith("application/x-www-form-urlencoded")) {
    throw new HttpError(
      415,
      "Expected an application/x-www-form-urlencoded form.",
    );
  }

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.byteLength;
    if (size > MAX_FORM_BYTES) {
      throw new HttpError(413, "The form body is too large.");
    }
    chunks.push(buffer);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

function sendHtml(
  response: ServerResponse,
  status: number,
  html: string,
  headers: Record<string, string> = {},
): void {
  const payload = Buffer.from(html, "utf8");
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    ...headers,
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": payload.byteLength,
  });
  response.end(payload);
}

function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const payload = Buffer.from(JSON.stringify(body), "utf8");
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    ...headers,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": payload.byteLength,
  });
  response.end(payload);
}

function redirect(response: ServerResponse, location: string): void {
  response.writeHead(303, {
    ...SECURITY_HEADERS,
    Location: location,
    "Content-Length": 0,
  });
  response.end();
}

class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

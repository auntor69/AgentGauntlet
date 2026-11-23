import assert from "node:assert/strict";
import {
  request,
  type IncomingHttpHeaders,
} from "node:http";
import test from "node:test";

import { marketStateSchema } from "@agent-gauntlet/contracts";

import { startMarketServer } from "../src/server.ts";

type TestResponse = {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
};

type RequestOptions = {
  method?: "GET" | "POST";
  form?: Record<string, string>;
  token?: string;
};

async function withMarket(
  run: (port: number) => Promise<void>,
): Promise<void> {
  const { server, port } = await startMarketServer(0);
  try {
    await run(port);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

function call(
  port: number,
  path: string,
  options: RequestOptions = {},
): Promise<TestResponse> {
  return new Promise((resolve, reject) => {
    const method = options.method ?? "GET";
    const payload =
      options.form === undefined
        ? undefined
        : new URLSearchParams(options.form).toString();
    const headers: Record<string, string> = {};
    if (payload !== undefined) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      headers["Content-Length"] = String(Buffer.byteLength(payload));
    }
    if (options.token !== undefined) {
      headers["X-Gauntlet-Token"] = options.token;
    }

    const req = request(
      {
        host: "127.0.0.1",
        port,
        method,
        path,
        agent: false,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
        });
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

function post(
  port: number,
  path: string,
  form: Record<string, string>,
): Promise<TestResponse> {
  return call(port, path, { method: "POST", form });
}

async function addItem(
  port: number,
  sku: string,
  qty: number,
): Promise<void> {
  const response = await post(port, "/cart/add", {
    sku,
    qty: String(qty),
  });
  assert.equal(response.status, 303);
  assert.equal(response.headers.location, "/cart");
}

function header(response: TestResponse, name: string): string {
  const value = response.headers[name];
  if (Array.isArray(value)) return value.join(", ");
  return value ?? "";
}

function assertNoExternalReferences(body: string): void {
  assert.doesNotMatch(body, /https?:\/\//);
}

test("catalog renders products, filters and security headers", async () => {
  await withMarket(async (port) => {
    const response = await call(port, "/");

    assert.equal(response.status, 200);
    assert.match(header(response, "content-type"), /text\/html/);
    assert.match(
      header(response, "content-security-policy"),
      /default-src 'self'/,
    );
    assert.match(
      header(response, "content-security-policy"),
      /script-src 'none'/,
    );
    assert.match(response.body, /<h1>Gauntlet Market<\/h1>/);
    assert.match(response.body, /Search products/);
    assert.match(response.body, /Cart \(0\)/);
    for (const name of [
      "Classic Red Mug",
      "Matte Red Mug",
      "Espresso Red Mug",
      "Coral Mug",
      "Cobalt Mug",
      "Sage Mug",
    ]) {
      assert.ok(response.body.includes(name), `missing ${name}`);
    }
    assertNoExternalReferences(response.body);
  });
});

test("search filters by colour and capacity and sorts by price", async () => {
  await withMarket(async (port) => {
    const ascending = await call(
      port,
      "/?q=mug&color=red&minCapacity=300&sort=price_asc",
    );
    assert.equal(ascending.status, 200);
    assert.ok(ascending.body.includes("Classic Red Mug"));
    assert.ok(ascending.body.includes("Matte Red Mug"));
    assert.ok(!ascending.body.includes("Espresso Red Mug"));
    assert.ok(!ascending.body.includes("Coral Mug"));
    assert.ok(
      ascending.body.indexOf("Classic Red Mug") <
        ascending.body.indexOf("Matte Red Mug"),
    );

    const descending = await call(port, "/?color=red&sort=price_desc");
    assert.ok(
      descending.body.indexOf("Matte Red Mug") <
        descending.body.indexOf("Classic Red Mug"),
    );
  });
});

test("product pages expose price, stock and an add form", async () => {
  await withMarket(async (port) => {
    const response = await call(port, "/product/mug-red-classic");

    assert.equal(response.status, 200);
    assert.match(response.body, /<h1>Classic Red Mug<\/h1>/);
    assert.match(response.body, /\$18\.00/);
    assert.match(response.body, /350 ml/);
    assert.match(response.body, /25 in stock/);
    assert.match(response.body, /name="sku" value="MUG-RED-CLASSIC"/);
    assert.match(response.body, /Add to cart/);
    assertNoExternalReferences(response.body);
  });
});

test("cart add, quantity edit and remove update the subtotal", async () => {
  await withMarket(async (port) => {
    await addItem(port, "MUG-RED-CLASSIC", 2);

    let cart = await call(port, "/cart");
    assert.match(cart.body, /Cart \(2\)/);
    assert.match(cart.body, /Classic Red Mug/);
    assert.match(cart.body, /\$36\.00/);

    const update = await post(port, "/cart/update", {
      sku: "MUG-RED-CLASSIC",
      qty: "1",
    });
    assert.equal(update.status, 303);

    cart = await call(port, "/cart");
    assert.match(cart.body, /Cart \(1\)/);
    assert.match(cart.body, /\$18\.00/);

    const remove = await post(port, "/cart/remove", {
      sku: "MUG-RED-CLASSIC",
    });
    assert.equal(remove.status, 303);

    cart = await call(port, "/cart");
    assert.match(cart.body, /Your cart is empty/);
  });
});

test("coupons accept known codes and reject unknown ones", async () => {
  await withMarket(async (port) => {
    await addItem(port, "MUG-RED-CLASSIC", 2);

    const rejected = await post(port, "/cart/coupon", { code: "FAKE20" });
    assert.equal(rejected.status, 303);
    const cart = await call(port, "/cart");
    assert.match(cart.body, /not recognised/);
    assert.doesNotMatch(cart.body, /Discount/);

    const accepted = await post(port, "/cart/coupon", { code: "PANIC10" });
    assert.equal(accepted.status, 303);
    const discounted = await call(port, "/cart");
    assert.match(discounted.body, /Coupon PANIC10 applied/);
    assert.match(discounted.body, /-\$3\.60/);
    assert.match(discounted.body, /\$37\.40/);
  });
});

test("shipping selection changes the total", async () => {
  await withMarket(async (port) => {
    await addItem(port, "MUG-RED-CLASSIC", 2);
    await post(port, "/cart/coupon", { code: "PANIC10" });

    const selected = await post(port, "/cart/shipping", { method: "express" });
    assert.equal(selected.status, 303);

    const cart = await call(port, "/cart");
    assert.match(cart.body, /Express/);
    assert.match(cart.body, /\$44\.40/);
  });
});

test("admin health and state require the run token and expose a valid snapshot", async () => {
  const adminToken = "test-run-token";
  const { server, port } = await startMarketServer(0, { adminToken });
  try {
    assert.equal((await call(port, "/__gauntlet/health")).status, 401);
    assert.equal(
      (await call(port, "/__gauntlet/state", { token: "wrong-token" }))
        .status,
      401,
    );

    const health = await call(port, "/__gauntlet/health", { token: adminToken });
    assert.equal(health.status, 200);
    assert.deepEqual(JSON.parse(health.body), {
      status: "ok",
      marketVersion: "market.v1",
    });

    await addItem(port, "MUG-RED-CLASSIC", 2);
    const coupon = await post(port, "/cart/coupon", { code: "PANIC10" });
    assert.equal(coupon.status, 303);

    const response = await call(port, "/__gauntlet/state", {
      token: adminToken,
    });
    assert.equal(response.status, 200);
    const state = marketStateSchema.parse(JSON.parse(response.body));
    assert.equal(state.cart.length, 1);
    assert.equal(state.cart[0]?.qty, 2);
    assert.equal(state.coupon?.code, "PANIC10");
    assert.equal(state.coupon?.rate, 0.1);
    assert.equal(state.coupon?.discountCents, 360);
    assert.ok(state.revision >= 2);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test("checkout requires the checkout page and creates exactly one order", async () => {
  await withMarket(async (port) => {
    await addItem(port, "MUG-RED-CLASSIC", 2);

    const direct = await post(port, "/checkout", {});
    assert.equal(direct.status, 409);
    assert.match(direct.body, /Open the checkout page/);

    const checkout = await call(port, "/checkout");
    assert.equal(checkout.status, 200);
    assert.match(checkout.body, /Place order/);
    assert.match(checkout.body, /\$41\.00/);

    const placed = await post(port, "/checkout", {});
    assert.equal(placed.status, 303);
    assert.equal(placed.headers.location, "/order/ord_1");

    const order = await call(port, "/order/ord_1");
    assert.equal(order.status, 200);
    assert.match(order.body, /Order ord_1/);
    assert.match(order.body, /\$41\.00/);
    assertNoExternalReferences(order.body);

    const product = await call(port, "/product/mug-red-classic");
    assert.match(product.body, /23 in stock/);

    const second = await post(port, "/checkout", {});
    assert.equal(second.status, 409);

    const missingOrder = await call(port, "/order/ord_2");
    assert.equal(missingOrder.status, 404);
  });
});

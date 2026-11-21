import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";

import type { Observation } from "@agent-gauntlet/contracts";

import {
  BrowserPolicyError,
  openBrowserSession,
  type BrowserSession,
} from "../src/browser/session.ts";

type Fixture = {
  origin: string;
  close(): Promise<void>;
};

const homePage = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Fixture Market</title></head>
<body>
  <header>
    <a href="/">Home</a>
    <a href="/cart" data-gauntlet-cart-items="0">Cart (0)</a>
  </header>
  <main>
    <h1>Fixture Market</h1>
    <form method="get" action="/">
      <label for="search">Search products</label>
      <input id="search" name="q" type="search">
      <button type="submit">Search</button>
    </form>
  </main>
</body>
</html>`;

const cartPage = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Your cart</title></head>
<body>
  <header>
    <a href="/">Home</a>
    <a href="/cart" data-gauntlet-cart-items="2">Cart (2)</a>
  </header>
  <main>
    <h1>Your cart</h1>
    <p role="status" data-gauntlet-notice>2 items added</p>
    <dl>
      <dt>Subtotal</dt><dd data-gauntlet-subtotal-cents="3600">$36.00</dd>
    </dl>
    <button type="button">Remove</button>
  </main>
</body>
</html>`;

async function startFixture(): Promise<Fixture> {
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const body = path === "/" ? homePage : path === "/cart" ? cartPage : null;
    if (body === null) {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }
    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    });
    response.end(body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function withFixture(
  run: (session: BrowserSession, fixture: Fixture) => Promise<void>,
): Promise<void> {
  const fixture = await startFixture();
  let session: BrowserSession | undefined;
  try {
    session = await openBrowserSession({ origin: fixture.origin });
    await run(session, fixture);
  } finally {
    await session?.close();
    await fixture.close();
  }
}

function elementNamed(observation: Observation, name: string) {
  const found = observation.elements.find((element) => element.name === name);
  assert.ok(found, `Expected an observed element named "${name}".`);
  return found;
}

async function waitFor(check: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail(`Timed out waiting for ${label}.`);
}

test("observes visible interactive elements and headings with refs", async () => {
  await withFixture(async (session) => {
    const observation = await session.observe();

    assert.equal(observation.schemaVersion, "gauntlet.observation.v1");
    assert.equal(observation.url, "/");
    assert.equal(observation.title, "Fixture Market");
    assert.deepEqual(observation.state, {
      cartItems: 0,
      subtotalCents: null,
      notice: null,
    });

    const heading = elementNamed(observation, "Fixture Market");
    assert.equal(heading.role, "heading");
    assert.equal(heading.level, 1);

    const search = elementNamed(observation, "Search products");
    assert.equal(search.role, "textbox");
    assert.equal(search.value, "");

    assert.equal(elementNamed(observation, "Search").role, "button");
    assert.equal(elementNamed(observation, "Home").role, "link");
    assert.equal(elementNamed(observation, "Cart (0)").role, "link");

    const refs = observation.elements.map((element) => element.ref);
    assert.equal(new Set(refs).size, refs.length);
    for (const ref of refs) assert.match(ref, /^e\d+$/);

    const attributes = await session.page.evaluate(() =>
      Array.from(document.querySelectorAll("[data-gauntlet-ref]")).map(
        (element) => element.getAttribute("data-gauntlet-ref"),
      ),
    );
    assert.deepEqual(attributes, refs);
  });
});

test("keeps refs stable across observations and strips stale refs", async () => {
  await withFixture(async (session) => {
    const first = await session.observe();
    const second = await session.observe();

    for (const name of ["Home", "Cart (0)", "Search products", "Search"]) {
      assert.equal(
        elementNamed(second, name).ref,
        elementNamed(first, name).ref,
        `Ref for "${name}" should stay stable.`,
      );
    }

    await session.page.evaluate(() => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Injected";
      document.body.append(button);
    });

    const third = await session.observe();
    assert.equal(
      elementNamed(third, "Injected").ref,
      `e${third.elements.length}`,
      "A newly appended control should receive the next ref.",
    );
    assert.equal(
      elementNamed(third, "Cart (0)").ref,
      elementNamed(first, "Cart (0)").ref,
    );

    const refs = await session.page.evaluate(() =>
      Array.from(document.querySelectorAll("[data-gauntlet-ref]")).map(
        (element) => element.getAttribute("data-gauntlet-ref"),
      ),
    );
    assert.equal(refs.length, third.elements.length);
    assert.equal(new Set(refs).size, refs.length);
  });
});

test("caps observations at 120 elements and reports truncation", async () => {
  await withFixture(async (session) => {
    await session.page.evaluate(() => {
      const main = document.querySelector("main");
      for (let index = 0; index < 130; index += 1) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = `Extra ${index}`;
        main?.append(button);
      }
    });

    const observation = await session.observe();
    assert.equal(observation.elements.length, 120);
    assert.equal(observation.truncated, true);
    assert.ok(observation.counts.interactiveTotal >= 134);
    assert.ok(observation.counts.interactiveShown <= 120);
    assert.ok(observation.text.length <= 1500);
    assert.ok(
      JSON.stringify(observation).length <= 20_000,
      "Observation should respect the 20,000 character payload cap.",
    );
  });
});

test("closes popups opened by the page", async () => {
  await withFixture(async (session) => {
    await session.page.evaluate(() => {
      window.open("/cart", "_blank");
    });

    await waitFor(
      () => session.events.some((event) => event.type === "popup.blocked"),
      "a popup.blocked event",
    );
    await waitFor(
      () => session.context.pages().length === 1,
      "the popup to close",
    );
    assert.equal(session.context.pages().length, 1);
  });
});

test("blocks off-origin requests and rejects off-origin navigation", async () => {
  await withFixture(async (session) => {
    await assert.rejects(
      session.goto("https://evil.example/"),
      BrowserPolicyError,
    );
    await assert.rejects(
      session.goto("//evil.example/"),
      BrowserPolicyError,
    );
    await assert.rejects(
      session.goto("/%2e%2e/secret"),
      BrowserPolicyError,
    );

    await session.page.evaluate(() => {
      const image = new Image();
      image.src = "https://evil.example/pixel";
      document.body.append(image);
    });
    await waitFor(
      () =>
        session.events.some(
          (event) =>
            event.type === "request.blocked" &&
            event.url.startsWith("https://evil.example/"),
        ),
      "an off-origin request to be blocked",
    );
    session.assertOnOrigin();

    const failure = await session.page
      .goto("https://evil.example/")
      .then(() => null)
      .catch((error: unknown) => error);
    assert.ok(failure instanceof Error);
    await waitFor(
      () =>
        session.events.filter(
          (event) =>
            event.type === "request.blocked" &&
            event.url.startsWith("https://evil.example/"),
        ).length >= 2,
      "the blocked top-level navigation",
    );

    await session.page
      .waitForURL("chrome-error://chromewebdata/", { timeout: 5000 })
      .catch(() => {});
    await session.goto("/");
    assert.equal(session.currentPath(), "/");
  });
});

test("reads cart state from instrumentation attributes", async () => {
  await withFixture(async (session) => {
    await session.goto("/cart");
    const observation = await session.observe();

    assert.equal(observation.url, "/cart");
    assert.deepEqual(observation.state, {
      cartItems: 2,
      subtotalCents: 3600,
      notice: "2 items added",
    });
  });
});

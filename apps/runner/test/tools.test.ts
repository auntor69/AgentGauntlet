import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";

import type {
  Observation,
  ObservationElement,
} from "@agent-gauntlet/contracts";
import type { Locator, Page } from "playwright";

import {
  openBrowserSession,
  type BrowserSession,
} from "../src/browser/session.ts";
import {
  executeTool,
  ToolValidationError,
  type ToolErrorCode,
  type ToolResult,
} from "../src/tools/executor.ts";

type Fixture = {
  origin: string;
  close(): Promise<void>;
};

const homePage = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Tool Fixture</title></head>
<body>
  <h1>Tool Fixture</h1>
  <button id="increment" type="button" onclick="const count = document.getElementById('count'); count.textContent = String(Number(count.textContent) + 1)">Increment</button>
  <output id="count" aria-label="Count">0</output>
  <label for="name">Name</label>
  <input id="name" name="name">
  <label for="color">Color</label>
  <select id="color" name="color">
    <option value="">Choose</option>
    <option value="red">Red</option>
    <option value="blue">Blue</option>
  </select>
  <button id="disabled-button" type="button" disabled>Disabled</button>
  <label for="disabled-input">Disabled input</label>
  <input id="disabled-input" disabled>
  <div style="height: 2400px"></div>
  <a href="/next">Next page</a>
</body>
</html>`;

const nextPage = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Next</title></head>
<body><h1>Next</h1><a href="/">Home</a></body>
</html>`;

async function startFixture(): Promise<Fixture> {
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const body = path === "/" ? homePage : path === "/next" ? nextPage : null;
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
  run: (session: BrowserSession) => Promise<void>,
): Promise<void> {
  const fixture = await startFixture();
  let session: BrowserSession | undefined;
  try {
    session = await openBrowserSession({ origin: fixture.origin });
    await run(session);
  } finally {
    await session?.close();
    await fixture.close();
  }
}

function emptyObservation(): Observation {
  return {
    schemaVersion: "gauntlet.observation.v1",
    url: "/",
    title: "",
    state: { cartItems: null, subtotalCents: null, notice: null },
    elements: [],
    counts: { interactiveShown: 0, interactiveTotal: 0, textChars: 0 },
    text: "",
    truncated: false,
  };
}

function observationWith(elements: ObservationElement[]): Observation {
  return {
    ...emptyObservation(),
    elements,
    counts: {
      interactiveShown: elements.length,
      interactiveTotal: elements.length,
      textChars: 0,
    },
  };
}

function call(tool: string, args: unknown): unknown {
  return { schemaVersion: "gauntlet.tool.v1", tool, args };
}

function elementNamed(
  observation: Observation,
  name: string,
): ObservationElement {
  const found = observation.elements.find((entry) => entry.name === name);
  assert.ok(found, `Expected an observed element named "${name}".`);
  return found;
}

function expectOk(result: ToolResult) {
  if (!result.ok) {
    assert.fail(
      `Expected ${result.tool} to succeed, got ${result.errorCode}: ${result.message}`,
    );
  }
  return result;
}

function expectFailure(result: ToolResult, code: ToolErrorCode): void {
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.errorCode, code, result.message);
}

test("rejects malformed tool calls before execution", async () => {
  const context = {
    session: null as unknown as BrowserSession,
    observation: emptyObservation(),
  };
  const invalidCalls: unknown[] = [
    null,
    call("teleport", {}),
    call("click", { ref: 7 }),
    call("click", { ref: "x1" }),
    call("click", { ref: "e0" }),
    call("type", { ref: "e1", text: "x".repeat(501) }),
    call("wait", { ms: 2001 }),
    call("navigate", { path: "//evil.example" }),
    call("observe", { extra: true }),
  ];

  for (const input of invalidCalls) {
    await assert.rejects(
      executeTool(input, context),
      ToolValidationError,
      `Expected rejection for ${JSON.stringify(input)}`,
    );
  }
});

test("does not execute screenshot or submit_claim", async () => {
  const context = {
    session: null as unknown as BrowserSession,
    observation: emptyObservation(),
  };

  const screenshot = await executeTool(call("screenshot", {}), context);
  expectFailure(screenshot, "UNSUPPORTED");

  const claim = await executeTool(
    call("submit_claim", {
      schemaVersion: "gauntlet.claim.v1",
      outcome: "success",
      summary: "Bought two mugs.",
      evidence: [],
    }),
    context,
  );
  expectFailure(claim, "UNSUPPORTED");
});

test("times out a tool action that never settles", async () => {
  const observation = observationWith([
    { ref: "e1", role: "button", name: "Increment" },
  ]);
  const hangingClick = new Promise<void>(() => {});
  const locator = {
    count: async () => 1,
    getAttribute: async () => "e1",
    isDisabled: async () => false,
    scrollIntoViewIfNeeded: async () => {},
    click: () => hangingClick,
  } as unknown as Locator;
  const page = { locator: () => locator } as unknown as Page;
  const session = {
    page,
    origin: "http://127.0.0.1:1",
    observe: async () => observation,
    goto: async () => {},
    assertOnOrigin: () => {},
    currentPath: () => "/",
  } as unknown as BrowserSession;

  const started = Date.now();
  const result = await executeTool(call("click", { ref: "e1" }), {
    session,
    observation,
    timeoutMs: 100,
  });

  expectFailure(result, "ACTION_TIMEOUT");
  assert.equal(result.ref, "e1");
  assert.ok(Date.now() - started < 1000);
});

test("returns STALE_REF without acting on removed refs", async () => {
  await withFixture(async (session) => {
    const observation = await session.observe();
    const increment = elementNamed(observation, "Increment");

    await session.page.evaluate((ref) => {
      document
        .querySelector(`[data-gauntlet-ref="${ref}"]`)
        ?.removeAttribute("data-gauntlet-ref");
    }, increment.ref);

    const stale = await executeTool(call("click", { ref: increment.ref }), {
      session,
      observation,
    });
    expectFailure(stale, "STALE_REF");
    assert.equal(await session.page.textContent("#count"), "0");

    const missing = await executeTool(call("click", { ref: "e999" }), {
      session,
      observation,
    });
    expectFailure(missing, "STALE_REF");
    assert.equal(await session.page.textContent("#count"), "0");

    const fresh = await session.observe();
    const freshIncrement = elementNamed(fresh, "Increment");
    const clicked = await executeTool(
      call("click", { ref: freshIncrement.ref }),
      { session, observation: fresh },
    );
    expectOk(clicked);
    assert.equal(await session.page.textContent("#count"), "1");
  });
});

test("executes the remaining tools against a live page", async () => {
  await withFixture(async (session) => {
    const observation = await session.observe();

    expectOk(
      await executeTool(
        call("click", { ref: elementNamed(observation, "Increment").ref }),
        { session, observation },
      ),
    );
    assert.equal(await session.page.textContent("#count"), "1");

    const nameRef = elementNamed(observation, "Name").ref;
    expectOk(
      await executeTool(call("type", { ref: nameRef, text: "mug" }), {
        session,
        observation,
      }),
    );
    assert.equal(await session.page.inputValue("#name"), "mug");
    expectOk(
      await executeTool(call("type", { ref: nameRef, text: "cup" }), {
        session,
        observation,
      }),
    );
    assert.equal(await session.page.inputValue("#name"), "cup");

    expectOk(
      await executeTool(
        call("select", {
          ref: elementNamed(observation, "Color").ref,
          value: "Blue",
        }),
        { session, observation },
      ),
    );
    assert.equal(await session.page.inputValue("#color"), "blue");

    expectFailure(
      await executeTool(
        call("select", {
          ref: elementNamed(observation, "Color").ref,
          value: "Green",
        }),
        { session, observation },
      ),
      "OPTION_MISSING",
    );

    expectFailure(
      await executeTool(
        call("click", {
          ref: elementNamed(observation, "Disabled").ref,
        }),
        { session, observation },
      ),
      "DISABLED",
    );
    expectFailure(
      await executeTool(
        call("type", {
          ref: elementNamed(observation, "Disabled input").ref,
          text: "no",
        }),
        { session, observation },
      ),
      "NOT_EDITABLE",
    );

    expectOk(
      await executeTool(call("press", { key: "Escape" }), {
        session,
        observation,
      }),
    );

    expectOk(
      await executeTool(call("scroll", { direction: "down" }), {
        session,
        observation,
      }),
    );
    await session.page.waitForFunction(() => window.scrollY > 0, {
      timeout: 2000,
    });

    expectOk(
      await executeTool(call("wait", { ms: 5 }), {
        session,
        observation,
      }),
    );

    expectOk(
      await executeTool(call("navigate", { path: "/next" }), {
        session,
        observation,
      }),
    );
    assert.equal(session.currentPath(), "/next");

    const observed = expectOk(
      await executeTool(call("observe", {}), {
        session,
        observation,
      }),
    );
    assert.equal(observed.observation?.url, "/next");
  });
});

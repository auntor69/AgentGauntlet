import assert from "node:assert/strict";
import { request, type IncomingHttpHeaders } from "node:http";
import test from "node:test";

import type { RunnerConfig } from "../src/config.ts";
import { createLogger } from "../src/logger.ts";
import { createRunnerServer } from "../src/server.ts";

const config: RunnerConfig = {
  dataDir: "./.gauntlet-test",
  port: 0,
  studioOrigin: "http://localhost:3000",
  logLevel: "error",
  providerConfigured: true,
};

const logger = createLogger({ level: "error", write: () => {} });

type RawResponse = {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
};

type RequestOptions = {
  method?: string;
  path?: string;
  host?: string;
  origin?: string;
};

async function withServer(run: (port: number) => Promise<void>): Promise<void> {
  const server = createRunnerServer({ config, logger, runnerVersion: "9.9.9" });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected the runner to bind a TCP address.");
  }

  try {
    await run(address.port);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

function fetchRaw(port: number, options: RequestOptions = {}): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        method: options.method ?? "GET",
        path: options.path ?? "/v1/health",
        agent: false,
        headers: {
          ...(options.host === undefined ? {} : { host: options.host }),
          ...(options.origin === undefined ? {} : { origin: options.origin }),
        },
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
    req.end();
  });
}

function errorCode(body: string): string {
  const parsed = JSON.parse(body) as { error: { code: string } };
  return parsed.error.code;
}

test("health reports liveness, versions and provider state", async () => {
  await withServer(async (port) => {
    const response = await fetchRaw(port);

    assert.equal(response.status, 200);
    assert.match(response.headers["content-type"] ?? "", /application\/json/);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.equal(response.headers["access-control-allow-origin"], undefined);
    assert.deepEqual(JSON.parse(response.body), {
      status: "ok",
      versions: { runner: "9.9.9", node: process.version },
      providerConfigured: true,
    });
  });
});

test("health accepts localhost and rejects foreign Host headers", async () => {
  await withServer(async (port) => {
    assert.equal((await fetchRaw(port, { host: `localhost:${port}` })).status, 200);

    for (const host of ["evil.example", `127.0.0.1:${port + 1}`]) {
      const response = await fetchRaw(port, { host });
      assert.equal(response.status, 403);
      assert.equal(errorCode(response.body), "HOST_NOT_ALLOWED");
      assert.equal(response.headers["access-control-allow-origin"], undefined);
    }
  });
});

test("mutating requests reject a foreign Origin", async () => {
  await withServer(async (port) => {
    const response = await fetchRaw(port, {
      method: "POST",
      origin: "http://evil.example",
    });

    assert.equal(response.status, 403);
    assert.equal(errorCode(response.body), "ORIGIN_NOT_ALLOWED");
  });
});

test("the studio Origin passes the origin check", async () => {
  await withServer(async (port) => {
    const response = await fetchRaw(port, {
      method: "POST",
      origin: "http://localhost:3000",
    });

    assert.equal(response.status, 405);
    assert.equal(response.headers.allow, "GET, HEAD");
  });
});

test("read-only routes ignore Origin and unknown routes are 404", async () => {
  await withServer(async (port) => {
    const health = await fetchRaw(port, { origin: "http://evil.example" });
    assert.equal(health.status, 200);

    const missing = await fetchRaw(port, { path: "/v1/nope" });
    assert.equal(missing.status, 404);
    assert.equal(errorCode(missing.body), "NOT_FOUND");
  });
});

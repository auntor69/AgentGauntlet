import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer as createNetServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import {
  marketStateSchema,
  type MarketState,
} from "@agent-gauntlet/contracts";

const MARKET_START_TIMEOUT_MS = 5000;
const MARKET_STOP_TIMEOUT_MS = 2000;
const HEALTH_POLL_MS = 50;
const MARKET_ENTRY = fileURLToPath(
  new URL("../../../market/src/index.ts", import.meta.url),
);

export type MarketHandle = {
  origin: string;
  token: string;
  state(): Promise<MarketState>;
  stop(): Promise<void>;
};

export async function startRunMarket(): Promise<MarketHandle> {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const token = randomBytes(32).toString("hex");
  const child = spawn(process.execPath, [MARKET_ENTRY], {
    env: {
      PATH: process.env.PATH ?? "",
      GAUNTLET_MARKET_PORT: String(port),
      GAUNTLET_MARKET_TOKEN: token,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stderr = "";
  child.stdout?.resume();
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr = `${stderr}${chunk.toString("utf8")}`.slice(-4000);
  });

  const headers = { "X-Gauntlet-Token": token };
  const deadline = Date.now() + MARKET_START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `Market exited before startup (${child.exitCode ?? child.signalCode}). ${stderr.trim()}`,
      );
    }
    try {
      const response = await fetch(`${origin}/__gauntlet/health`, {
        headers,
        signal: AbortSignal.timeout(500),
      });
      if (response.ok) {
        return {
          origin,
          token,
          state: () => readState(origin, headers),
          stop: () => stopChild(child),
        };
      }
    } catch {
      // The process may still be binding its port.
    }
    await delay(HEALTH_POLL_MS);
  }

  await stopChild(child);
  throw new Error(
    `Market did not become ready within ${MARKET_START_TIMEOUT_MS} ms. ${stderr.trim()}`,
  );
}

async function readState(
  origin: string,
  headers: Record<string, string>,
): Promise<MarketState> {
  const response = await fetch(`${origin}/__gauntlet/state`, {
    headers,
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    throw new Error(`Market state request failed with HTTP ${response.status}.`);
  }
  return marketStateSchema.parse((await response.json()) as unknown);
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([once(child, "exit"), delay(MARKET_STOP_TIMEOUT_MS)]);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
    await once(child, "exit");
  }
}

async function freePort(): Promise<number> {
  const server = createNetServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Could not allocate a market port.");
  }
  const port = address.port;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  return port;
}

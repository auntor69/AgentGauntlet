import { startMarketServer, type RunningMarket } from "./server.ts";

const DEFAULT_PORT = 4320;
const rawPort = process.env.GAUNTLET_MARKET_PORT ?? String(DEFAULT_PORT);

if (!/^\d+$/.test(rawPort) || Number(rawPort) < 1 || Number(rawPort) > 65535) {
  console.error(
    `GAUNTLET_MARKET_PORT must be an integer between 1 and 65535, received "${rawPort}".`,
  );
  process.exit(1);
}
const port = Number(rawPort);

const adminToken = process.env.GAUNTLET_MARKET_TOKEN?.trim();

let running: RunningMarket;
try {
  running = await startMarketServer(
    port,
    adminToken === undefined || adminToken.length === 0
      ? {}
      : { adminToken },
  );
} catch (error) {
  console.error(
    `[market] failed to start: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}

console.log(
  JSON.stringify({
    at: new Date().toISOString(),
    event: "market.started",
    url: running.url,
  }),
);

let stopping = false;

function shutdown(signal: NodeJS.Signals): void {
  if (stopping) return;
  stopping = true;
  console.log(
    JSON.stringify({
      at: new Date().toISOString(),
      event: "market.stopping",
      signal,
    }),
  );
  running.server.close((error) => {
    if (error) {
      console.error(`[market] failed to stop: ${error.message}`);
      process.exitCode = 1;
      return;
    }
    console.log(
      JSON.stringify({
        at: new Date().toISOString(),
        event: "market.stopped",
      }),
    );
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

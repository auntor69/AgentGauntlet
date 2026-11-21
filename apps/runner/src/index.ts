import { join } from "node:path";

import {
  loadConfig,
  readOrCreateRunnerToken,
  readRunnerVersion,
} from "./config.ts";
import { createLogger } from "./logger.ts";
import { startRunnerServer } from "./server.ts";

const config = loadConfig();
const token = readOrCreateRunnerToken(config.dataDir);
const logger = createLogger({
  level: config.logLevel,
  secrets: [token, process.env.DEEPSEEK_API_KEY ?? ""],
});
const runnerVersion = readRunnerVersion();
const { server, port, url } = await startRunnerServer({
  config,
  logger,
  runnerVersion,
});

logger.info("runner.started", {
  url,
  port,
  dataDir: config.dataDir,
  tokenPath: join(config.dataDir, "runner.token"),
  providerConfigured: config.providerConfigured,
  runnerVersion,
  nodeVersion: process.version,
});

let stopping = false;

function shutdown(signal: NodeJS.Signals): void {
  if (stopping) return;
  stopping = true;
  logger.info("runner.stopping", { signal });
  server.close((error) => {
    if (error) {
      logger.error("runner.stop_failed", { error });
      process.exitCode = 1;
      return;
    }
    logger.info("runner.stopped");
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

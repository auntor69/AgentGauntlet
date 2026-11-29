import { join } from "node:path";

import {
  loadConfig,
  readOrCreateRunnerToken,
  readRunnerVersion,
} from "./config.ts";
import { createLogger } from "./logger.ts";
import { RunService } from "./run/index.ts";
import { startRunnerServer } from "./server.ts";
import { openRunnerStore } from "./store/index.ts";

const config = loadConfig();
const token = readOrCreateRunnerToken(config.dataDir);
const deepseekApiKey = process.env.DEEPSEEK_API_KEY?.trim() ?? "";
const deepseekModel = process.env.DEEPSEEK_MODEL?.trim() ?? "";
const logger = createLogger({
  level: config.logLevel,
  secrets: [token, deepseekApiKey],
});
const runnerVersion = readRunnerVersion();
const store = openRunnerStore(config.dataDir);
const runs = new RunService({
  config,
  logger,
  store,
  runnerVersion,
  provider: {
    ...(deepseekApiKey.length === 0 ? {} : { apiKey: deepseekApiKey }),
    ...(deepseekModel.length === 0 ? {} : { model: deepseekModel }),
  },
});
const { server, port, url } = await startRunnerServer({
  config,
  logger,
  runnerVersion,
  token,
  runs,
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

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (stopping) return;
  stopping = true;
  logger.info("runner.stopping", { signal });

  const closed = new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  await runs.close();
  await closed;
  store.close();

  logger.info("runner.stopped");
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});
process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});

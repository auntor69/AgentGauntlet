import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { defineConfig } from "@playwright/test";

const studioPort = 3100;
const runnerPort = 4419;
// Playwright evaluates this file in each worker too, so only the first process
// creates the directory and the others reuse it. The verify step runs the CLI
// as a separate process and needs the same directory the runner writes to.
const dataDir =
  process.env.GAUNTLET_E2E_DATA_DIR ??
  mkdtempSync(join(tmpdir(), "gauntlet-studio-e2e-"));
process.env.GAUNTLET_E2E_DATA_DIR = dataDir;
const studioOrigin = `http://127.0.0.1:${String(studioPort)}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: {
    timeout: 30_000,
  },
  reporter: process.env.CI ? "line" : "list",
  use: {
    baseURL: studioOrigin,
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "node ../runner/src/index.ts",
      url: `http://127.0.0.1:${String(runnerPort)}/v1/health`,
      timeout: 60_000,
      reuseExistingServer: false,
      env: withInheritedEnv({
        GAUNTLET_DATA_DIR: dataDir,
        GAUNTLET_RUNNER_PORT: String(runnerPort),
        GAUNTLET_STUDIO_ORIGIN: studioOrigin,
        GAUNTLET_LOG_LEVEL: "debug",
      }),
    },
    {
      command: `npm run dev -- -H 127.0.0.1 -p ${String(studioPort)}`,
      url: studioOrigin,
      timeout: 120_000,
      reuseExistingServer: false,
      env: withInheritedEnv({
        GAUNTLET_DATA_DIR: dataDir,
        GAUNTLET_RUNNER_PORT: String(runnerPort),
        NEXT_TELEMETRY_DISABLED: "1",
      }),
    },
  ],
});

function withInheritedEnv(
  overrides: Record<string, string>,
): Record<string, string> {
  const inherited: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) inherited[key] = value;
  }
  return { ...inherited, ...overrides };
}

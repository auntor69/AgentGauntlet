import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

import type { RunnerConfig } from "../src/config.ts";
import { createLogger } from "../src/logger.ts";
import { RunService } from "../src/run/service.ts";
import { openRunnerStore } from "../src/store/index.ts";

const CANARY =
  process.env.GAUNTLET_SECRET_CANARY?.trim() ||
  "gauntlet-canary-7f4c2e91-do-not-log";
const STUDIO_DIR = fileURLToPath(new URL("../../studio/", import.meta.url));
const NEXT_BIN = fileURLToPath(
  new URL("../../../node_modules/next/dist/bin/next", import.meta.url),
);
const STUDIO_DIST_DIR = ".next-secret-scan";

test("a canary secret never reaches the database, artifacts, logs or studio build", async () => {
  assert.ok(CANARY.length >= 8, "The canary must be long enough to redact.");

  const dataDir = mkdtempSync(join(tmpdir(), "gauntlet-secret-hygiene-"));
  const buildDir = join(STUDIO_DIR, STUDIO_DIST_DIR);
  // Next rewrites this generated file to point at the configured distDir.
  const nextEnvPath = join(STUDIO_DIR, "next-env.d.ts");
  const nextEnv = readFileSync(nextEnvPath);
  const logLines: string[] = [];
  const store = openRunnerStore(dataDir);
  let storeClosed = false;
  const logger = createLogger({
    level: "debug",
    secrets: [CANARY],
    write: (line) => logLines.push(line),
  });
  const config: RunnerConfig = {
    dataDir,
    port: 0,
    studioOrigin: "http://localhost:3000",
    logLevel: "debug",
    providerConfigured: true,
  };
  const service = new RunService({
    config,
    logger,
    store,
    runnerVersion: "9.9.9",
    provider: { apiKey: CANARY },
  });

  try {
    // Exercise the redactor directly so the log scan is meaningful even when
    // the baseline executor never touches a credential.
    logger.error("secret.canary_probe", {
      apiKey: CANARY,
      nested: { value: `Bearer ${CANARY}` },
      message: `prefix ${CANARY} suffix`,
    });

    const created = service.create({
      schemaVersion: "gauntlet.run-request.v1",
      missionId: "market.shopper",
      agentId: "baseline",
    });
    const deadline = Date.now() + 60_000;
    while (!service.isTerminal(created.id)) {
      if (Date.now() > deadline) {
        assert.fail(`Run ${created.id} did not finish within 60 seconds.`);
      }
      await delay(50);
    }

    const finished = service.get(created.id);
    assert.ok(finished !== null, "The finished run is missing from the store.");
    assert.equal(finished.status, "COMPLETED_SUCCESS");
    await service.close();
    store.close();
    storeClosed = true;

    const leakedLogs = logLines.filter((line) => line.includes(CANARY));
    assert.deepEqual(leakedLogs, [], "The canary reached a log line.");

    const leakedData = findCanaryInTree(dataDir, CANARY);
    assert.deepEqual(
      leakedData,
      [],
      "The canary reached the SQLite database or a run artifact.",
    );
    assert.ok(
      existsSync(join(dataDir, "runs", created.id, "final-state.json")),
      "The representative run did not write final-state.json.",
    );
    assert.ok(
      existsSync(join(dataDir, "runs", created.id, "frames")),
      "The representative run did not write frames.",
    );
    assert.ok(
      existsSync(join(dataDir, "runs", created.id, "bundle.json")),
      "The representative run did not seal its bundle.",
    );

    buildStudio();
    const leakedBuild = findCanaryInTree(buildDir, CANARY);
    assert.deepEqual(leakedBuild, [], "The canary reached the studio bundle.");
  } finally {
    await service.close();
    if (!storeClosed) store.close();
    if (!readFileSync(nextEnvPath).equals(nextEnv)) {
      writeFileSync(nextEnvPath, nextEnv);
    }
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(buildDir, { recursive: true, force: true });
  }
});

function buildStudio(): void {
  rmSync(join(STUDIO_DIR, STUDIO_DIST_DIR), { recursive: true, force: true });
  const result = spawnSync(process.execPath, [NEXT_BIN, "build"], {
    cwd: STUDIO_DIR,
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      GAUNTLET_STUDIO_DIST_DIR: STUDIO_DIST_DIR,
      GAUNTLET_SECRET_CANARY: CANARY,
      DEEPSEEK_API_KEY: CANARY,
    },
    encoding: "utf8",
    timeout: 180_000,
  });
  assert.equal(
    result.status,
    0,
    `Studio build failed.\n${result.stdout}\n${result.stderr}`,
  );
  assert.ok(
    existsSync(join(STUDIO_DIR, STUDIO_DIST_DIR)),
    "The studio build did not create its output directory.",
  );
}

function findCanaryInTree(root: string, canary: string): string[] {
  const needle = Buffer.from(canary);
  const hits: string[] = [];

  function visit(directory: string): void {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(path);
      } else if (entry.isFile() && readFileSync(path).includes(needle)) {
        hits.push(relative(root, path) || entry.name);
      }
    }
  }

  visit(root);
  return hits.sort();
}

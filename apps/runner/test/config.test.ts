import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test, { type TestContext } from "node:test";

import {
  ConfigError,
  loadConfig,
  readOrCreateRunnerToken,
} from "../src/config.ts";

test("config uses the documented defaults", () => {
  const config = loadConfig({});

  assert.equal(config.dataDir, resolve("./.gauntlet"));
  assert.equal(config.port, 4319);
  assert.equal(config.studioOrigin, "http://localhost:3000");
  assert.equal(config.logLevel, "info");
  assert.equal(config.providerConfigured, false);
});

test("config reads overrides without retaining the provider key", () => {
  const config = loadConfig({
    GAUNTLET_DATA_DIR: "/tmp/gauntlet-data",
    GAUNTLET_RUNNER_PORT: "4400",
    GAUNTLET_STUDIO_ORIGIN: "http://localhost:3100/",
    GAUNTLET_LOG_LEVEL: "debug",
    DEEPSEEK_API_KEY: "sk-test-not-a-real-key",
  });

  assert.equal(config.dataDir, resolve("/tmp/gauntlet-data"));
  assert.equal(config.port, 4400);
  assert.equal(config.studioOrigin, "http://localhost:3100");
  assert.equal(config.logLevel, "debug");
  assert.equal(config.providerConfigured, true);
  assert.deepEqual(Object.keys(config).sort(), [
    "dataDir",
    "logLevel",
    "port",
    "providerConfigured",
    "studioOrigin",
  ]);
});

test("config rejects malformed ports, origins and log levels", () => {
  for (const port of ["zero", "0", "65536", "-1", "43.19"]) {
    assert.throws(() => loadConfig({ GAUNTLET_RUNNER_PORT: port }), ConfigError);
  }
  for (const origin of [
    "localhost:3000",
    "ftp://localhost:3000",
    "http://localhost:3000/api",
  ]) {
    assert.throws(
      () => loadConfig({ GAUNTLET_STUDIO_ORIGIN: origin }),
      ConfigError,
    );
  }
  assert.throws(() => loadConfig({ GAUNTLET_LOG_LEVEL: "verbose" }), ConfigError);
});

test("runner token is created 0600, reused, and repaired", (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), "gauntlet-runner-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));

  const tokenPath = join(dataDir, "runner.token");
  const token = readOrCreateRunnerToken(dataDir);

  assert.match(token, /^[0-9a-f]{64}$/);
  assertOwnerOnly(t, tokenPath);
  assert.equal(readOrCreateRunnerToken(dataDir), token);

  chmodSync(tokenPath, 0o644);
  assert.equal(readOrCreateRunnerToken(dataDir), token);
  assertOwnerOnly(t, tokenPath);
});

// Windows has no POSIX mode bits, so 0600 can only be verified on POSIX hosts.
function assertOwnerOnly(t: TestContext, tokenPath: string) {
  if (process.platform === "win32") {
    t.diagnostic("skipping 0600 mode assertion: Windows ignores POSIX modes");
    return;
  }
  assert.equal(statSync(tokenPath).mode & 0o777, 0o600);
}

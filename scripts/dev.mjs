#!/usr/bin/env node
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const runnerPort = process.env.GAUNTLET_RUNNER_PORT ?? "4319";
const studioPort = process.env.GAUNTLET_STUDIO_PORT ?? "3000";
const studioOrigin =
  process.env.GAUNTLET_STUDIO_ORIGIN ?? `http://127.0.0.1:${studioPort}`;
const dataDir = resolve(root, process.env.GAUNTLET_DATA_DIR ?? ".gauntlet");

const services = [
  {
    name: "runner",
    entry: "apps/runner/src/index.ts",
    url: `http://127.0.0.1:${runnerPort}/v1/health`,
    env: {
      GAUNTLET_STUDIO_ORIGIN: studioOrigin,
      GAUNTLET_DATA_DIR: dataDir,
    },
  },
  {
    name: "studio",
    entry: "node_modules/next/dist/bin/next",
    args: ["dev", "-H", "127.0.0.1", "-p", studioPort],
    cwd: resolve(root, "apps/studio"),
    url: `http://127.0.0.1:${studioPort}/`,
    env: {
      GAUNTLET_DATA_DIR: dataDir,
      GAUNTLET_RUNNER_PORT: runnerPort,
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
];

const children = new Map();
let remaining = services.length;
let shuttingDown = false;
let shutdownCode = 0;
let forceTimer;

for (const service of services) {
  const child = spawn(
    process.execPath,
    [resolve(root, service.entry), ...(service.args ?? [])],
    {
      cwd: service.cwd ?? root,
      env: { ...process.env, ...service.env },
      stdio: "inherit",
    },
  );
  children.set(service.name, child);

  let settled = false;
  const settle = () => {
    if (settled) return;
    settled = true;
    remaining -= 1;
  };

  child.on("error", (error) => {
    settle();
    console.error(`[dev] failed to start ${service.name}: ${error.message}`);
    shutdown(1);
  });

  child.on("exit", (code, signal) => {
    settle();
    if (shuttingDown) {
      exitWhenDone();
      return;
    }
    const reason = signal ?? `code ${code ?? 1}`;
    console.error(`[dev] ${service.name} exited (${reason}); stopping the stack.`);
    shutdown(code ?? 1);
  });
}

function shutdown(code) {
  if (shuttingDown) {
    if (code !== 0) shutdownCode = code;
    return;
  }
  shuttingDown = true;
  shutdownCode = code;
  console.log("[dev] stopping runner and studio...");

  for (const child of children.values()) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
    }
  }

  forceTimer = setTimeout(() => {
    for (const child of children.values()) {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
      }
    }
    process.exit(shutdownCode === 0 ? 1 : shutdownCode);
  }, 5000);

  exitWhenDone();
}

function exitWhenDone() {
  if (!shuttingDown || remaining > 0) return;
  clearTimeout(forceTimer);
  process.exitCode = shutdownCode;
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    console.log(`[dev] received ${signal}`);
    shutdown(0);
  });
}

console.log(`[dev] runner  ${services[0].url}`);
const studioUrl =
  studioPort === "0" ? "http://127.0.0.1:<free port>" : services[1].url;
console.log(`[dev] studio  ${studioUrl}`);

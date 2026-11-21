import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const DEFAULT_DATA_DIR = "./.gauntlet";
const DEFAULT_PORT = 4319;
const DEFAULT_STUDIO_ORIGIN = "http://localhost:3000";
const DEFAULT_LOG_LEVEL = "info";
const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;

export type LogLevel = (typeof LOG_LEVELS)[number];

export type RunnerConfig = {
  dataDir: string;
  port: number;
  studioOrigin: string;
  logLevel: LogLevel;
  providerConfigured: boolean;
};

export class ConfigError extends Error {
  readonly code = "INVALID_CONFIG";

  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): RunnerConfig {
  return {
    dataDir: resolve(nonEmpty(env.GAUNTLET_DATA_DIR) ?? DEFAULT_DATA_DIR),
    port: parsePort(nonEmpty(env.GAUNTLET_RUNNER_PORT)),
    studioOrigin: parseStudioOrigin(nonEmpty(env.GAUNTLET_STUDIO_ORIGIN)),
    logLevel: parseLogLevel(nonEmpty(env.GAUNTLET_LOG_LEVEL)),
    providerConfigured: nonEmpty(env.DEEPSEEK_API_KEY) !== undefined,
  };
}

export function readRunnerVersion(): string {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  if (
    typeof manifest === "object" &&
    manifest !== null &&
    "version" in manifest &&
    typeof manifest.version === "string" &&
    manifest.version.length > 0
  ) {
    return manifest.version;
  }
  throw new ConfigError("Runner package.json is missing a version.");
}

export function readOrCreateRunnerToken(dataDir: string): string {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const tokenPath = join(dataDir, "runner.token");

  try {
    return readRunnerToken(tokenPath);
  } catch (error) {
    if (!hasCode(error, "ENOENT")) throw error;
  }

  const token = randomBytes(TOKEN_BYTES).toString("hex");
  try {
    writeFileSync(tokenPath, `${token}\n`, {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx",
    });
    return token;
  } catch (error) {
    // A second runner starting at the same moment may have won the create race.
    if (hasCode(error, "EEXIST")) return readRunnerToken(tokenPath);
    throw error;
  }
}

function readRunnerToken(tokenPath: string): string {
  const token = readFileSync(tokenPath, "utf8").trim();
  if (!TOKEN_PATTERN.test(token)) {
    throw new ConfigError(
      `Runner token file ${tokenPath} is malformed. Delete it to regenerate.`,
    );
  }
  chmodSync(tokenPath, 0o600);
  return token;
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_PORT;
  if (!/^\d+$/.test(raw)) {
    throw new ConfigError(
      `GAUNTLET_RUNNER_PORT must be an integer between 1 and 65535, received "${raw}".`,
    );
  }
  const port = Number(raw);
  if (port < 1 || port > 65535) {
    throw new ConfigError(
      `GAUNTLET_RUNNER_PORT must be an integer between 1 and 65535, received "${raw}".`,
    );
  }
  return port;
}

function parseStudioOrigin(raw: string | undefined): string {
  const value = raw ?? DEFAULT_STUDIO_ORIGIN;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError(
      `GAUNTLET_STUDIO_ORIGIN must be an absolute http(s) URL, received "${value}".`,
    );
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ConfigError(
      `GAUNTLET_STUDIO_ORIGIN must use http or https, received "${value}".`,
    );
  }
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "") {
    throw new ConfigError(
      "GAUNTLET_STUDIO_ORIGIN must not include a path, query or fragment.",
    );
  }
  return url.origin;
}

function parseLogLevel(raw: string | undefined): LogLevel {
  if (raw === undefined) return DEFAULT_LOG_LEVEL;
  if ((LOG_LEVELS as readonly string[]).includes(raw)) return raw as LogLevel;
  throw new ConfigError(
    `GAUNTLET_LOG_LEVEL must be one of ${LOG_LEVELS.join(", ")}, received "${raw}".`,
  );
}

function nonEmpty(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

function hasCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

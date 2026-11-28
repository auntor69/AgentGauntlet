import { readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import {
  missionListSchema,
  runEventPageSchema,
  runListSchema,
  runSummarySchema,
  type MissionList,
  type RunEventPage,
  type RunList,
  type RunSummary,
} from "@agent-gauntlet/contracts";

const DEFAULT_RUNNER_PORT = 4319;
const REQUEST_TIMEOUT_MS = 5000;
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

export type RunnerHealth = {
  status: "ok";
  versions: {
    runner: string;
    node: string;
  };
  providerConfigured: boolean;
};

export class RunnerApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "RunnerApiError";
    this.status = status;
    this.code = code;
  }
}

export function runnerDataDir(): string {
  const root = repositoryRoot();
  const configured = process.env.GAUNTLET_DATA_DIR;
  return resolve(/* turbopackIgnore: true */ root, configured ?? ".gauntlet");
}

export function runnerBaseUrl(): string {
  const raw = process.env.GAUNTLET_RUNNER_PORT ?? String(DEFAULT_RUNNER_PORT);
  if (!/^\d+$/.test(raw)) {
    throw new RunnerApiError(
      500,
      "INVALID_RUNNER_CONFIG",
      `GAUNTLET_RUNNER_PORT must be an integer, received "${raw}".`,
    );
  }
  const port = Number(raw);
  if (port < 1 || port > 65535) {
    throw new RunnerApiError(
      500,
      "INVALID_RUNNER_CONFIG",
      `GAUNTLET_RUNNER_PORT must be between 1 and 65535, received "${raw}".`,
    );
  }
  return `http://127.0.0.1:${port}`;
}

export function readRunnerToken(): string {
  const path = join(runnerDataDir(), "runner.token");
  let token: string;
  try {
    token = readFileSync(path, "utf8").trim();
  } catch {
    throw new RunnerApiError(
      503,
      "RUNNER_TOKEN_MISSING",
      "The runner token is not available. Start the runner first.",
    );
  }
  if (!TOKEN_PATTERN.test(token)) {
    throw new RunnerApiError(
      503,
      "RUNNER_TOKEN_INVALID",
      "The runner token file is malformed. Restart the runner to regenerate it.",
    );
  }
  return token;
}

export async function getHealth(): Promise<RunnerHealth> {
  return requestJson("/v1/health", parseHealth);
}

export async function getMissions(): Promise<MissionList> {
  return requestJson("/v1/missions", (value) => missionListSchema.parse(value));
}

export async function getRunHistory(limit = 50): Promise<RunList> {
  return requestJson(
    `/v1/runs?limit=${String(limit)}`,
    (value) => runListSchema.parse(value),
  );
}

export async function getRun(id: string): Promise<RunSummary | null> {
  try {
    return await requestJson(
      `/v1/runs/${encodeURIComponent(id)}`,
      (value) => runSummarySchema.parse(value),
    );
  } catch (error) {
    if (error instanceof RunnerApiError && error.status === 404) return null;
    throw error;
  }
}

export async function getRunEvents(
  id: string,
  after = 0,
): Promise<RunEventPage> {
  return requestJson(
    `/v1/runs/${encodeURIComponent(id)}/events?after=${String(after)}`,
    (value) => runEventPageSchema.parse(value),
  );
}

async function requestJson<T>(
  path: string,
  parse: (value: unknown) => T,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${runnerBaseUrl()}${path}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new RunnerApiError(
      502,
      "RUNNER_UNAVAILABLE",
      "The runner is not reachable on its loopback port.",
    );
  }

  if (!response.ok) {
    const failure = await parseFailure(response);
    throw new RunnerApiError(response.status, failure.code, failure.message);
  }

  let body: unknown;
  try {
    body = (await response.json()) as unknown;
  } catch {
    throw new RunnerApiError(
      502,
      "INVALID_RUNNER_RESPONSE",
      "The runner returned a response that was not JSON.",
    );
  }

  try {
    return parse(body);
  } catch {
    throw new RunnerApiError(
      502,
      "INVALID_RUNNER_RESPONSE",
      "The runner returned a response that did not match its contract.",
    );
  }
}

async function parseFailure(
  response: Response,
): Promise<{ code: string; message: string }> {
  try {
    const body = (await response.json()) as unknown;
    if (
      typeof body === "object" &&
      body !== null &&
      "error" in body &&
      typeof body.error === "object" &&
      body.error !== null &&
      "code" in body.error &&
      "message" in body.error &&
      typeof body.error.code === "string" &&
      typeof body.error.message === "string"
    ) {
      return { code: body.error.code, message: body.error.message };
    }
  } catch {
    // Fall through to the HTTP status message.
  }
  return {
    code: `HTTP_${String(response.status)}`,
    message: `The runner returned HTTP ${String(response.status)}.`,
  };
}

function parseHealth(value: unknown): RunnerHealth {
  if (typeof value !== "object" || value === null) {
    throw new Error("Health response is not an object.");
  }
  const candidate = value as Record<string, unknown>;
  const versions = candidate.versions;
  if (
    candidate.status !== "ok" ||
    typeof candidate.providerConfigured !== "boolean" ||
    typeof versions !== "object" ||
    versions === null ||
    !("runner" in versions) ||
    !("node" in versions) ||
    typeof versions.runner !== "string" ||
    typeof versions.node !== "string"
  ) {
    throw new Error("Health response does not match the runner contract.");
  }
  return {
    status: "ok",
    versions: {
      runner: versions.runner,
      node: versions.node,
    },
    providerConfigured: candidate.providerConfigured,
  };
}

function repositoryRoot(): string {
  const cwd = process.cwd();
  if (basename(cwd) === "studio" && basename(dirname(cwd)) === "apps") {
    return resolve(cwd, "../..");
  }
  return cwd;
}

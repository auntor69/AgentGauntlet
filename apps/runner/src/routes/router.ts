import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";

import {
  createRunRequestSchema,
  type RunEvent,
} from "@agent-gauntlet/contracts";
import {
  listMissions,
  MissionNotFoundError,
} from "@agent-gauntlet/missions";

import type { RunnerConfig } from "../config.ts";
import type {
  CancelRunResult,
  RunService,
} from "../run/service.ts";
import {
  ProviderNotConfiguredError,
  QueueFullError,
} from "../run/service.ts";
import {
  HttpError,
  isJsonContentType,
  isReadMethod,
  readJsonBody,
  sendBuffer,
  sendError,
  sendJson,
} from "./http.ts";

const LOOPBACK_HOST = "127.0.0.1";
const SSE_HEARTBEAT_MS = 15_000;
const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-store",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
};

export type HealthResponse = {
  status: "ok";
  versions: {
    runner: string;
    node: string;
  };
  providerConfigured: boolean;
};

export type RequestContext = {
  config: RunnerConfig;
  runnerVersion: string;
  port: number;
  token: string;
  runs?: RunService;
};

export async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  context: RequestContext,
): Promise<void> {
  if (!isAllowedHost(request.headers.host, context.port)) {
    sendError(
      response,
      403,
      "HOST_NOT_ALLOWED",
      "Host header is not the runner loopback address.",
    );
    return;
  }

  if (
    !isReadMethod(request.method) &&
    !isStudioOrigin(request.headers.origin, context.config.studioOrigin)
  ) {
    sendError(
      response,
      403,
      "ORIGIN_NOT_ALLOWED",
      "Origin header is not the configured studio origin.",
    );
    return;
  }

  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const path = url.pathname;

  if (path === "/v1/health") {
    if (!isReadMethod(request.method)) {
      sendJson(
        response,
        405,
        { error: { code: "METHOD_NOT_ALLOWED", message: "Health is read-only." } },
        { Allow: "GET, HEAD" },
      );
      return;
    }
    sendJson(response, 200, health(context));
    return;
  }

  if (path === "/v1/missions") {
    if (!isReadMethod(request.method)) {
      sendJson(
        response,
        405,
        {
          error: {
            code: "METHOD_NOT_ALLOWED",
            message: "Missions are read-only.",
          },
        },
        { Allow: "GET, HEAD" },
      );
      return;
    }
    sendJson(response, 200, {
      schemaVersion: "gauntlet.mission-list.v1",
      missions: listMissions(),
    });
    return;
  }

  if (path === "/v1/runs") {
    await handleRunsRoot(request, response, url, context);
    return;
  }

  if (path.startsWith("/v1/runs/")) {
    await handleRunScoped(request, response, url, context);
    return;
  }

  sendError(response, 404, "NOT_FOUND", "Unknown route.");
}

function health(context: RequestContext): HealthResponse {
  return {
    status: "ok",
    versions: {
      runner: context.runnerVersion,
      node: process.version,
    },
    providerConfigured: context.config.providerConfigured,
  };
}

async function handleRunsRoot(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  context: RequestContext,
): Promise<void> {
  const runs = context.runs;
  if (runs === undefined) {
    sendError(response, 503, "RUN_API_DISABLED", "The run API is not enabled.");
    return;
  }

  const method = request.method ?? "GET";

  if (isReadMethod(method)) {
    const rawLimit = url.searchParams.get("limit");
    const limit = rawLimit === null ? 100 : parseLimit(rawLimit);
    if (limit === null) {
      sendError(response, 400, "INVALID_LIMIT", "limit must be an integer.");
      return;
    }
    sendJson(response, 200, {
      schemaVersion: "gauntlet.run-list.v1",
      runs: runs.list(limit),
    });
    return;
  }

  if (method !== "POST") {
    sendJson(
      response,
      405,
      { error: { code: "METHOD_NOT_ALLOWED", message: "Use GET or POST." } },
      { Allow: "GET, HEAD, POST" },
    );
    return;
  }

  if (!isAuthorized(request, context.token)) {
    sendError(
      response,
      401,
      "UNAUTHORIZED",
      "A valid X-Gauntlet-Token is required.",
    );
    return;
  }
  if (!isJsonContentType(request.headers["content-type"])) {
    sendError(
      response,
      415,
      "UNSUPPORTED_MEDIA_TYPE",
      "Mutating routes require application/json.",
    );
    return;
  }

  let body: unknown;
  try {
    body = await readJsonBody(request);
  } catch (error) {
    if (error instanceof HttpError) {
      sendError(response, error.status, error.code, error.message);
      return;
    }
    throw error;
  }

  const parsed = createRunRequestSchema.safeParse(body);
  if (!parsed.success) {
    sendError(
      response,
      400,
      "INVALID_BODY",
      "The body does not match gauntlet.run-request.v1.",
    );
    return;
  }

  try {
    const run = runs.create(parsed.data);
    sendJson(response, 202, run);
  } catch (error) {
    if (error instanceof MissionNotFoundError) {
      sendError(response, 400, "UNKNOWN_MISSION", error.message);
      return;
    }
    if (error instanceof ProviderNotConfiguredError) {
      sendError(response, 503, error.code, error.message);
      return;
    }
    if (error instanceof QueueFullError) {
      sendError(response, 429, error.code, error.message);
      return;
    }
    throw error;
  }
}

async function handleRunScoped(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  context: RequestContext,
): Promise<void> {
  const runs = context.runs;
  if (runs === undefined) {
    sendError(response, 503, "RUN_API_DISABLED", "The run API is not enabled.");
    return;
  }

  const segments = url.pathname
    .slice("/v1/runs/".length)
    .split("/")
    .filter((segment) => segment.length > 0);
  const id = segments[0];
  if (id === undefined) {
    sendError(response, 404, "NOT_FOUND", "Unknown route.");
    return;
  }

  if (segments.length === 1) {
    if (!isReadMethod(request.method)) {
      sendJson(
        response,
        405,
        { error: { code: "METHOD_NOT_ALLOWED", message: "Use GET." } },
        { Allow: "GET, HEAD" },
      );
      return;
    }
    const run = runs.get(id);
    if (run === null) {
      sendError(response, 404, "RUN_NOT_FOUND", "That run does not exist.");
      return;
    }
    sendJson(response, 200, run);
    return;
  }

  if (segments.length === 2 && segments[1] === "events") {
    if (!isReadMethod(request.method)) {
      sendJson(
        response,
        405,
        { error: { code: "METHOD_NOT_ALLOWED", message: "Use GET." } },
        { Allow: "GET, HEAD" },
      );
      return;
    }
    const after = parseAfter(url.searchParams.get("after"));
    if (after === null) {
      sendError(
        response,
        400,
        "INVALID_AFTER",
        "after must be a non-negative integer.",
      );
      return;
    }
    const page = runs.events(id, after);
    if (page === null) {
      sendError(response, 404, "RUN_NOT_FOUND", "That run does not exist.");
      return;
    }
    sendJson(response, 200, page);
    return;
  }

  if (segments.length === 2 && segments[1] === "stream") {
    if (!isReadMethod(request.method)) {
      sendJson(
        response,
        405,
        { error: { code: "METHOD_NOT_ALLOWED", message: "Use GET." } },
        { Allow: "GET, HEAD" },
      );
      return;
    }
    const after = parseAfter(url.searchParams.get("after"));
    if (after === null) {
      sendError(
        response,
        400,
        "INVALID_AFTER",
        "after must be a non-negative integer.",
      );
      return;
    }
    streamRun(request, response, runs, id, after);
    return;
  }

  if (segments.length === 3 && segments[1] === "frames") {
    if (!isReadMethod(request.method)) {
      sendJson(
        response,
        405,
        { error: { code: "METHOD_NOT_ALLOWED", message: "Use GET." } },
        { Allow: "GET, HEAD" },
      );
      return;
    }
    const seq = parseFrameSeq(segments[2]);
    if (seq === null) {
      sendError(
        response,
        400,
        "INVALID_FRAME_SEQ",
        "Frame seq must be a positive integer.",
      );
      return;
    }
    const path = runs.framePath(id, seq);
    if (path === null) {
      sendError(response, 404, "FRAME_NOT_FOUND", "That frame does not exist.");
      return;
    }
    sendBuffer(response, 200, readFileSync(path), "image/jpeg");
    return;
  }

  if (segments.length === 2 && segments[1] === "cancel") {
    if (request.method !== "POST") {
      sendJson(
        response,
        405,
        { error: { code: "METHOD_NOT_ALLOWED", message: "Use POST." } },
        { Allow: "POST" },
      );
      return;
    }
    if (!isAuthorized(request, context.token)) {
      sendError(
        response,
        401,
        "UNAUTHORIZED",
        "A valid X-Gauntlet-Token is required.",
      );
      return;
    }
    if (!isJsonContentType(request.headers["content-type"])) {
      sendError(
        response,
        415,
        "UNSUPPORTED_MEDIA_TYPE",
        "Mutating routes require application/json.",
      );
      return;
    }

    sendCancel(response, runs.cancel(id, "api"));
    return;
  }

  sendError(response, 404, "NOT_FOUND", "Unknown route.");
}

function sendCancel(
  response: ServerResponse,
  result: CancelRunResult,
): void {
  if (result.kind === "missing") {
    sendError(response, 404, "RUN_NOT_FOUND", "That run does not exist.");
    return;
  }
  if (result.kind === "not_cancellable") {
    sendError(
      response,
      409,
      "NOT_CANCELLABLE",
      "That run has already finished.",
    );
    return;
  }
  sendJson(response, 202, result.run);
}

function streamRun(
  request: IncomingMessage,
  response: ServerResponse,
  runs: RunService,
  id: string,
  after: number,
): void {
  let ready = false;
  const buffered: RunEvent[] = [];
  const unsubscribe = runs.subscribe(id, (event) => {
    if (!ready) {
      buffered.push(event);
      return;
    }
    send(event);
  });
  if (unsubscribe === null) {
    sendError(response, 404, "RUN_NOT_FOUND", "That run does not exist.");
    return;
  }

  const initial = runs.events(id, after);
  if (initial === null) {
    unsubscribe();
    sendError(response, 404, "RUN_NOT_FOUND", "That run does not exist.");
    return;
  }

  // A finished run emits no further terminal event. If the cursor is already
  // at or past it, replay is empty and the stream must close instead of idling.
  if (runs.isTerminal(id) && !initial.events.some(isTerminalEvent)) {
    unsubscribe();
    response.writeHead(200, SSE_HEADERS);
    response.end();
    return;
  }

  response.writeHead(200, SSE_HEADERS);
  response.flushHeaders();

  let lastSeq = after;
  let ended = false;
  let heartbeat: NodeJS.Timeout | null = null;

  const stop = (): void => {
    if (heartbeat !== null) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
    unsubscribe();
  };

  const finish = (): void => {
    if (ended) return;
    ended = true;
    stop();
    response.end();
  };

  const send = (event: RunEvent): void => {
    if (ended || event.seq <= lastSeq) return;
    lastSeq = event.seq;
    response.write(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`);
    if (isTerminalEvent(event)) finish();
  };

  for (const event of initial.events) send(event);
  if (!ended) {
    ready = true;
    for (const event of buffered) send(event);
  }

  if (ended) return;

  heartbeat = setInterval(() => {
    response.write(": keep-alive\n\n");
  }, SSE_HEARTBEAT_MS);
  heartbeat.unref();

  const cleanup = (): void => {
    ended = true;
    stop();
  };
  request.on("close", cleanup);
  response.on("close", cleanup);
}

function isTerminalEvent(event: RunEvent): boolean {
  return (
    event.type === "run.finished" ||
    event.type === "run.cancelled" ||
    event.type === "run.error"
  );
}

function parseAfter(value: string | null): number | null {
  if (value === null) return 0;
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function parseLimit(value: string | null): number | null {
  if (value === null) return null;
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function parseFrameSeq(value: string | undefined): number | null {
  if (value === undefined || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null;
}

function isAuthorized(
  request: IncomingMessage,
  token: string,
): boolean {
  const provided = request.headers["x-gauntlet-token"];
  if (typeof provided !== "string" || token.length === 0) return false;
  const left = Buffer.from(provided, "utf8");
  const right = Buffer.from(token, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

function isAllowedHost(host: string | undefined, port: number): boolean {
  return host === `${LOOPBACK_HOST}:${port}` || host === `localhost:${port}`;
}

function isStudioOrigin(
  origin: string | undefined,
  studioOrigin: string,
): boolean {
  return origin === undefined || origin === studioOrigin;
}

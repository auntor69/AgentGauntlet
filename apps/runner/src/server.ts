import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";

import type { RunnerConfig } from "./config.ts";
import type { Logger } from "./logger.ts";

const LOOPBACK_HOST = "127.0.0.1";

export type HealthResponse = {
  status: "ok";
  versions: {
    runner: string;
    node: string;
  };
  providerConfigured: boolean;
};

export type RunnerServerOptions = {
  config: RunnerConfig;
  logger: Logger;
  runnerVersion: string;
};

export type RunningRunner = {
  server: Server;
  port: number;
  url: string;
};

type RequestContext = {
  config: RunnerConfig;
  runnerVersion: string;
  port: number;
};

export function createRunnerServer(options: RunnerServerOptions): Server {
  const { config, logger, runnerVersion } = options;
  let boundPort = config.port;

  const server = createServer((request, response) => {
    const startedAt = process.hrtime.bigint();
    response.on("finish", () => {
      const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      logger.info("http.request", {
        method: request.method ?? "UNKNOWN",
        path: requestPath(request),
        status: response.statusCode,
        ms: Math.round(elapsedMs * 1000) / 1000,
      });
    });
    handleRequest(request, response, { config, runnerVersion, port: boundPort });
  });

  // The Host allowlist needs the real port when tests bind an ephemeral one.
  server.on("listening", () => {
    const address = server.address();
    if (typeof address === "object" && address !== null) {
      boundPort = address.port;
    }
  });

  return server;
}

export async function startRunnerServer(
  options: RunnerServerOptions,
): Promise<RunningRunner> {
  const server = createRunnerServer(options);
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      reject(error);
    };
    server.once("error", onError);
    server.listen(options.config.port, LOOPBACK_HOST, () => {
      server.off("error", onError);
      resolve();
    });
  });

  const address = server.address();
  if (typeof address !== "object" || address === null) {
    throw new Error("Runner server did not bind to a TCP port.");
  }
  return {
    server,
    port: address.port,
    url: `http://${LOOPBACK_HOST}:${address.port}`,
  };
}

function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  context: RequestContext,
): void {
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

  if (requestPath(request) === "/v1/health") {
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

function isAllowedHost(host: string | undefined, port: number): boolean {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

function isStudioOrigin(
  origin: string | undefined,
  studioOrigin: string,
): boolean {
  // Browsers attach Origin to cross-origin mutations, so a mismatch is a CSRF
  // attempt. Non-browser clients (CLI, studio proxy) omit it and authenticate
  // with the runner token on mutating routes.
  return origin === undefined || origin === studioOrigin;
}

function isReadMethod(method: string | undefined): boolean {
  return method === "GET" || method === "HEAD";
}

function requestPath(request: IncomingMessage): string {
  const url = request.url ?? "/";
  const queryStart = url.indexOf("?");
  return queryStart === -1 ? url : url.slice(0, queryStart);
}

function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    ...headers,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(payload);
}

function sendError(
  response: ServerResponse,
  status: number,
  code: string,
  message: string,
): void {
  sendJson(response, status, { error: { code, message } });
}

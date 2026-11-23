import {
  createServer,
  type Server,
  type ServerResponse,
} from "node:http";

import type { RunnerConfig } from "./config.ts";
import type { Logger } from "./logger.ts";
import type { RunService } from "./run/service.ts";
import { sendError } from "./routes/http.ts";
import { handleRequest, type HealthResponse } from "./routes/router.ts";

const LOOPBACK_HOST = "127.0.0.1";

export type { HealthResponse };

export type RunnerServerOptions = {
  config: RunnerConfig;
  logger: Logger;
  runnerVersion: string;
  token?: string;
  runs?: RunService;
};

export type RunningRunner = {
  server: Server;
  port: number;
  url: string;
};

export function createRunnerServer(options: RunnerServerOptions): Server {
  const { config, logger, runnerVersion, token = "", runs } = options;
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

    void handleRequest(request, response, {
      config,
      runnerVersion,
      port: boundPort,
      token,
      ...(runs === undefined ? {} : { runs }),
    }).catch((error: unknown) => {
      logger.error("http.request_failed", { error });
      if (response.headersSent) {
        response.end();
        return;
      }
      sendInternalError(response);
    });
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

function requestPath(request: { url?: string | undefined }): string {
  const url = request.url ?? "/";
  const queryStart = url.indexOf("?");
  return queryStart === -1 ? url : url.slice(0, queryStart);
}

function sendInternalError(response: ServerResponse): void {
  sendError(
    response,
    500,
    "INTERNAL_ERROR",
    "The runner could not process this request.",
  );
}

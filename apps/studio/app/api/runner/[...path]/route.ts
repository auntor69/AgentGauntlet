import type { NextRequest } from "next/server";

import {
  readRunnerToken,
  runnerBaseUrl,
  RunnerApiError,
} from "@/lib/runner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ path: string[] }>;
};

export async function GET(
  request: NextRequest,
  context: RouteContext,
): Promise<Response> {
  return proxy(request, await context.params);
}

export async function POST(
  request: NextRequest,
  context: RouteContext,
): Promise<Response> {
  return proxy(request, await context.params);
}

async function proxy(
  request: NextRequest,
  params: { path: string[] },
): Promise<Response> {
  const path = params.path;
  if (
    path.length === 0 ||
    path.some(
      (segment) =>
        segment.length === 0 || segment === "." || segment === "..",
    )
  ) {
    return jsonError(400, "INVALID_PATH", "Unknown runner route.");
  }

  if (request.method === "POST" && !isSameOrigin(request)) {
    return jsonError(
      403,
      "ORIGIN_NOT_ALLOWED",
      "Studio mutations require a same-origin request.",
    );
  }

  let target: string;
  let token: string | undefined;
  try {
    target = `${runnerBaseUrl()}/v1/${path
      .map(encodeURIComponent)
      .join("/")}${new URL(request.url).search}`;
    if (request.method === "POST") token = readRunnerToken();
  } catch (error) {
    return runnerError(error);
  }

  const headers = new Headers();
  headers.set("Accept", request.headers.get("accept") ?? "application/json");

  let body: string | null = null;
  if (request.method === "POST") {
    body = await request.text();
    if (body.length === 0) body = "{}";
    headers.set("Content-Type", "application/json");
    if (token !== undefined) headers.set("X-Gauntlet-Token", token);
  }

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body,
      cache: "no-store",
      signal: request.signal,
    });
  } catch {
    return jsonError(
      502,
      "RUNNER_UNAVAILABLE",
      "The runner is not reachable on its loopback port.",
    );
  }

  const responseHeaders = new Headers();
  for (const name of [
    "content-type",
    "cache-control",
    "x-content-type-options",
    "x-accel-buffering",
  ]) {
    const value = upstream.headers.get(name);
    if (value !== null) responseHeaders.set(name, value);
  }
  responseHeaders.set("Cache-Control", "no-store");

  return new Response(upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
  });
}

function isSameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) return false;
  if (origin === new URL(request.url).origin) return true;

  const host =
    firstHeaderValue(request.headers.get("x-forwarded-host")) ??
    firstHeaderValue(request.headers.get("host"));
  if (host === null) return false;
  const protocol =
    firstHeaderValue(request.headers.get("x-forwarded-proto")) ??
    new URL(request.url).protocol.replace(/:$/, "");
  return origin === `${protocol}://${host}`;
}

function firstHeaderValue(value: string | null): string | null {
  const first = value?.split(",")[0]?.trim();
  return first === undefined || first.length === 0 ? null : first;
}

function runnerError(error: unknown): Response {
  if (error instanceof RunnerApiError) {
    return jsonError(error.status, error.code, error.message);
  }
  return jsonError(
    502,
    "RUNNER_PROXY_ERROR",
    "The studio could not reach the runner.",
  );
}

function jsonError(
  status: number,
  code: string,
  message: string,
): Response {
  return Response.json(
    { error: { code, message } },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

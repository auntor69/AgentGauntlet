import {
  createServer,
  type ServerResponse,
} from "node:http";

const LOOPBACK_HOST = "127.0.0.1";
const DEFAULT_PORT = 3000;

const PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Agent Gauntlet Studio</title>
  </head>
  <body>
    <main>
      <h1>Agent Gauntlet Studio</h1>
      <p>The studio skeleton is running. The arena UI is not built yet.</p>
    </main>
  </body>
</html>
`;

const rawPort = process.env.PORT ?? String(DEFAULT_PORT);
if (!/^\d+$/.test(rawPort) || Number(rawPort) < 1 || Number(rawPort) > 65535) {
  console.error(
    `PORT must be an integer between 1 and 65535, received "${rawPort}".`,
  );
  process.exit(1);
}
const port = Number(rawPort);

const server = createServer((request, response) => {
  const path = (request.url ?? "/").split("?")[0];

  if (request.method !== "GET" && request.method !== "HEAD") {
    send(response, 405, "text/plain; charset=utf-8", "Method not allowed.\n", {
      Allow: "GET, HEAD",
    });
    return;
  }
  if (path !== "/") {
    send(response, 404, "text/plain; charset=utf-8", "Not found.\n");
    return;
  }
  send(response, 200, "text/html; charset=utf-8", PAGE);
});

server.on("error", (error) => {
  console.error(`[studio] server error: ${error.message}`);
  process.exit(1);
});

server.listen(port, LOOPBACK_HOST, () => {
  console.log(`[studio] listening on http://${LOOPBACK_HOST}:${port}`);
});

let stopping = false;

function shutdown(signal: NodeJS.Signals): void {
  if (stopping) return;
  stopping = true;
  console.log(`[studio] ${signal} received, stopping`);
  server.close((error) => {
    if (error) {
      console.error(`[studio] failed to stop: ${error.message}`);
      process.exitCode = 1;
    }
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

function send(
  response: ServerResponse,
  status: number,
  contentType: string,
  body: string,
  headers: Record<string, string> = {},
): void {
  response.writeHead(status, {
    ...headers,
    "Content-Type": contentType,
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(body);
}

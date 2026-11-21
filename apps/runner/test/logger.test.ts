import assert from "node:assert/strict";
import test from "node:test";

import { createLogger, redact } from "../src/logger.ts";

test("logger emits one JSON line with timestamp, level, event and fields", () => {
  const lines: string[] = [];
  const logger = createLogger({
    level: "info",
    write: (line) => lines.push(line),
    now: () => new Date("2026-11-21T00:00:00.000Z"),
  });

  logger.debug("ignored");
  logger.info("runner.started", { port: 4319 });

  assert.equal(lines.length, 1);
  assert.deepEqual(JSON.parse(lines[0] ?? ""), {
    port: 4319,
    at: "2026-11-21T00:00:00.000Z",
    level: "info",
    event: "runner.started",
  });
});

test("redaction covers secret fields, key-shaped values and exact secrets", () => {
  const secret = "canary-value-that-must-not-appear";
  const result = redact(
    {
      apiKey: "visible-otherwise",
      nested: {
        note: `key ${secret}`,
        header: "Bearer sk-live-abcdefghijkl",
      },
      inputTokens: 120,
    },
    [secret],
  );

  assert.deepEqual(result, {
    apiKey: "[REDACTED]",
    nested: {
      note: "key [REDACTED]",
      header: "Bearer [REDACTED]",
    },
    inputTokens: 120,
  });
});

test("redaction survives circular structures", () => {
  const value: Record<string, unknown> = { name: "loop" };
  value.self = value;

  assert.deepEqual(redact(value), { name: "loop", self: "[CIRCULAR]" });
});

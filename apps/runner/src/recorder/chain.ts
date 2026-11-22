import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { eventSchema, type RunEvent } from "@agent-gauntlet/contracts";

import { canonicalJson } from "./canonical.ts";
import { RecorderError } from "./errors.ts";

export type ChainVerification = {
  events: RunEvent[];
  eventCount: number;
  head: string | null;
};

export type BuildEventInput = {
  runId: string;
  seq: number;
  at: string;
  prev: string | null;
  type: string;
  payload: unknown;
};

const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;
const PLACEHOLDER_HASH = `sha256:${"0".repeat(64)}`;

export function buildEvent(input: BuildEventInput): RunEvent {
  const draft = {
    v: 1,
    seq: input.seq,
    runId: input.runId,
    at: input.at,
    type: input.type,
    payload: input.payload,
    prev: input.prev,
  };
  // The stored schema includes hash; validate the draft before hashing it.
  const unsigned = parseEvent(
    { ...draft, hash: PLACEHOLDER_HASH },
    input.seq,
    "INVALID_EVENT",
  );
  const hash = hashEvent(unsigned);
  return parseEvent({ ...draft, hash }, input.seq, "INVALID_EVENT");
}

export function hashEvent(event: RunEvent): string {
  const unsigned = {
    v: event.v,
    seq: event.seq,
    runId: event.runId,
    at: event.at,
    type: event.type,
    payload: event.payload,
    prev: event.prev,
  };
  const digest = createHash("sha256")
    .update(`${event.prev ?? ""}\n${canonicalJson(unsigned)}`, "utf8")
    .digest("hex");
  return `sha256:${digest}`;
}

export function verifyEventChain(
  values: readonly unknown[],
  expectedRunId?: string,
): ChainVerification {
  const events: RunEvent[] = [];
  let previousHash: string | null = null;
  let runId = expectedRunId;

  for (let index = 0; index < values.length; index += 1) {
    const seq = index + 1;
    const event = parseEvent(values[index], seq, "INVALID_CHAIN");

    if (event.seq !== seq) {
      throw new RecorderError(
        "INVALID_CHAIN",
        `Expected event seq ${seq}, found ${event.seq}.`,
      );
    }
    if (runId === undefined) {
      runId = event.runId;
    } else if (event.runId !== runId) {
      throw new RecorderError(
        "INVALID_CHAIN",
        `Event seq ${seq} belongs to run "${event.runId}", expected "${runId}".`,
      );
    }
    if (event.prev !== previousHash) {
      throw new RecorderError(
        "INVALID_CHAIN",
        `Event seq ${seq} does not link to the previous event hash.`,
      );
    }
    if (!HASH_PATTERN.test(event.hash)) {
      throw new RecorderError(
        "INVALID_CHAIN",
        `Event seq ${seq} has a malformed hash.`,
      );
    }

    const expectedHash = hashEvent(event);
    if (event.hash !== expectedHash) {
      throw new RecorderError(
        "INVALID_CHAIN",
        `Event seq ${seq} hash does not match its contents.`,
      );
    }

    events.push(event);
    previousHash = event.hash;
  }

  return { events, eventCount: events.length, head: previousHash };
}

export function readEventChain(
  path: string,
  expectedRunId?: string,
): ChainVerification {
  const text = readFileSync(path, "utf8");
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();

  const values: unknown[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined || line.trim().length === 0) {
      throw new RecorderError(
        "INVALID_CHAIN",
        `Event log line ${index + 1} is blank.`,
      );
    }
    try {
      values.push(JSON.parse(line) as unknown);
    } catch (error) {
      throw new RecorderError(
        "INVALID_CHAIN",
        `Event log line ${index + 1} is not valid JSON.`,
        { cause: error },
      );
    }
  }

  return verifyEventChain(values, expectedRunId);
}

function parseEvent(
  value: unknown,
  seq: number,
  code: "INVALID_EVENT" | "INVALID_CHAIN",
): RunEvent {
  const parsed = eventSchema.safeParse(value);
  if (!parsed.success) {
    const detail = parsed.error.issues[0]?.message ?? "unknown event shape";
    throw new RecorderError(
      code,
      `Event at seq ${seq} is invalid: ${detail}`,
    );
  }
  return parsed.data;
}

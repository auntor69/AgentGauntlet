import {
  chmodSync,
  closeSync,
  existsSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  writeSync,
} from "node:fs";
import { join, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import type { RunEvent } from "@agent-gauntlet/contracts";

import { insertArtifact, listArtifacts } from "../store/runs.ts";
import {
  normalizeArtifactRelPath,
  writeFileAtomic,
  type FileDigest,
} from "./atomic.ts";
import {
  buildEvent,
  readEventChain,
  type ChainVerification,
} from "./chain.ts";
import { RecorderError } from "./errors.ts";

export type ArtifactRecord = FileDigest & {
  kind: string;
  relPath: string;
};

export type RunRecorderOptions = {
  dataDir: string;
  runId: string;
  db?: DatabaseSync;
  now?: () => Date;
  onEvent?: (event: RunEvent) => void;
};

const RUN_ID_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,126}[A-Za-z0-9])?$/;
const KIND_PATTERN = /^[a-z][a-z0-9._-]{0,63}$/;
const MAX_FRAME_SEQ = 999_999;

export class RunRecorder {
  readonly runId: string;
  readonly runDir: string;
  readonly eventsPath: string;

  private readonly db: DatabaseSync | null;
  private readonly now: () => Date;
  private readonly onEvent: ((event: RunEvent) => void) | null;
  private readonly fd: number;
  private readonly chain: RunEvent[];
  private readonly registry: Map<string, ArtifactRecord>;
  private sequence: number;
  private head: string | null;
  private closed: boolean;

  constructor(
    runId: string,
    runDir: string,
    eventsPath: string,
    fd: number,
    db: DatabaseSync | null,
    now: () => Date,
    onEvent: ((event: RunEvent) => void) | null,
    chain: RunEvent[],
    registry: Map<string, ArtifactRecord>,
  ) {
    this.runId = runId;
    this.runDir = runDir;
    this.eventsPath = eventsPath;
    this.fd = fd;
    this.db = db;
    this.now = now;
    this.onEvent = onEvent;
    this.chain = chain;
    this.registry = registry;
    this.sequence = chain.length;
    this.head = chain.at(-1)?.hash ?? null;
    this.closed = false;
  }

  get events(): readonly RunEvent[] {
    return this.chain;
  }

  get artifacts(): readonly ArtifactRecord[] {
    return [...this.registry.values()].sort((left, right) =>
      left.relPath < right.relPath ? -1 : left.relPath > right.relPath ? 1 : 0,
    );
  }

  get eventCount(): number {
    return this.sequence;
  }

  get chainHead(): string | null {
    return this.head;
  }

  append(type: string, payload: unknown): RunEvent {
    this.assertOpen();
    const event = buildEvent({
      runId: this.runId,
      seq: this.sequence + 1,
      at: this.now().toISOString(),
      prev: this.head,
      type,
      payload,
    });
    const encoded = JSON.stringify(event);
    if (encoded === undefined) {
      throw new RecorderError(
        "INVALID_EVENT",
        "Event is not JSON serializable.",
      );
    }

    const previousBytes = fstatSync(this.fd).size;
    try {
      writeAll(this.fd, Buffer.from(`${encoded}\n`, "utf8"));
      fsyncSync(this.fd);
    } catch (error) {
      try {
        ftruncateSync(this.fd, previousBytes);
      } catch {
        // Preserve the original append error.
      }
      throw error;
    }

    this.chain.push(event);
    this.sequence = event.seq;
    this.head = event.hash;
    if (event.type === "artifact.written") {
      this.remember(event.payload);
    }
    this.onEvent?.(event);
    return event;
  }

  writeArtifact(
    kind: string,
    relPath: string,
    data: string | Uint8Array,
  ): ArtifactRecord {
    this.assertOpen();
    const safeKind = validateKind(kind);
    const normalized = normalizeArtifactRelPath(relPath);
    if (this.registry.has(normalized)) {
      throw new RecorderError(
        "ARTIFACT_CONFLICT",
        `Artifact "${normalized}" is already registered.`,
      );
    }

    const digest = writeFileAtomic(this.runDir, normalized, data);
    if (this.db !== null) {
      insertArtifact(this.db, {
        runId: this.runId,
        kind: safeKind,
        relPath: normalized,
        bytes: digest.bytes,
        sha256: digest.sha256,
      });
    }

    this.append("artifact.written", {
      kind: safeKind,
      relPath: normalized,
      bytes: digest.bytes,
      sha256: digest.sha256,
    });
    return { kind: safeKind, relPath: normalized, ...digest };
  }

  writeFrame(seq: number, jpeg: Uint8Array): ArtifactRecord {
    this.assertOpen();
    if (
      !Number.isInteger(seq) ||
      seq < 1 ||
      seq > MAX_FRAME_SEQ
    ) {
      throw new RecorderError(
        "INVALID_FRAME",
        `Frame seq must be an integer between 1 and ${MAX_FRAME_SEQ}.`,
      );
    }
    return this.writeArtifact(
      "frame",
      `frames/${String(seq).padStart(4, "0")}.jpg`,
      jpeg,
    );
  }

  verify(): ChainVerification {
    this.assertOpen();
    return readEventChain(this.eventsPath, this.runId);
  }

  close(): void {
    if (this.closed) return;
    closeSync(this.fd);
    this.closed = true;
  }

  private remember(payload: {
    kind: string;
    relPath: string;
    bytes: number;
    sha256: string;
  }): void {
    this.registry.set(payload.relPath, {
      kind: payload.kind,
      relPath: payload.relPath,
      bytes: payload.bytes,
      sha256: payload.sha256,
    });
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new RecorderError(
        "RECORDER_CLOSED",
        "The run recorder is closed.",
      );
    }
  }
}

export function openRunRecorder(options: RunRecorderOptions): RunRecorder {
  const runId = validateRunId(options.runId);
  const dataDir = resolve(options.dataDir);
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const canonicalDataDir = realpathSync(dataDir);

  const expectedRunDir = join(canonicalDataDir, "runs", runId);
  mkdirSync(expectedRunDir, { recursive: true, mode: 0o700 });
  const runDir = realpathSync(expectedRunDir);
  if (runDir !== expectedRunDir) {
    throw new RecorderError(
      "UNSAFE_PATH",
      `Run directory "${runId}" resolves outside its constructed path.`,
    );
  }

  const eventsPath = join(runDir, "events.jsonl");
  let verification: ChainVerification;
  if (existsSync(eventsPath)) {
    const stats = lstatSync(eventsPath);
    if (stats.isSymbolicLink() || !stats.isFile()) {
      throw new RecorderError(
        "UNSAFE_PATH",
        "The event log is not a regular file.",
      );
    }
    verification = readEventChain(eventsPath, runId);
  } else {
    const created = openSync(eventsPath, "wx", 0o600);
    closeSync(created);
    verification = { events: [], eventCount: 0, head: null };
  }

  const fd = openSync(eventsPath, "a", 0o600);
  chmodSync(eventsPath, 0o600);

  const registry = new Map<string, ArtifactRecord>();
  for (const event of verification.events) {
    if (event.type === "artifact.written") {
      registry.set(event.payload.relPath, {
        kind: event.payload.kind,
        relPath: event.payload.relPath,
        bytes: event.payload.bytes,
        sha256: event.payload.sha256,
      });
    }
  }

  if (options.db !== undefined) {
    for (const artifact of listArtifacts(options.db, runId)) {
      const relPath = normalizeArtifactRelPath(artifact.relPath);
      registry.set(relPath, {
        kind: artifact.kind,
        relPath,
        bytes: artifact.bytes,
        sha256: artifact.sha256,
      });
    }
  }

  return new RunRecorder(
    runId,
    runDir,
    eventsPath,
    fd,
    options.db ?? null,
    options.now ?? (() => new Date()),
    options.onEvent ?? null,
    verification.events,
    registry,
  );
}

function validateRunId(value: string): string {
  if (!RUN_ID_PATTERN.test(value)) {
    throw new RecorderError(
      "INVALID_RUN_ID",
      `Run id "${value}" is not a safe directory name.`,
    );
  }
  return value;
}

function validateKind(value: string): string {
  if (!KIND_PATTERN.test(value)) {
    throw new RecorderError(
      "INVALID_ARTIFACT",
      `Artifact kind "${value}" is not a lowercase registry name.`,
    );
  }
  return value;
}

function writeAll(fd: number, buffer: Buffer): void {
  let offset = 0;
  while (offset < buffer.length) {
    const written = writeSync(fd, buffer, offset, buffer.length - offset);
    if (written <= 0) {
      throw new Error("Event append made no progress.");
    }
    offset += written;
  }
}

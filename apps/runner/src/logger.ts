import type { LogLevel } from "./config.ts";

export type LogFields = Record<string, unknown>;

export type Logger = {
  readonly level: LogLevel;
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
};

export type LoggerOptions = {
  level: LogLevel;
  secrets?: readonly string[];
  write?: (line: string) => void;
  now?: () => Date;
};

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const REDACTED = "[REDACTED]";
const MAX_DEPTH = 8;
const MIN_SECRET_LENGTH = 8;
const SECRET_KEY =
  /(api[-_]?key|authorization|cookie|password|secret|access[-_]?token|refresh[-_]?token)/i;
const SECRET_VALUE = /sk-[A-Za-z0-9_-]{8,}/g;

export function createLogger(options: LoggerOptions): Logger {
  const write =
    options.write ??
    ((line: string) => {
      process.stdout.write(`${line}\n`);
    });
  const now = options.now ?? (() => new Date());

  function emit(
    level: LogLevel,
    event: string,
    fields: LogFields | undefined,
  ): void {
    if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[options.level]) return;
    const redacted = redact(fields ?? {}, options.secrets ?? []) as LogFields;
    const entry = {
      ...redacted,
      at: now().toISOString(),
      level,
      event,
    };
    write(JSON.stringify(entry));
  }

  return {
    level: options.level,
    debug: (event, fields) => emit("debug", event, fields),
    info: (event, fields) => emit("info", event, fields),
    warn: (event, fields) => emit("warn", event, fields),
    error: (event, fields) => emit("error", event, fields),
  };
}

// Short values are ignored so an accidentally tiny canary cannot blank every log line.
export function redact(
  value: unknown,
  secrets: readonly string[] = [],
): unknown {
  return redactValue(
    value,
    secrets.filter((secret) => secret.length >= MIN_SECRET_LENGTH),
    new WeakSet<object>(),
    0,
  );
}

function redactValue(
  value: unknown,
  secrets: readonly string[],
  seen: WeakSet<object>,
  depth: number,
): unknown {
  if (typeof value === "string") return redactString(value, secrets);
  if (value === null || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (value === undefined) return null;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "function" || typeof value === "symbol") {
    return "[UNSERIALIZABLE]";
  }
  if (typeof value !== "object") return String(value);
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    return { name: value.name, message: redactString(value.message, secrets) };
  }
  if (depth >= MAX_DEPTH) return "[TRUNCATED]";
  if (seen.has(value)) return "[CIRCULAR]";

  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((entry) =>
      redactValue(entry, secrets, seen, depth + 1),
    );
  }

  const result: LogFields = {};
  for (const [key, entry] of Object.entries(value)) {
    result[key] = SECRET_KEY.test(key)
      ? REDACTED
      : redactValue(entry, secrets, seen, depth + 1);
  }
  return result;
}

function redactString(value: string, secrets: readonly string[]): string {
  let result = value.replace(SECRET_VALUE, REDACTED);
  for (const secret of secrets) {
    if (result.includes(secret)) result = result.split(secret).join(REDACTED);
  }
  return result;
}

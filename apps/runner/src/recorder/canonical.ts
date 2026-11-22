export class CanonicalJsonError extends TypeError {
  constructor(message: string) {
    super(message);
    this.name = "CanonicalJsonError";
  }
}

// Event hashes must not vary with object insertion order or whitespace.
export function canonicalJson(value: unknown): string {
  return writeCanonical(value, new WeakSet<object>());
}

function writeCanonical(value: unknown, seen: WeakSet<object>): string {
  if (value === null) return "null";

  switch (typeof value) {
    case "string":
      return encodeString(value);
    case "number": {
      if (!Number.isFinite(value)) {
        throw new CanonicalJsonError(
          "Cannot canonicalize a non-finite number.",
        );
      }
      const encoded = JSON.stringify(value);
      if (encoded === undefined) {
        throw new CanonicalJsonError("Cannot canonicalize a number.");
      }
      return encoded;
    }
    case "boolean":
      return value ? "true" : "false";
    case "object":
      return writeObject(value, seen);
    default:
      throw new CanonicalJsonError(
        `Cannot canonicalize a ${typeof value} value.`,
      );
  }
}

function writeObject(value: object, seen: WeakSet<object>): string {
  if (seen.has(value)) {
    throw new CanonicalJsonError(
      "Cannot canonicalize a circular structure.",
    );
  }
  seen.add(value);

  try {
    if (Array.isArray(value)) {
      const entries: string[] = [];
      for (let index = 0; index < value.length; index += 1) {
        if (!(index in value)) {
          throw new CanonicalJsonError("Cannot canonicalize a sparse array.");
        }
        entries.push(writeCanonical(value[index], seen));
      }
      return `[${entries.join(",")}]`;
    }

    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new CanonicalJsonError("Expected a plain object.");
    }

    const record = value as Record<string, unknown>;
    const fields = Object.keys(record)
      .sort()
      .map(
        (key) =>
          `${encodeString(key)}:${writeCanonical(record[key], seen)}`,
      );
    return `{${fields.join(",")}}`;
  } finally {
    seen.delete(value);
  }
}

function encodeString(value: string): string {
  const encoded = JSON.stringify(value);
  if (encoded === undefined) {
    throw new CanonicalJsonError("Cannot canonicalize a string.");
  }
  return encoded;
}

import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { safeRelPathSchema } from "@agent-gauntlet/contracts";

import { RecorderError } from "./errors.ts";

export type FileDigest = {
  bytes: number;
  sha256: string;
};

export function normalizeArtifactRelPath(relPath: string): string {
  const parsed = safeRelPathSchema.safeParse(relPath);
  if (!parsed.success) {
    throw new RecorderError(
      "UNSAFE_PATH",
      `Artifact path "${relPath}" is not a safe relative path.`,
    );
  }

  const value = parsed.data;
  if (value.includes("\0") || /^[A-Za-z]:/.test(value)) {
    throw new RecorderError(
      "UNSAFE_PATH",
      `Artifact path "${relPath}" is not a safe relative path.`,
    );
  }

  const segments = value.split("/");
  if (
    segments.some(
      (segment) =>
        segment.length === 0 || segment === "." || segment === "..",
    )
  ) {
    throw new RecorderError(
      "UNSAFE_PATH",
      `Artifact path "${relPath}" is not a safe relative path.`,
    );
  }

  return value;
}

export function resolveArtifactPath(rootDir: string, relPath: string): string {
  const normalized = normalizeArtifactRelPath(relPath);
  const root = resolve(rootDir);
  const target = resolve(root, normalized);
  const fromRoot = relative(root, target);
  if (
    target === root ||
    fromRoot === "" ||
    fromRoot.startsWith(`..${sep}`) ||
    fromRoot === ".." ||
    isAbsolute(fromRoot)
  ) {
    throw new RecorderError(
      "UNSAFE_PATH",
      `Artifact path "${relPath}" escapes the run directory.`,
    );
  }
  return target;
}

export function writeFileAtomic(
  rootDir: string,
  relPath: string,
  data: string | Uint8Array,
): FileDigest {
  const normalized = normalizeArtifactRelPath(relPath);
  const root = prepareRoot(rootDir);
  assertSafeChain(root, normalized);

  const target = resolveArtifactPath(root, normalized);
  const parent = dirname(target);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  assertSafeChain(root, normalized);

  const buffer =
    typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data);
  const sha256 = `sha256:${createHash("sha256").update(buffer).digest("hex")}`;
  const temporary = join(
    parent,
    `.${basename(target)}.${randomUUID()}.tmp`,
  );

  let fd: number | undefined;
  try {
    fd = openSync(temporary, "wx", 0o600);
    writeAll(fd, buffer);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(temporary, target);
    return { bytes: buffer.byteLength, sha256 };
  } catch (error) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Preserve the original write error.
      }
    }
    try {
      unlinkSync(temporary);
    } catch {
      // The temporary file may not have been created or renamed.
    }
    throw error;
  }
}

function prepareRoot(rootDir: string): string {
  const resolved = resolve(rootDir);
  mkdirSync(resolved, { recursive: true, mode: 0o700 });
  return realpathSync(resolved);
}

function assertSafeChain(root: string, relPath: string): void {
  const segments = relPath.split("/");
  let current = root;

  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (segment === undefined) {
      throw new RecorderError("UNSAFE_PATH", "Artifact path is malformed.");
    }
    current = join(current, segment);

    let stats;
    try {
      stats = lstatSync(current);
    } catch (error) {
      if (hasCode(error, "ENOENT")) return;
      throw error;
    }

    if (stats.isSymbolicLink()) {
      throw new RecorderError(
        "UNSAFE_PATH",
        `Artifact path "${relPath}" crosses a symbolic link.`,
      );
    }

    const last = index === segments.length - 1;
    if (!last && !stats.isDirectory()) {
      throw new RecorderError(
        "UNSAFE_PATH",
        `Artifact path "${relPath}" crosses a non-directory entry.`,
      );
    }
    if (last && !stats.isFile()) {
      throw new RecorderError(
        "UNSAFE_PATH",
        `Artifact path "${relPath}" is not a regular file.`,
      );
    }
  }
}

function writeAll(fd: number, buffer: Buffer): void {
  let offset = 0;
  while (offset < buffer.length) {
    const written = writeSync(fd, buffer, offset, buffer.length - offset);
    if (written <= 0) {
      throw new Error("Artifact write made no progress.");
    }
    offset += written;
  }
}

function hasCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

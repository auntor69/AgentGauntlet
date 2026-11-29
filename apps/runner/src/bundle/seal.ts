import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  bundleSchema,
  type ArtifactRef,
  type RunBundle,
} from "@agent-gauntlet/contracts";

import { canonicalJson } from "../recorder/canonical.ts";
import { resolveArtifactPath, writeFileAtomic } from "../recorder/atomic.ts";
import { BundleError } from "./errors.ts";

export const BUNDLE_FILE = "bundle.json";

export type BundleSealInput = {
  runDir: string;
  runId: string;
  missionHash: string;
  evaluatorVersion: string;
  eventCount: number;
  chainHead: string | null;
};

export type SealedBundle = {
  bundle: RunBundle;
  bundleHash: string;
  relPath: string;
};

// The bundle lists every regular file in the run directory except itself, so a
// tampered frame, event log or evaluation shows up as a hash or file-set
// mismatch. Dot entries are excluded: the recorder only writes them while an
// atomic write is in flight.
export function listBundleFiles(runDir: string): string[] {
  const files: string[] = [];

  const walk = (dir: string, prefix: string): void => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const relPath = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (prefix === "" && entry.name === BUNDLE_FILE) continue;
      if (entry.isSymbolicLink()) {
        throw new BundleError(
          "BUNDLE_INVALID",
          `Run directory contains a symbolic link at "${relPath}".`,
        );
      }
      if (entry.isDirectory()) {
        walk(join(dir, entry.name), relPath);
        continue;
      }
      if (!entry.isFile()) {
        throw new BundleError(
          "BUNDLE_INVALID",
          `Run directory entry "${relPath}" is not a regular file.`,
        );
      }
      files.push(relPath);
    }
  };

  const stats = lstatSync(runDir);
  if (!stats.isDirectory()) {
    throw new BundleError("BUNDLE_INVALID", "The run directory is missing.");
  }
  walk(runDir, "");
  return files;
}

export function hashFile(target: string): ArtifactRef["sha256"] {
  return `sha256:${createHash("sha256").update(readFileSync(target)).digest("hex")}`;
}

export function hashBundle(bundle: RunBundle): string {
  return `sha256:${createHash("sha256")
    .update(canonicalJson(bundle), "utf8")
    .digest("hex")}`;
}

export function sealBundle(input: BundleSealInput): SealedBundle {
  if (input.chainHead === null) {
    throw new BundleError(
      "BUNDLE_SEAL_FAILED",
      "A run without recorded events cannot be sealed.",
    );
  }

  const artifacts = listBundleFiles(input.runDir)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((relPath): ArtifactRef => {
      const target = resolveArtifactPath(input.runDir, relPath);
      const bytes = readFileSync(target).byteLength;
      return { relPath, bytes, sha256: hashFile(target) };
    });

  const bundle = bundleSchema.parse({
    schemaVersion: "gauntlet.bundle.v1",
    runId: input.runId,
    missionHash: input.missionHash,
    evaluatorVersion: input.evaluatorVersion,
    eventCount: input.eventCount,
    chainHead: input.chainHead,
    artifacts,
  });

  writeFileAtomic(
    input.runDir,
    BUNDLE_FILE,
    `${JSON.stringify(bundle, null, 2)}\n`,
  );

  return { bundle, bundleHash: hashBundle(bundle), relPath: BUNDLE_FILE };
}

export function readBundle(runDir: string): RunBundle {
  const path = join(runDir, BUNDLE_FILE);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    throw new BundleError("BUNDLE_UNSEALED", "The run bundle is missing.", {
      cause: error,
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new BundleError("BUNDLE_INVALID", "The run bundle is not valid JSON.", {
      cause: error,
    });
  }

  const result = bundleSchema.safeParse(parsed);
  if (!result.success) {
    throw new BundleError(
      "BUNDLE_INVALID",
      "The run bundle does not match the bundle schema.",
      { cause: result.error },
    );
  }
  return result.data;
}

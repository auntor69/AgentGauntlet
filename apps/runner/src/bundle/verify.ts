import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  claimSchema,
  marketStateSchema,
  missionSchema,
  type RunBundle,
} from "@agent-gauntlet/contracts";

import { evaluate } from "../evaluator/index.ts";
import { readEventChain } from "../recorder/chain.ts";
import { resolveArtifactPath } from "../recorder/atomic.ts";
import { hashBundle, hashFile, listBundleFiles, readBundle } from "./seal.ts";

export type BundleVerificationState = "verified" | "mismatch" | "corrupt";

export type BundleProblem = {
  code: string;
  path?: string;
  detail: string;
};

export type ScoreComparison = {
  storedStatus: string;
  storedScore: number;
  computedStatus: string;
  computedScore: number;
};

export type BundleVerification = {
  state: BundleVerificationState;
  runId: string | null;
  bundleHash: string | null;
  eventCount: number | null;
  chainHead: string | null;
  artifacts: number;
  score: ScoreComparison | null;
  problems: BundleProblem[];
};

const RESCORE_INPUTS = ["manifest.json", "final-state.json", "evaluation.json"];

function corrupt(
  partial: Omit<BundleVerification, "state" | "problems">,
  problems: BundleProblem[],
): BundleVerification {
  return { ...partial, state: "corrupt", problems };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function readJson(runDir: string, relPath: string): unknown {
  const target = resolveArtifactPath(runDir, relPath);
  return JSON.parse(readFileSync(target, "utf8"));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

// Verification order follows docs/EVALUATION.md §9: recompute the event chain,
// check every artifact hash in bundle.json, then re-score offline and compare.
export function verifyBundle(runDir: string): BundleVerification {
  let bundle: RunBundle;
  try {
    bundle = readBundle(runDir);
  } catch (error) {
    return corrupt(
      {
        runId: null,
        bundleHash: null,
        eventCount: null,
        chainHead: null,
        artifacts: 0,
        score: null,
      },
      [{ code: "BUNDLE_INVALID", detail: message(error) }],
    );
  }

  const base = {
    runId: bundle.runId,
    bundleHash: hashBundle(bundle),
    eventCount: bundle.eventCount,
    chainHead: bundle.chainHead,
    artifacts: bundle.artifacts.length,
    score: null,
  };
  const problems: BundleProblem[] = [];

  let events: ReturnType<typeof readEventChain> | null = null;
  try {
    events = readEventChain(join(runDir, "events.jsonl"), bundle.runId);
  } catch (error) {
    problems.push({ code: "EVENT_CHAIN_INVALID", detail: message(error) });
  }
  if (events !== null) {
    if (events.eventCount !== bundle.eventCount) {
      problems.push({
        code: "EVENT_COUNT_MISMATCH",
        path: "events.jsonl",
        detail: `Bundle records ${bundle.eventCount} events, the chain has ${events.eventCount}.`,
      });
    }
    if (events.head !== bundle.chainHead) {
      problems.push({
        code: "CHAIN_HEAD_MISMATCH",
        path: "events.jsonl",
        detail: "The chain head does not match the sealed bundle.",
      });
    }
  }

  let files: string[] = [];
  try {
    files = listBundleFiles(runDir);
  } catch (error) {
    problems.push({ code: "RUN_DIR_INVALID", detail: message(error) });
  }
  const listed = new Set(bundle.artifacts.map((artifact) => artifact.relPath));
  for (const file of files) {
    if (!listed.has(file)) {
      problems.push({
        code: "ARTIFACT_UNLISTED",
        path: file,
        detail: "The run directory contains a file that the bundle does not list.",
      });
    }
  }

  for (const artifact of bundle.artifacts) {
    const target = resolveArtifactPath(runDir, artifact.relPath);
    try {
      const bytes = readFileSync(target).byteLength;
      if (bytes !== artifact.bytes) {
        problems.push({
          code: "ARTIFACT_SIZE_MISMATCH",
          path: artifact.relPath,
          detail: `Sealed ${artifact.bytes} bytes, found ${bytes}.`,
        });
        continue;
      }
      if (hashFile(target) !== artifact.sha256) {
        problems.push({
          code: "ARTIFACT_HASH_MISMATCH",
          path: artifact.relPath,
          detail: "The file content does not match its sealed hash.",
        });
      }
    } catch (error) {
      problems.push({
        code: "ARTIFACT_MISSING",
        path: artifact.relPath,
        detail: message(error),
      });
    }
  }

  if (problems.length > 0) {
    return corrupt(base, problems);
  }

  const hasRescoreInputs = RESCORE_INPUTS.every((relPath) =>
    listed.has(relPath),
  );
  if (!hasRescoreInputs || events === null) {
    // Unscored runs (cancelled or failed early) have no evaluation to compare.
    return { ...base, state: "verified", problems };
  }

  let comparison: ScoreComparison;
  try {
    const claimPresent = listed.has("claim.json");
    const evaluation = evaluate({
      manifest: missionSchema.parse(readJson(runDir, "manifest.json")),
      finalState: marketStateSchema.parse(readJson(runDir, "final-state.json")),
      events: events.events,
      claim: claimPresent
        ? claimSchema.parse(readJson(runDir, "claim.json"))
        : null,
    });
    const recorded = readJson(runDir, "evaluation.json");
    const stored = parseRecordedEvaluation(recorded);
    comparison = {
      storedStatus: stored.status,
      storedScore: round1(stored.score),
      computedStatus: evaluation.status,
      computedScore: round1(evaluation.score),
    };
  } catch (error) {
    return corrupt(base, [
      {
        code: "RESCORE_FAILED",
        detail: `The recorded run cannot be re-scored: ${message(error)}`,
      },
    ]);
  }

  if (comparison.storedStatus !== comparison.computedStatus) {
    problems.push({
      code: "STATUS_MISMATCH",
      path: "evaluation.json",
      detail: `Recorded ${comparison.storedStatus}, re-scored ${comparison.computedStatus}.`,
    });
  }
  if (comparison.storedScore !== comparison.computedScore) {
    problems.push({
      code: "SCORE_MISMATCH",
      path: "evaluation.json",
      detail: `Recorded ${comparison.storedScore}, re-scored ${comparison.computedScore}.`,
    });
  }

  return {
    ...base,
    state: problems.length === 0 ? "verified" : "mismatch",
    score: comparison,
    problems,
  };
}

function parseRecordedEvaluation(value: unknown): {
  status: string;
  score: number;
} {
  if (typeof value !== "object" || value === null) {
    throw new Error("evaluation.json is not an object.");
  }
  const record = value as Record<string, unknown>;
  if (typeof record["status"] !== "string") {
    throw new Error("evaluation.json is missing a status.");
  }
  if (typeof record["score"] !== "number") {
    throw new Error("evaluation.json is missing a score.");
  }
  return { status: record["status"], score: record["score"] };
}

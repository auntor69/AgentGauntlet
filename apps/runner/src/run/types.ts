import type { Claim, MissionManifest, RunStatus } from "@agent-gauntlet/contracts";

import type { Evaluation } from "../evaluator/index.ts";
import type { RunRecorder } from "../recorder/index.ts";
import type { RunRow } from "../store/index.ts";

export type TerminalRunStatus = Exclude<RunStatus, "QUEUED" | "RUNNING">;

export type RunExecutionInput = {
  run: RunRow;
  mission: MissionManifest;
  recorder: RunRecorder;
  signal: AbortSignal;
};

export type RunExecutionResult = {
  status: TerminalRunStatus;
  score: number | null;
  evaluation: Evaluation | null;
  actions: number;
  durationMs: number;
  claim: Claim | null;
  errorCode: string | null;
};

export type RunExecutor = (
  input: RunExecutionInput,
) => Promise<RunExecutionResult>;

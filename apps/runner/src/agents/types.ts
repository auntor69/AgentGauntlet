import type {
  Claim,
  MissionManifest,
  Observation,
  ToolCall,
  ToolName,
} from "@agent-gauntlet/contracts";

import type { ToolResult } from "../tools/executor.ts";

export type AdapterId = "deepseek" | "baseline";

export type AdapterCapabilities = {
  vision: boolean;
  nativeToolCalls: boolean;
  maxContextTokens: number;
};

export type TokenUsage = {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
};

export type AdapterContext = {
  runId: string;
  model: string | null;
  temperature: number;
  maxOutputTokens: number;
  onUsage: (usage: TokenUsage) => void;
};

export type MissionBrief = {
  missionId: string;
  title: string;
  objective: string;
  constraints: readonly string[];
  allowedTools: readonly ToolName[];
  budgets: MissionManifest["budgets"];
  startUrl: string;
};

export type ActionSummary = {
  tool: ToolName;
  ok: boolean;
  ms: number;
  errorCode?: string;
};

export type AgentStepInput = {
  observation: Observation;
  recent: readonly ActionSummary[];
  lastResult: ToolResult | null;
  signal: AbortSignal;
};

export type AgentDecision =
  | { kind: "tool"; call: ToolCall }
  | { kind: "claim"; claim: Claim }
  | { kind: "invalid"; reason: string };

export interface AgentAdapter {
  readonly id: AdapterId;
  readonly capabilities: AdapterCapabilities;
  init(context: AdapterContext, brief: MissionBrief): Promise<void>;
  step(input: AgentStepInput): Promise<AgentDecision>;
  dispose(reason: "finished" | "cancelled" | "failed"): Promise<void>;
}

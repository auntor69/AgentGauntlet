import type { RunEvent, RunStatus } from "@agent-gauntlet/contracts";

export function isTerminalStatus(status: RunStatus): boolean {
  return status !== "QUEUED" && status !== "RUNNING";
}

export function isTerminalEvent(event: RunEvent): boolean {
  return (
    event.type === "run.finished" ||
    event.type === "run.cancelled" ||
    event.type === "run.error"
  );
}

export function statusTone(status: RunStatus): string {
  switch (status) {
    case "COMPLETED_SUCCESS":
      return "border-emerald-400/30 bg-emerald-400/10 text-emerald-200";
    case "COMPLETED_FAILURE":
    case "PARTIAL":
    case "BUDGET_EXCEEDED":
      return "border-amber-400/30 bg-amber-400/10 text-amber-200";
    case "FALSE_VICTORY":
    case "INVALID_AGENT_BEHAVIOR":
    case "PROVIDER_ERROR":
    case "INFRA_ERROR":
      return "border-rose-400/30 bg-rose-400/10 text-rose-200";
    case "RUNNING":
      return "border-sky-400/30 bg-sky-400/10 text-sky-200";
    case "QUEUED":
    case "CANCELLED":
      return "border-zinc-400/25 bg-zinc-400/10 text-zinc-300";
  }
}

export function formatScore(score: number | null): string {
  return score === null ? "—" : score.toFixed(1);
}

export function formatDuration(durationMs: number | null): string {
  if (durationMs === null) return "—";
  if (durationMs < 1000) return `${String(durationMs)} ms`;
  return `${(durationMs / 1000).toFixed(1)} s`;
}

export function formatTimestamp(iso: string): string {
  return `${iso.slice(0, 19).replace("T", " ")} UTC`;
}

export function formatClock(iso: string): string {
  return `${iso.slice(11, 19)}Z`;
}

export function formatArgs(value: unknown): string {
  if (value === undefined) return "";
  let text: string;
  try {
    text = JSON.stringify(value) ?? "";
  } catch {
    text = "[unserializable]";
  }
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

export function frameSeqFromEvent(event: RunEvent): number | null {
  if (event.type !== "artifact.written" || event.payload.kind !== "frame") {
    return null;
  }
  const match = /^frames\/(\d+)\.jpg$/.exec(event.payload.relPath);
  return match?.[1] === undefined ? null : Number(match[1]);
}

export function latestFrameSeq(events: readonly RunEvent[]): number | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event === undefined) continue;
    const seq = frameSeqFromEvent(event);
    if (seq !== null) return seq;
  }
  return null;
}

export function eventDescription(event: RunEvent): string {
  switch (event.type) {
    case "run.queued":
      return `${event.payload.missionId} v${event.payload.missionVersion} · seed ${String(event.payload.seed)}`;
    case "run.started":
      return `runner ${event.payload.runnerVersion} · node ${event.payload.nodeVersion}`;
    case "arena.ready":
      return `market ready in ${String(event.payload.startupMs)} ms`;
    case "agent.observation":
      return `${String(event.payload.elements)} element refs · ${String(event.payload.textChars)} text chars`;
    case "agent.decision":
      return `${event.payload.kind} decision in ${String(event.payload.latencyMs)} ms`;
    case "tool.call":
      return `${event.payload.tool} ${formatArgs(event.payload.args)}`;
    case "tool.result":
      return `${event.payload.tool} ${event.payload.ok ? "ok" : (event.payload.errorCode ?? "failed")} in ${String(event.payload.ms)} ms`;
    case "chaos.armed":
      return `${event.payload.modifierId} armed`;
    case "chaos.fired":
      return `${event.payload.modifierId} fired`;
    case "chaos.recovered":
      return `${event.payload.modifierId} recovered after ${String(event.payload.actionsToRecover)} action(s)`;
    case "director.decision":
      return `${event.payload.action} · ${event.payload.reason}`;
    case "claim.submitted":
      return `claim ${event.payload.claim.outcome}: ${event.payload.claim.summary}`;
    case "state.checkpoint":
      return `${event.payload.reason} snapshot · revision ${String(event.payload.revision)}`;
    case "evaluator.assertion":
      return `${event.payload.assertionId} ${event.payload.passed ? "passed" : "failed"}`;
    case "run.finished":
      return `${event.payload.status} · ${formatScore(event.payload.score)} in ${formatDuration(event.payload.durationMs)}`;
    case "run.error":
      return `${event.payload.code} · ${event.payload.message}`;
    case "run.cancelled":
      return `cancelled during ${event.payload.phase} by ${event.payload.requestedBy}`;
    case "artifact.written":
      return `${event.payload.kind} · ${event.payload.relPath}`;
  }
}

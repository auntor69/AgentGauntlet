import type { RunEvent } from "@agent-gauntlet/contracts";

import { frameSeqFromEvent } from "@/lib/format";

/** One recorded action: the tool call and the result that followed it. */
export type ReplayResult = {
  ok: boolean;
  ms: number;
  errorCode: string | null;
  ref: string | null;
};

export type ReplayStep = {
  /** 1-based action index; also the frame key the recorder writes for that action. */
  action: number;
  /** Seq of the `tool.call` event, for tracing back to the event log. */
  seq: number;
  at: string;
  tool: string;
  args: unknown;
  refsValid: boolean;
  result: ReplayResult | null;
  /** Frame for this action, or the closest earlier one if its write failed. */
  frameSeq: number | null;
};

export type ReplayTimeline = {
  steps: ReplayStep[];
  frameSeqs: number[];
};

export function buildReplayTimeline(
  events: readonly RunEvent[],
): ReplayTimeline {
  const steps: ReplayStep[] = [];
  const frames = new Set<number>();

  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (event === undefined) continue;

    const frame = frameSeqFromEvent(event);
    if (frame !== null) frames.add(frame);

    if (event.type !== "tool.call") continue;

    const step: ReplayStep = {
      action: steps.length + 1,
      seq: event.seq,
      at: event.at,
      tool: event.payload.tool,
      args: event.payload.args,
      refsValid: event.payload.refsValid,
      result: null,
      frameSeq: null,
    };
    steps.push(step);

    // The executor appends the result immediately after its call, so the first
    // result before the next call belongs to this step.
    for (let ahead = index + 1; ahead < events.length; ahead += 1) {
      const next = events[ahead];
      if (next === undefined || next.type === "tool.call") break;
      if (next.type === "tool.result") {
        step.result = {
          ok: next.payload.ok,
          ms: next.payload.ms,
          errorCode: next.payload.errorCode ?? null,
          ref: next.payload.ref ?? null,
        };
        break;
      }
    }
  }

  const frameSeqs = [...frames].sort((left, right) => left - right);
  for (const step of steps) {
    step.frameSeq = latestFrameAtOrBefore(frameSeqs, step.action);
  }

  return { steps, frameSeqs };
}

function latestFrameAtOrBefore(
  frameSeqs: readonly number[],
  action: number,
): number | null {
  let found: number | null = null;
  for (const frameSeq of frameSeqs) {
    if (frameSeq > action) break;
    found = frameSeq;
  }
  return found;
}

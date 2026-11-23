import type { RunEvent } from "@agent-gauntlet/contracts";

export type RunEventListener = (event: RunEvent) => void;

export class RunEventHub {
  private readonly eventsByRun = new Map<string, RunEvent[]>();
  private readonly listenersByRun = new Map<string, Set<RunEventListener>>();

  record(event: RunEvent): void {
    const events = this.eventsByRun.get(event.runId);
    if (events === undefined) {
      this.eventsByRun.set(event.runId, [event]);
    } else {
      events.push(event);
    }

    const listeners = this.listenersByRun.get(event.runId);
    if (listeners === undefined) return;
    for (const listener of [...listeners]) listener(event);
  }

  seed(runId: string, events: readonly RunEvent[]): void {
    if (this.eventsByRun.has(runId)) return;
    this.eventsByRun.set(runId, [...events]);
  }

  history(runId: string): RunEvent[] {
    return [...(this.eventsByRun.get(runId) ?? [])];
  }

  subscribe(runId: string, listener: RunEventListener): () => void {
    let listeners = this.listenersByRun.get(runId);
    if (listeners === undefined) {
      listeners = new Set();
      this.listenersByRun.set(runId, listeners);
    }
    listeners.add(listener);

    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) this.listenersByRun.delete(runId);
    };
  }
}

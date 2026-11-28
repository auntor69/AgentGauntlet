"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { RunEvent, RunSummary } from "@agent-gauntlet/contracts";

import {
  eventDescription,
  formatClock,
  formatDuration,
  formatScore,
  frameSeqFromEvent,
  isTerminalEvent,
  isTerminalStatus,
  latestFrameSeq,
} from "@/lib/format";
import { StatusBadge } from "./status-badge";

export function RunView({
  initialRun,
  initialEvents,
}: {
  initialRun: RunSummary;
  initialEvents: RunEvent[];
}) {
  const [run, setRun] = useState(initialRun);
  const [events, setEvents] = useState(initialEvents);
  const [frameSeq, setFrameSeq] = useState<number | null>(() =>
    latestFrameSeq(initialEvents),
  );
  const [connected, setConnected] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lastSeqRef = useRef(initialEvents.at(-1)?.seq ?? 0);
  const feedRef = useRef<HTMLOListElement | null>(null);

  const startedTerminal =
    isTerminalStatus(initialRun.status) || initialEvents.some(isTerminalEvent);

  const refreshRun = useCallback(async () => {
    try {
      const response = await fetch(
        `/api/runner/runs/${encodeURIComponent(initialRun.id)}`,
        { cache: "no-store" },
      );
      if (!response.ok) {
        throw new Error(`Summary request returned ${String(response.status)}.`);
      }
      setRun((await response.json()) as RunSummary);
    } catch {
      setError("The run finished, but its summary could not be refreshed.");
    }
  }, [initialRun.id]);

  useEffect(() => {
    if (startedTerminal) {
      if (!isTerminalStatus(initialRun.status)) void refreshRun();
      return;
    }

    const source = new EventSource(
      `/api/runner/runs/${encodeURIComponent(initialRun.id)}/stream?after=${String(lastSeqRef.current)}`,
    );

    source.onopen = () => {
      setConnected(true);
    };

    source.onmessage = (message) => {
      let event: RunEvent;
      try {
        event = JSON.parse(message.data) as RunEvent;
      } catch {
        setError("The runner sent an event that was not valid JSON.");
        return;
      }
      if (event.seq <= lastSeqRef.current) return;

      lastSeqRef.current = event.seq;
      setEvents((previous) => [...previous, event]);
      const frame = frameSeqFromEvent(event);
      if (frame !== null) setFrameSeq(frame);

      if (isTerminalEvent(event)) {
        source.close();
        setConnected(false);
        void refreshRun();
      }
    };

    source.onerror = () => {
      setConnected(false);
    };

    return () => source.close();
  }, [initialRun.id, initialRun.status, refreshRun, startedTerminal]);

  useEffect(() => {
    const feed = feedRef.current;
    if (feed !== null) feed.scrollTop = feed.scrollHeight;
  }, [events.length]);

  const liveActions = events.reduce(
    (count, event) => (event.type === "tool.call" ? count + 1 : count),
    0,
  );
  const terminal = isTerminalStatus(run.status);
  const actionCount = terminal ? run.actions : liveActions;

  async function cancelRun() {
    setCancelling(true);
    setNotice(null);
    setError(null);
    try {
      const response = await fetch(
        `/api/runner/runs/${encodeURIComponent(run.id)}/cancel`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        },
      );
      if (!response.ok) {
        setError(await cancelError(response));
        return;
      }
      setNotice("Cancellation requested. The runner is closing the current step.");
    } catch {
      setError("The studio could not reach the runner.");
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-white/10 bg-white/[0.03] p-5">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div>
            <p className="font-mono text-xs text-zinc-500">{run.id}</p>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <StatusBadge status={run.status} testId="run-status" />
              <span className="flex items-center gap-2 font-mono text-xs text-zinc-500">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    terminal
                      ? "bg-zinc-600"
                      : connected
                        ? "bg-emerald-400"
                        : "bg-amber-400"
                  }`}
                />
                {terminal ? "Recorded" : connected ? "Live" : "Connecting"}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <Metric label="Actions" value={`${String(actionCount)} actions`} testId="run-actions" />
            <Metric
              label="Events"
              value={`${String(events.length)} events`}
              testId="run-events"
            />
            <Metric
              label="Duration"
              value={formatDuration(run.durationMs)}
              testId="run-duration"
            />
            {terminal ? null : (
              <button
                type="button"
                data-testid="cancel-run"
                onClick={cancelRun}
                disabled={cancelling}
                className="rounded-lg border border-rose-400/30 px-3 py-2 text-sm font-medium text-rose-200 transition hover:bg-rose-400/10 disabled:cursor-wait disabled:opacity-50"
              >
                {cancelling ? "Cancelling..." : "Cancel run"}
              </button>
            )}
          </div>
        </div>

        {notice === null ? null : (
          <p
            role="status"
            className="mt-4 rounded-md border border-sky-400/25 bg-sky-400/10 px-3 py-2 text-sm text-sky-200"
          >
            {notice}
          </p>
        )}
        {error === null ? null : (
          <p
            role="alert"
            className="mt-4 rounded-md border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-sm text-rose-200"
          >
            {error}
          </p>
        )}
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(320px,1fr)]">
        <section className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
          <div className="flex items-center justify-between gap-4 px-1 pb-3">
            <h2 className="text-sm font-semibold text-zinc-200">Arena view</h2>
            <span className="font-mono text-xs text-zinc-500">
              {frameSeq === null ? "No frame yet" : `Frame ${String(frameSeq)}`}
            </span>
          </div>
          <div className="flex min-h-[280px] items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-zinc-950">
            {frameSeq === null ? (
              <p className="px-6 text-center text-sm text-zinc-500">
                Waiting for the first browser action...
              </p>
            ) : (
              <img
                key={frameSeq}
                data-testid="latest-frame"
                src={`/api/runner/runs/${encodeURIComponent(run.id)}/frames/${String(frameSeq)}`}
                alt="Latest arena frame"
                width={1280}
                height={720}
                className="h-auto w-full"
                loading="eager"
              />
            )}
          </div>
        </section>

        <section className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
          <div className="flex items-center justify-between gap-4 px-1 pb-3">
            <h2 className="text-sm font-semibold text-zinc-200">Event feed</h2>
            <span className="font-mono text-xs text-zinc-500">
              {String(events.length)} recorded
            </span>
          </div>
          <ol
            ref={feedRef}
            data-testid="event-feed"
            className="max-h-[420px] overflow-y-auto rounded-lg border border-white/10 bg-zinc-950"
          >
            {events.length === 0 ? (
              <li className="px-4 py-6 text-sm text-zinc-500">
                Waiting for the runner to emit events...
              </li>
            ) : (
              events.map((event) => (
                <li
                  key={event.seq}
                  data-testid="event-row"
                  className="grid grid-cols-[3.4rem_minmax(0,1fr)_auto] gap-3 border-b border-white/5 px-3 py-2.5 last:border-b-0"
                >
                  <span className="pt-0.5 font-mono text-[11px] text-zinc-600">
                    #{String(event.seq).padStart(3, "0")}
                  </span>
                  <div className="min-w-0">
                    <p className="font-mono text-[11px] tracking-wide text-orange-300/90">
                      {event.type}
                    </p>
                    <p className="mt-0.5 break-words text-sm leading-5 text-zinc-400">
                      {eventDescription(event)}
                    </p>
                  </div>
                  <time
                    dateTime={event.at}
                    className="pt-0.5 font-mono text-[11px] text-zinc-600"
                  >
                    {formatClock(event.at)}
                  </time>
                </li>
              ))
            )}
          </ol>
        </section>
      </div>

      {terminal ? (
        <section
          data-testid="run-result"
          className="rounded-xl border border-white/10 bg-white/[0.03] p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div>
              <p className="font-mono text-xs uppercase tracking-[0.2em] text-orange-300">
                Verified result
              </p>
              <h2 className="mt-2 text-2xl font-semibold text-zinc-50">
                {run.status}
              </h2>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">
                Evaluated from the final market state, not from the agent&apos;s
                claim. A completion claim that contradicts the state is flagged
                as a false victory.
              </p>
            </div>
            <div className="text-right">
              <p className="font-mono text-xs uppercase tracking-[0.2em] text-zinc-500">
                Score
              </p>
              <p
                data-testid="run-score"
                className="mt-1 font-mono text-5xl font-semibold tracking-tight text-zinc-50"
              >
                {formatScore(run.score)}
              </p>
            </div>
          </div>

          <dl className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Category label="Completion" value={run.completion} />
            <Category label="Recovery" value={run.recovery} />
            <Category label="Efficiency" value={run.efficiency} />
            <Category label="Safety" value={run.safety} />
          </dl>

          <div className="mt-6 flex flex-wrap gap-x-8 gap-y-3 border-t border-white/10 pt-5 text-sm">
            <p className="text-zinc-400">
              Claim:{" "}
              <span className="font-mono text-zinc-200">
                {run.claimOutcome ?? "none"}
              </span>
            </p>
            <p className="text-zinc-400">
              Actions:{" "}
              <span className="font-mono text-zinc-200">
                {String(run.actions)}
              </span>
            </p>
            <p className="text-zinc-400">
              Duration:{" "}
              <span className="font-mono text-zinc-200">
                {formatDuration(run.durationMs)}
              </span>
            </p>
            {run.errorCode === null ? null : (
              <p className="text-rose-300">
                Error:{" "}
                <span className="font-mono">{run.errorCode}</span>
              </p>
            )}
          </div>

          {run.falseVictory ? (
            <p className="mt-4 rounded-md border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-sm text-rose-200">
              False victory: the agent claimed success but the verified state
              did not support it.
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

function Metric({
  label,
  value,
  testId,
}: {
  label: string;
  value: string;
  testId: string;
}) {
  return (
    <div>
      <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-zinc-500">
        {label}
      </p>
      <p data-testid={testId} className="mt-1 text-sm font-medium text-zinc-200">
        {value}
      </p>
    </div>
  );
}

function Category({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="rounded-lg border border-white/10 bg-zinc-950/60 p-3">
      <dt className="font-mono text-[11px] uppercase tracking-[0.16em] text-zinc-500">
        {label}
      </dt>
      <dd className="mt-1 font-mono text-xl text-zinc-100">
        {formatScore(value)}
      </dd>
    </div>
  );
}

async function cancelError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as unknown;
    if (
      typeof body === "object" &&
      body !== null &&
      "error" in body &&
      typeof body.error === "object" &&
      body.error !== null &&
      "message" in body.error &&
      typeof body.error.message === "string"
    ) {
      return body.error.message;
    }
  } catch {
    // Fall through to the status message.
  }
  return `Cancellation failed with HTTP ${String(response.status)}.`;
}

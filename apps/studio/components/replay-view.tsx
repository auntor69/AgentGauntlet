"use client";

import { useState } from "react";

import { formatClock, formatDuration } from "@/lib/format";
import type { ReplayStep } from "@/lib/replay";

export function ReplayView({
  runId,
  steps,
}: {
  runId: string;
  steps: ReplayStep[];
}) {
  const [selected, setSelected] = useState(1);

  if (steps.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-white/15 bg-white/[0.02] p-8 text-sm text-zinc-500">
        This run recorded no actions, so there is nothing to replay.
      </p>
    );
  }

  const step =
    steps.find((candidate) => candidate.action === selected) ?? steps[0];
  if (step === undefined) return null;

  const frameUrl =
    step.frameSeq === null
      ? null
      : `/api/runner/runs/${encodeURIComponent(runId)}/frames/${String(step.frameSeq)}`;

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(300px,1fr)]">
      <div className="space-y-6">
        <section className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.03]">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5">
            <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-zinc-500">
              Arena frame
            </p>
            <p className="font-mono text-[11px] text-zinc-500">
              {step.frameSeq === null
                ? "no frame recorded"
                : `frame ${String(step.frameSeq)}`}
            </p>
          </div>
          {frameUrl === null ? (
            <div className="grid aspect-video place-items-center text-sm text-zinc-600">
              No frame was recorded for this action.
            </div>
          ) : (
            <img
              key={frameUrl}
              data-testid="replay-frame"
              src={frameUrl}
              alt={`Screenshot of the arena at action ${String(step.action)}`}
              className="aspect-video w-full bg-zinc-950 object-contain"
            />
          )}
        </section>

        <section className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
          <input
            type="range"
            data-testid="replay-scrub"
            aria-label="Scrub the recorded timeline"
            min={1}
            max={steps.length}
            step={1}
            value={step.action}
            onChange={(event) => setSelected(Number(event.target.value))}
            className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/10 accent-orange-300"
          />
          <div className="mt-3 flex items-center justify-between font-mono text-[11px] text-zinc-500">
            <span>#1</span>
            <span data-testid="replay-position" className="text-zinc-300">
              Action {step.action} of {steps.length}
            </span>
            <span>#{steps.length}</span>
          </div>
        </section>

        <ReplayDetail step={step} />
      </div>

      <section className="rounded-xl border border-white/10 bg-white/[0.03]">
        <div className="border-b border-white/10 px-4 py-2.5">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-zinc-500">
            Timeline
          </p>
        </div>
        <ol className="max-h-[560px] overflow-y-auto">
          {steps.map((entry) => {
            const current = entry.action === step.action;
            return (
              <li key={entry.action}>
                <button
                  type="button"
                  data-testid="replay-step"
                  data-tool={entry.tool}
                  data-action={entry.action}
                  aria-current={current ? "step" : undefined}
                  onClick={() => setSelected(entry.action)}
                  className={`flex w-full items-center gap-3 border-b border-white/5 px-4 py-2.5 text-left text-sm last:border-b-0 hover:bg-white/[0.04] ${
                    current ? "bg-orange-300/10 text-zinc-100" : "text-zinc-400"
                  }`}
                >
                  <span className="w-6 font-mono text-[11px] text-zinc-600">
                    {String(entry.action).padStart(2, "0")}
                  </span>
                  <span className="flex-1 truncate font-mono text-xs">
                    {entry.tool}
                  </span>
                  <span
                    className={`font-mono text-[10px] ${
                      entry.result === null
                        ? "text-zinc-600"
                        : entry.result.ok
                          ? "text-emerald-300/80"
                          : "text-rose-300/80"
                    }`}
                  >
                    {entry.result === null ? "…" : entry.result.ok ? "ok" : "fail"}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}

function ReplayDetail({ step }: { step: ReplayStep }) {
  const result = step.result;
  return (
    <section
      data-testid="replay-detail"
      className="rounded-xl border border-white/10 bg-white/[0.03] p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-zinc-500">
            Tool call
          </p>
          <p
            data-testid="replay-tool"
            className="mt-1 font-mono text-lg text-zinc-100"
          >
            {step.tool}
          </p>
        </div>
        <p
          data-testid="replay-result"
          className={`font-mono text-xs ${
            result === null
              ? "text-zinc-500"
              : result.ok
                ? "text-emerald-300"
                : "text-rose-300"
          }`}
        >
          {result === null
            ? "no result recorded"
            : `${result.ok ? "ok" : (result.errorCode ?? "failed")} · ${formatDuration(result.ms)}`}
        </p>
      </div>

      <p className="mt-4 font-mono text-[11px] uppercase tracking-[0.18em] text-zinc-500">
        Arguments
      </p>
      <pre
        data-testid="replay-args"
        className="mt-1 max-h-64 overflow-auto rounded-lg border border-white/10 bg-zinc-950/80 p-3 font-mono text-xs leading-5 text-zinc-300"
      >
        {JSON.stringify(step.args ?? null, null, 2)}
      </pre>

      <p className="mt-4 font-mono text-[11px] text-zinc-500">
        event #{step.seq} · {formatClock(step.at)}
        {result?.ref === null || result?.ref === undefined
          ? ""
          : ` · ref ${result.ref}`}
        {` · refs ${step.refsValid ? "valid" : "invalid"}`}
      </p>
    </section>
  );
}

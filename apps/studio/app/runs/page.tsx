import type { Metadata } from "next";
import Link from "next/link";

import type { RunList } from "@agent-gauntlet/contracts";

import { RunnerOffline } from "@/components/runner-offline";
import { StatusBadge } from "@/components/status-badge";
import {
  formatDuration,
  formatScore,
  formatTimestamp,
} from "@/lib/format";
import { getRunHistory, RunnerApiError } from "@/lib/runner";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Run history · Agent Gauntlet",
};

export default async function RunsPage() {
  let runs: RunList | null = null;
  let detail: string | undefined;

  try {
    runs = await getRunHistory(50);
  } catch (error) {
    detail =
      error instanceof RunnerApiError
        ? error.message
        : "The runner did not respond.";
  }

  return (
    <div className="space-y-6">
      <header>
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-zinc-500">
          Local evidence
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-zinc-50">
          Run history
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">
          Runs are stored on this machine. Open a run to inspect its event feed,
          frames and verified result.
        </p>
      </header>

      {runs === null ? (
        <RunnerOffline {...(detail === undefined ? {} : { detail })} />
      ) : runs.runs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/15 bg-white/[0.02] p-8 text-sm text-zinc-500">
          No runs yet.{" "}
          <Link
            href="/"
            className="text-zinc-300 underline decoration-zinc-600 underline-offset-4 hover:text-white"
          >
            Start the baseline
          </Link>{" "}
          to create the first one.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-white/10 bg-white/[0.03]">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b border-white/10 font-mono text-[11px] uppercase tracking-wide text-zinc-500">
              <tr>
                <th className="px-4 py-3 font-medium">Run</th>
                <th className="px-4 py-3 font-medium">Mission</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 text-right font-medium">Score</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
                <th className="px-4 py-3 font-medium">Started</th>
              </tr>
            </thead>
            <tbody>
              {runs.runs.map((run) => (
                <tr
                  key={run.id}
                  className="border-b border-white/5 last:border-b-0 hover:bg-white/[0.025]"
                >
                  <td className="px-4 py-3">
                    <Link
                      href={`/runs/${encodeURIComponent(run.id)}`}
                      className="font-mono text-xs text-orange-200 hover:text-orange-100"
                    >
                      {run.id}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-zinc-300">
                    {run.missionId}
                    <span className="ml-2 font-mono text-[10px] text-zinc-600">
                      v{run.missionVersion}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={run.status} />
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-zinc-300">
                    {formatScore(run.score)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-zinc-400">
                    {run.actions}
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-zinc-500">
                    {formatTimestamp(run.createdAt)}
                    <span className="ml-2 text-zinc-700">
                      {formatDuration(run.durationMs)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

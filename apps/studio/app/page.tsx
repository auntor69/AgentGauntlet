import Link from "next/link";

import type {
  MissionList,
  RunList,
  RunSummary,
} from "@agent-gauntlet/contracts";

import { RunnerOffline } from "@/components/runner-offline";
import { StartRunForm } from "@/components/start-run-form";
import { StatusBadge } from "@/components/status-badge";
import {
  formatDuration,
  formatScore,
  formatTimestamp,
} from "@/lib/format";
import {
  getHealth,
  getMissions,
  getRunHistory,
  RunnerApiError,
  type RunnerHealth,
} from "@/lib/runner";

export const dynamic = "force-dynamic";

type Dashboard = {
  health: RunnerHealth;
  missions: MissionList;
  runs: RunList;
};

export default async function HomePage() {
  let dashboard: Dashboard | null = null;
  let detail: string | undefined;

  try {
    const [health, missions, runs] = await Promise.all([
      getHealth(),
      getMissions(),
      getRunHistory(8),
    ]);
    dashboard = { health, missions, runs };
  } catch (error) {
    detail =
      error instanceof RunnerApiError
        ? error.message
        : "The runner did not respond.";
  }

  return (
    <div className="space-y-8">
      <section className="arena-grid overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br from-orange-400/10 via-transparent to-transparent p-6 sm:p-10">
        <div className="max-w-3xl">
          <p className="font-mono text-xs uppercase tracking-[0.24em] text-orange-300">
            Season Zero · vertical slice
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-zinc-50 sm:text-5xl">
            Watch an agent try to survive the market.
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-7 text-zinc-400">
            Start a deterministic baseline run, watch the browser work through
            the storefront, and see the result verified against the final market
            state.
          </p>
        </div>

        {dashboard === null ? null : (
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <span
              data-testid="runner-status"
              className="inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1.5 font-mono text-xs text-emerald-200"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Runner online
            </span>
            <span className="font-mono text-xs text-zinc-500">
              runner {dashboard.health.versions.runner} · node{" "}
              {dashboard.health.versions.node}
            </span>
            <span className="font-mono text-xs text-zinc-500">
              provider{" "}
              {dashboard.health.providerConfigured ? "configured" : "off"}
            </span>
          </div>
        )}
      </section>

      {dashboard === null ? (
        <RunnerOffline {...(detail === undefined ? {} : { detail })} />
      ) : (
        <>
          <section aria-labelledby="mission-heading" className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="font-mono text-xs uppercase tracking-[0.2em] text-zinc-500">
                  Available mission
                </p>
                <h2
                  id="mission-heading"
                  className="mt-1 text-xl font-semibold text-zinc-100"
                >
                  Start a run
                </h2>
              </div>
              <Link
                href="/missions"
                className="text-sm text-zinc-400 underline decoration-zinc-600 underline-offset-4 hover:text-zinc-100"
              >
                Mission details
              </Link>
            </div>

            <div className="grid gap-4">
              {dashboard.missions.missions.map((mission) => (
                <article
                  key={mission.id}
                  className="rounded-xl border border-white/10 bg-white/[0.03] p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-6">
                    <div className="max-w-2xl">
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-zinc-500">
                        <span>{mission.id}</span>
                        <span>v{mission.version}</span>
                        <span>·</span>
                        <span>{mission.arena}</span>
                        {mission.difficulty === undefined ? null : (
                          <span className="rounded border border-white/10 px-1.5 py-0.5 text-zinc-400">
                            {mission.difficulty}
                          </span>
                        )}
                      </div>
                      <h3 className="mt-2 text-xl font-semibold text-zinc-100">
                        {mission.title}
                      </h3>
                      <p className="mt-2 text-sm leading-6 text-zinc-400">
                        {mission.objective}
                      </p>
                      <ul className="mt-4 grid gap-1.5 text-sm text-zinc-400">
                        {mission.constraints.map((constraint) => (
                          <li key={constraint.id} className="flex gap-2">
                            <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-orange-300/70" />
                            <span>{constraint.text}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="w-full max-w-xs space-y-4">
                      <dl className="grid grid-cols-2 gap-3 text-sm">
                        <Fact
                          label="Par"
                          value={`${String(mission.parActions)} actions`}
                        />
                        <Fact
                          label="Max duration"
                          value={formatDuration(mission.budgets.maxDurationMs)}
                        />
                        <Fact
                          label="Max actions"
                          value={String(mission.budgets.maxActions)}
                        />
                        <Fact label="Seed" value={String(mission.seed)} />
                      </dl>
                      <StartRunForm missionId={mission.id} />
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>

          <section aria-labelledby="recent-heading" className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="font-mono text-xs uppercase tracking-[0.2em] text-zinc-500">
                  Local evidence
                </p>
                <h2
                  id="recent-heading"
                  className="mt-1 text-xl font-semibold text-zinc-100"
                >
                  Recent runs
                </h2>
              </div>
              <Link
                href="/runs"
                className="text-sm text-zinc-400 underline decoration-zinc-600 underline-offset-4 hover:text-zinc-100"
              >
                All runs
              </Link>
            </div>

            {dashboard.runs.runs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/15 bg-white/[0.02] p-6 text-sm text-zinc-500">
                No runs yet. Start the baseline above to create the first one.
              </div>
            ) : (
              <ul className="grid gap-3">
                {dashboard.runs.runs.map((run) => (
                  <RunRow key={run.id} run={run} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function RunRow({ run }: { run: RunSummary }) {
  return (
    <li>
      <Link
        href={`/runs/${encodeURIComponent(run.id)}`}
        className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 transition hover:border-orange-300/30 hover:bg-white/[0.05]"
      >
        <div className="min-w-0">
          <p className="truncate font-mono text-xs text-zinc-500">{run.id}</p>
          <p className="mt-1 text-sm text-zinc-300">
            {run.missionId} · {run.agentId} · {run.actions} actions
          </p>
        </div>
        <div className="flex items-center gap-4">
          <span className="font-mono text-sm text-zinc-400">
            {formatScore(run.score)}
          </span>
          <StatusBadge status={run.status} />
          <time
            dateTime={run.createdAt}
            className="font-mono text-[11px] text-zinc-600"
          >
            {formatTimestamp(run.createdAt)}
          </time>
        </div>
      </Link>
    </li>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="font-mono text-[10px] uppercase tracking-[0.16em] text-zinc-500">
        {label}
      </dt>
      <dd className="mt-0.5 font-mono text-xs text-zinc-300">{value}</dd>
    </div>
  );
}

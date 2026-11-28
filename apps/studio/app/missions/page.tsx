import type { Metadata } from "next";

import type { MissionList } from "@agent-gauntlet/contracts";

import { RunnerOffline } from "@/components/runner-offline";
import { StartRunForm } from "@/components/start-run-form";
import { formatDuration } from "@/lib/format";
import { getMissions, RunnerApiError } from "@/lib/runner";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Missions · Agent Gauntlet",
};

export default async function MissionsPage() {
  let missions: MissionList | null = null;
  let detail: string | undefined;

  try {
    missions = await getMissions();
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
          Season Zero
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-zinc-50">
          Missions
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">
          Every mission declares its objective, constraints, budgets and
          reference plan. The runner validates the manifest before a browser is
          allowed to start.
        </p>
      </header>

      {missions === null ? (
        <RunnerOffline {...(detail === undefined ? {} : { detail })} />
      ) : (
        <div className="space-y-4">
          {missions.missions.map((mission) => (
            <article
              key={mission.id}
              className="rounded-xl border border-white/10 bg-white/[0.03] p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-6">
                <div className="max-w-2xl">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-zinc-500">
                    <span>{mission.id}</span>
                    <span>v{mission.version}</span>
                    <span>·</span>
                    <span>{mission.referencePlan}</span>
                    <span>·</span>
                    <span>{mission.chaosMode} chaos</span>
                  </div>
                  <h2 className="mt-2 text-2xl font-semibold text-zinc-100">
                    {mission.title}
                  </h2>
                  <p className="mt-3 text-sm leading-6 text-zinc-400">
                    {mission.objective}
                  </p>

                  <h3 className="mt-5 font-mono text-[11px] uppercase tracking-[0.16em] text-zinc-500">
                    Constraints
                  </h3>
                  <ul className="mt-2 space-y-2 text-sm text-zinc-300">
                    {mission.constraints.map((constraint) => (
                      <li key={constraint.id} className="flex gap-2">
                        <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-orange-300/70" />
                        <span>
                          {constraint.text}
                          {constraint.severity === undefined ? null : (
                            <span className="ml-2 font-mono text-[10px] uppercase tracking-wide text-zinc-500">
                              {constraint.severity}
                            </span>
                          )}
                        </span>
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
                      label="Max actions"
                      value={String(mission.budgets.maxActions)}
                    />
                    <Fact
                      label="Max duration"
                      value={formatDuration(mission.budgets.maxDurationMs)}
                    />
                    <Fact label="Seed" value={String(mission.seed)} />
                    <Fact
                      label="Observation"
                      value={mission.observation.replace("_", " ")}
                    />
                    <Fact
                      label="Duel"
                      value={mission.duelCompatible ? "compatible" : "no"}
                    />
                  </dl>
                  <StartRunForm missionId={mission.id} />
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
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

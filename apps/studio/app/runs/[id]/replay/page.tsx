import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import type { MissionList, RunEventPage, RunSummary } from "@agent-gauntlet/contracts";

import { ReplayView } from "@/components/replay-view";
import { RunnerOffline } from "@/components/runner-offline";
import { StatusBadge } from "@/components/status-badge";
import { formatScore } from "@/lib/format";
import { buildReplayTimeline } from "@/lib/replay";
import { getMissions, getRun, getRunEvents, RunnerApiError } from "@/lib/runner";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ id: string }>;
};

type ReplayPageData = {
  run: RunSummary;
  events: RunEventPage;
  missionTitle: string;
};

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { id } = await params;
  return { title: `Replay ${id} · Agent Gauntlet` };
}

export default async function ReplayPage({ params }: PageProps) {
  const { id } = await params;
  let data: ReplayPageData | null = null;
  let detail: string | undefined;

  try {
    const run = await getRun(id);
    if (run !== null) {
      const [events, missions] = await Promise.all([
        getRunEvents(id),
        getMissions().catch((): MissionList | null => null),
      ]);
      data = {
        run,
        events,
        missionTitle:
          missions?.missions.find((mission) => mission.id === run.missionId)
            ?.title ?? run.missionId,
      };
    }
  } catch (error) {
    if (error instanceof RunnerApiError && error.status !== 404) {
      detail = error.message;
    } else if (!(error instanceof RunnerApiError)) {
      detail = "The runner did not respond.";
    }
  }

  if (data === null) {
    if (detail === undefined) notFound();
    return (
      <div className="space-y-4">
        <Link
          href="/runs"
          className="text-sm text-zinc-400 underline decoration-zinc-600 underline-offset-4 hover:text-zinc-100"
        >
          ← Run history
        </Link>
        <RunnerOffline {...(detail === undefined ? {} : { detail })} />
      </div>
    );
  }

  const timeline = buildReplayTimeline(data.events.events);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link
            href={`/runs/${encodeURIComponent(data.run.id)}`}
            className="text-sm text-zinc-400 underline decoration-zinc-600 underline-offset-4 hover:text-zinc-100"
          >
            ← Run detail
          </Link>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-zinc-50">
            Replay · {data.missionTitle}
          </h1>
          <p className="mt-1 font-mono text-xs text-zinc-500">
            {data.run.missionId} v{data.run.missionVersion} · {data.run.agentId} ·
            score {formatScore(data.run.score)} · {timeline.steps.length} actions
            recorded
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <StatusBadge status={data.run.status} />
          <p className="font-mono text-[11px] text-zinc-600">{data.run.id}</p>
        </div>
      </header>

      <p className="max-w-3xl text-sm leading-6 text-zinc-400">
        A recorded replay reads the event log and frames this run left on disk. It
        does not re-run the agent or the browser.
      </p>

      <ReplayView runId={data.run.id} steps={timeline.steps} />
    </div>
  );
}

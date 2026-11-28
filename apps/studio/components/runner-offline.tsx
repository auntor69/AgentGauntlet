export function RunnerOffline({ detail }: { detail?: string }) {
  return (
    <section
      role="status"
      className="rounded-xl border border-amber-400/25 bg-amber-400/5 p-6"
    >
      <p className="font-mono text-xs uppercase tracking-[0.2em] text-amber-300">
        Runner offline
      </p>
      <h2 className="mt-2 text-xl font-semibold text-zinc-100">
        The arena is not reachable
      </h2>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">
        The studio proxies to the runner on its loopback port. Start the full
        stack with <code className="text-zinc-200">npm run dev</code>, or start
        the runner alone with{" "}
        <code className="text-zinc-200">
          npm run start --workspace @agent-gauntlet/runner
        </code>
        .
      </p>
      {detail === undefined ? null : (
        <p className="mt-3 font-mono text-xs text-amber-200/80">{detail}</p>
      )}
    </section>
  );
}

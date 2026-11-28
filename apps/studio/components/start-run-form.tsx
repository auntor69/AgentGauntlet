"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

export function StartRunForm({ missionId }: { missionId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);

    try {
      const response = await fetch("/api/runner/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          schemaVersion: "gauntlet.run-request.v1",
          missionId,
          agentId: "baseline",
        }),
      });
      const payload = (await response.json()) as unknown;

      if (!response.ok) {
        setError(errorMessage(payload, response.status));
        return;
      }
      if (
        typeof payload !== "object" ||
        payload === null ||
        !("id" in payload) ||
        typeof payload.id !== "string"
      ) {
        setError("The runner accepted the request but returned no run id.");
        return;
      }

      router.push(`/runs/${encodeURIComponent(payload.id)}`);
    } catch {
      setError("The studio could not reach the runner.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <button
        type="submit"
        data-testid={`start-run-${missionId}`}
        disabled={pending}
        aria-busy={pending}
        className="w-full rounded-lg bg-orange-400 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-orange-300 disabled:cursor-wait disabled:bg-orange-400/60"
      >
        {pending ? "Starting run..." : "Start baseline run"}
      </button>
      <p className="text-xs text-zinc-500">
        BASELINE-01 · scripted · no model calls
      </p>
      {error === null ? null : (
        <p
          role="alert"
          data-testid="start-error"
          className="rounded-md border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-sm text-rose-200"
        >
          {error}
        </p>
      )}
    </form>
  );
}

function errorMessage(body: unknown, status: number): string {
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
  return `The runner rejected the request with HTTP ${String(status)}.`;
}

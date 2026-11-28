import type { RunStatus } from "@agent-gauntlet/contracts";

import { statusTone } from "@/lib/format";

export function StatusBadge({
  status,
  testId,
}: {
  status: RunStatus;
  testId?: string;
}) {
  return (
    <span
      data-testid={testId}
      className={`inline-flex items-center rounded-full border px-2.5 py-1 font-mono text-[11px] font-semibold tracking-wide ${statusTone(status)}`}
    >
      {status}
    </span>
  );
}

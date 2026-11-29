import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { expect, test } from "@playwright/test";

type VerifyReport = {
  command: string;
  state: string;
  runId: string | null;
  problems: { code: string; detail: string }[];
};

test("starts a baseline run, watches events and a frame, shows the result and verifies the sealed bundle", async ({
  page,
  request,
}) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  const foreignMutation = await request.post("/api/runner/runs", {
    headers: { Origin: "https://evil.example" },
    data: {
      schemaVersion: "gauntlet.run-request.v1",
      missionId: "market.shopper",
      agentId: "baseline",
    },
  });
  expect(foreignMutation.status()).toBe(403);

  await page.goto("/");
  await expect(page.getByTestId("runner-status")).toContainText(
    "Runner online",
  );

  await page.getByTestId("start-run-market.shopper").click();
  await expect(page).toHaveURL(/\/runs\/run-[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "The Shopper",
  );

  await expect(page.getByTestId("event-row").first()).toBeVisible();
  await expect(page.getByTestId("run-status")).toHaveText(
    /COMPLETED_SUCCESS|COMPLETED_FAILURE|PARTIAL|FALSE_VICTORY|INVALID_AGENT_BEHAVIOR|BUDGET_EXCEEDED|CANCELLED|PROVIDER_ERROR|INFRA_ERROR/,
    { timeout: 45_000 },
  );
  await expect(page.getByTestId("run-status")).toHaveText(
    "COMPLETED_SUCCESS",
  );
  await expect(page.getByTestId("event-feed")).toContainText("tool.call");

  const frame = page.getByTestId("latest-frame");
  await expect(frame).toBeVisible();
  await expect
    .poll(
      async () =>
        frame.evaluate(
          (image) => (image as HTMLImageElement).naturalWidth,
        ),
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0);

  await expect(page.getByTestId("run-result")).toBeVisible();
  await expect(page.getByTestId("run-score")).toHaveText("100.0");
  await expect(page.getByTestId("run-actions")).toContainText("5 actions");
  await expect(page.getByTestId("event-feed")).toContainText("run.finished");

  const runId = new URL(page.url()).pathname.split("/").filter(Boolean).at(-1);
  if (runId === undefined) {
    throw new Error("The run page has no run id in its URL.");
  }
  expect(runId).toMatch(/^run-[0-9a-f-]+$/);

  const dataDir = process.env.GAUNTLET_E2E_DATA_DIR;
  if (dataDir === undefined) {
    throw new Error("GAUNTLET_E2E_DATA_DIR is not set.");
  }
  const cliPath = fileURLToPath(
    new URL("../../runner/src/bundle/cli.ts", import.meta.url),
  );
  const verification = spawnSync(process.execPath, [cliPath, "verify", runId], {
    cwd: fileURLToPath(new URL("../../..", import.meta.url)),
    env: { ...process.env, GAUNTLET_DATA_DIR: dataDir },
    encoding: "utf8",
  });

  expect(verification.error).toBeUndefined();
  expect(verification.stderr).toBe("");
  expect(verification.status).toBe(0);
  const report = JSON.parse(verification.stdout) as VerifyReport;
  expect(report.command).toBe("verify");
  expect(report.runId).toBe(runId);
  expect(report.state).toBe("verified");
  expect(report.problems).toEqual([]);

  expect(pageErrors).toEqual([]);
});

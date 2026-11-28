import { expect, test } from "@playwright/test";

test("starts a baseline run, watches events and a frame, and shows the verified result", async ({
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

  expect(pageErrors).toEqual([]);
});

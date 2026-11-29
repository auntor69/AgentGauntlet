import { expect, test } from "@playwright/test";

test("loads a recorded run and scrubs its timeline, frames and tool results", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto("/");
  await expect(page.getByTestId("runner-status")).toContainText(
    "Runner online",
  );
  await page.getByTestId("start-run-market.shopper").click();
  await expect(page).toHaveURL(/\/runs\/run-[0-9a-f-]+$/);
  await expect(page.getByTestId("run-status")).toHaveText(
    "COMPLETED_SUCCESS",
    { timeout: 45_000 },
  );
  await expect(page.getByTestId("run-actions")).toContainText("5 actions");
  const runPath = new URL(page.url()).pathname;

  // Reloading the replay URL shows the recording alone: no live run, no stream.
  await page.goto(`${runPath}/replay`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Replay · The Shopper",
  );
  const steps = page.getByTestId("replay-step");
  await expect(steps).toHaveCount(5);

  await expect(page.getByTestId("replay-position")).toHaveText(
    "Action 1 of 5",
  );
  const frame = page.getByTestId("replay-frame");
  await expect(frame).toHaveAttribute("src", /\/frames\/1$/);
  await expect
    .poll(
      async () =>
        frame.evaluate((image) => (image as HTMLImageElement).naturalWidth),
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0);

  const thirdTool = await steps.nth(2).getAttribute("data-tool");
  expect(thirdTool).not.toBeNull();

  await page.getByTestId("replay-scrub").fill("3");
  await expect(page.getByTestId("replay-position")).toHaveText(
    "Action 3 of 5",
  );
  await expect(page.getByTestId("replay-tool")).toHaveText(thirdTool ?? "");
  await expect(page.getByTestId("replay-result")).toContainText("ok");
  const args = await page.getByTestId("replay-args").innerText();
  expect(() => JSON.parse(args) as unknown).not.toThrow();
  await expect(page.getByTestId("replay-frame")).toHaveAttribute(
    "src",
    /\/frames\/3$/,
  );
  await expect
    .poll(
      async () =>
        page
          .getByTestId("replay-frame")
          .evaluate((image) => (image as HTMLImageElement).naturalWidth),
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0);

  await steps.nth(1).click();
  await expect(page.getByTestId("replay-position")).toHaveText(
    "Action 2 of 5",
  );
  await expect(page.getByTestId("replay-frame")).toHaveAttribute(
    "src",
    /\/frames\/2$/,
  );

  expect(pageErrors).toEqual([]);
});

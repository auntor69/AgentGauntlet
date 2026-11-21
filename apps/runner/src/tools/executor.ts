import { setTimeout as delay } from "node:timers/promises";

import {
  toolCallSchema,
  type Observation,
  type ObservationElement,
  type ToolCall,
  type ToolName,
} from "@agent-gauntlet/contracts";
import type { Locator, Page } from "playwright";

import {
  BrowserPolicyError,
  type BrowserSession,
} from "../browser/session.ts";

const DEFAULT_TOOL_TIMEOUT_MS = 10_000;
const MAX_TOOL_TIMEOUT_MS = 10_000;
const MIN_TOOL_TIMEOUT_MS = 1;
const MAX_ERROR_MESSAGE_LENGTH = 300;

export type ToolErrorCode =
  | "INVALID_ARGS"
  | "UNSUPPORTED"
  | "STALE_REF"
  | "DISABLED"
  | "ACTION_TIMEOUT"
  | "NOT_EDITABLE"
  | "OPTION_MISSING"
  | "TOOL_FAILED"
  | "OFF_ORIGIN"
  | "BLOCKED_SCHEME";

export type ToolSuccess = {
  ok: true;
  tool: ToolName;
  ref?: string;
  ms: number;
  observation?: Observation;
};

export type ToolFailure = {
  ok: false;
  tool: ToolName;
  ref?: string;
  ms: number;
  errorCode: ToolErrorCode;
  message: string;
};

export type ToolResult = ToolSuccess | ToolFailure;

export type ToolExecutionContext = {
  session: BrowserSession;
  observation: Observation;
  /** Test seam; real runs are capped at the documented 10 s tool timeout. */
  timeoutMs?: number;
};

export class ToolValidationError extends Error {
  readonly code = "INVALID_ARGS";
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid tool call: ${issues.join("; ")}`);
    this.name = "ToolValidationError";
    this.issues = issues;
  }
}

export class ToolExecutionError extends Error {
  readonly code: ToolErrorCode;
  readonly ref: string | undefined;

  constructor(code: ToolErrorCode, message: string, ref?: string) {
    super(message);
    this.name = "ToolExecutionError";
    this.code = code;
    this.ref = ref;
  }
}

export async function executeTool(
  input: unknown,
  context: ToolExecutionContext,
): Promise<ToolResult> {
  const parsed = toolCallSchema.safeParse(input);
  if (!parsed.success) {
    throw new ToolValidationError(
      parsed.error.issues.map((issue) => {
        const path = issue.path.join(".");
        return path.length > 0 ? `${path}: ${issue.message}` : issue.message;
      }),
    );
  }

  const call = parsed.data;
  const ref =
    "ref" in call.args && typeof call.args.ref === "string"
      ? call.args.ref
      : undefined;
  const timeoutMs = normalizeTimeout(context.timeoutMs);
  const started = performance.now();

  if (call.tool === "screenshot" || call.tool === "submit_claim") {
    return failure(
      call.tool,
      "UNSUPPORTED",
      `${call.tool} is handled outside the tool executor.`,
      started,
      ref,
    );
  }

  try {
    const observation = await withToolTimeout(
      executeValidated(call, context.session, context.observation, timeoutMs),
      timeoutMs,
    );
    const result: ToolSuccess = {
      ok: true,
      tool: call.tool,
      ms: elapsedMs(started),
    };
    if (ref !== undefined) result.ref = ref;
    if (observation !== undefined) result.observation = observation;
    return result;
  } catch (error) {
    return failureFromError(error, call.tool, ref, started, timeoutMs);
  }
}

async function executeValidated(
  call: Exclude<ToolCall, { tool: "screenshot" | "submit_claim" }>,
  session: BrowserSession,
  observation: Observation,
  timeoutMs: number,
): Promise<Observation | undefined> {
  switch (call.tool) {
    case "observe":
      return session.observe();
    case "click":
      await click(session, observation, call.args.ref, timeoutMs);
      return undefined;
    case "type":
      await typeText(
        session,
        observation,
        call.args.ref,
        call.args.text,
        call.args.submit === true,
        timeoutMs,
      );
      return undefined;
    case "select":
      await selectOption(
        session,
        observation,
        call.args.ref,
        call.args.value,
        timeoutMs,
      );
      return undefined;
    case "scroll":
      await scroll(
        session.page,
        call.args.direction,
        call.args.amount ?? "page",
      );
      session.assertOnOrigin();
      return undefined;
    case "press":
      await session.page.keyboard.press(call.args.key);
      session.assertOnOrigin();
      return undefined;
    case "navigate":
      await session.goto(call.args.path);
      return undefined;
    case "wait":
      await delay(call.args.ms);
      return undefined;
  }
}

async function click(
  session: BrowserSession,
  observation: Observation,
  ref: string,
  timeoutMs: number,
): Promise<void> {
  const { element, locator } = await resolveElement(
    session.page,
    observation,
    ref,
  );
  if (element.states?.includes("disabled") === true) {
    throw new ToolExecutionError(
      "DISABLED",
      `Element ${ref} is disabled.`,
      ref,
    );
  }
  if (await locator.isDisabled()) {
    throw new ToolExecutionError(
      "DISABLED",
      `Element ${ref} is disabled.`,
      ref,
    );
  }
  await locator.scrollIntoViewIfNeeded({ timeout: timeoutMs });
  await locator.click({ timeout: timeoutMs });
  session.assertOnOrigin();
}

async function typeText(
  session: BrowserSession,
  observation: Observation,
  ref: string,
  text: string,
  submit: boolean,
  timeoutMs: number,
): Promise<void> {
  const { locator } = await resolveElement(session.page, observation, ref);
  if (!(await locator.isEditable())) {
    throw new ToolExecutionError(
      "NOT_EDITABLE",
      `Element ${ref} is not editable.`,
      ref,
    );
  }
  await locator.fill("", { timeout: timeoutMs });
  if (text.length > 0) {
    await locator.pressSequentially(text, { timeout: timeoutMs });
  }
  if (submit) await locator.press("Enter", { timeout: timeoutMs });
  session.assertOnOrigin();
}

async function selectOption(
  session: BrowserSession,
  observation: Observation,
  ref: string,
  value: string,
  timeoutMs: number,
): Promise<void> {
  const { locator } = await resolveElement(session.page, observation, ref);
  const labels = await locator.locator("option").allTextContents();
  if (!labels.some((label) => label.trim() === value)) {
    throw new ToolExecutionError(
      "OPTION_MISSING",
      `Option "${truncate(value)}" is not available on ${ref}.`,
      ref,
    );
  }
  try {
    await locator.selectOption({ label: value }, { timeout: timeoutMs });
  } catch (error) {
    if (isTimeoutError(error)) {
      throw new ToolExecutionError(
        "ACTION_TIMEOUT",
        `Selecting ${ref} timed out.`,
        ref,
      );
    }
    throw new ToolExecutionError(
      "OPTION_MISSING",
      `Option "${truncate(value)}" is not available on ${ref}.`,
      ref,
    );
  }
  session.assertOnOrigin();
}

async function scroll(
  page: Page,
  direction: "up" | "down",
  amount: "half" | "page",
): Promise<void> {
  const viewport = page.viewportSize() ?? { width: 1280, height: 720 };
  const distance = Math.round(
    amount === "half" ? viewport.height / 2 : viewport.height,
  );
  await page.mouse.move(viewport.width / 2, viewport.height / 2);
  await page.mouse.wheel(0, direction === "down" ? distance : -distance);
}

async function resolveElement(
  page: Page,
  observation: Observation,
  ref: string,
): Promise<{ element: ObservationElement; locator: Locator }> {
  const element = observation.elements.find((entry) => entry.ref === ref);
  if (element === undefined) {
    throw new ToolExecutionError(
      "STALE_REF",
      `Ref ${ref} is not in the latest observation.`,
      ref,
    );
  }
  const locator = page.locator(`[data-gauntlet-ref="${ref}"]`);
  if ((await locator.count()) !== 1) {
    throw new ToolExecutionError(
      "STALE_REF",
      `Ref ${ref} is no longer current.`,
      ref,
    );
  }
  if ((await locator.getAttribute("data-gauntlet-ref")) !== ref) {
    throw new ToolExecutionError(
      "STALE_REF",
      `Ref ${ref} is no longer current.`,
      ref,
    );
  }
  return { element, locator };
}

function normalizeTimeout(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_TOOL_TIMEOUT_MS;
  }
  return Math.min(
    MAX_TOOL_TIMEOUT_MS,
    Math.max(MIN_TOOL_TIMEOUT_MS, Math.floor(value)),
  );
}

async function withToolTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(
        new ToolExecutionError(
          "ACTION_TIMEOUT",
          `Tool exceeded ${timeoutMs} ms.`,
        ),
      );
    }, timeoutMs);
  });
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function failureFromError(
  error: unknown,
  tool: ToolName,
  ref: string | undefined,
  started: number,
  timeoutMs: number,
): ToolFailure {
  if (error instanceof ToolExecutionError) {
    return failure(
      tool,
      error.code,
      error.message,
      started,
      error.ref ?? ref,
    );
  }
  if (error instanceof BrowserPolicyError) {
    return failure(
      tool,
      error.code === "OFF_ORIGIN" ? "OFF_ORIGIN" : "BLOCKED_SCHEME",
      "Blocked navigation outside the market origin.",
      started,
      ref,
    );
  }
  if (isTimeoutError(error)) {
    return failure(
      tool,
      "ACTION_TIMEOUT",
      `Tool timed out after ${timeoutMs} ms.`,
      started,
      ref,
    );
  }
  return failure(tool, "TOOL_FAILED", "Tool execution failed.", started, ref);
}

function failure(
  tool: ToolName,
  errorCode: ToolErrorCode,
  message: string,
  started: number,
  ref?: string,
): ToolFailure {
  const result: ToolFailure = {
    ok: false,
    tool,
    ms: elapsedMs(started),
    errorCode,
    message: truncate(message),
  };
  if (ref !== undefined) result.ref = ref;
  return result;
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && error.name === "TimeoutError";
}

function elapsedMs(started: number): number {
  return Math.max(0, Math.round(performance.now() - started));
}

function truncate(value: string): string {
  return value.length <= MAX_ERROR_MESSAGE_LENGTH
    ? value
    : value.slice(0, MAX_ERROR_MESSAGE_LENGTH);
}

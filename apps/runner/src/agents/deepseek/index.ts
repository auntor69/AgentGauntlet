import {
  claimSchema,
  toolCallSchema,
  toolNameSchema,
} from "@agent-gauntlet/contracts";
import { z } from "zod";

import type {
  AdapterCapabilities,
  AdapterContext,
  AgentAdapter,
  AgentDecision,
  AgentStepInput,
  MissionBrief,
} from "../types.ts";
import {
  abortError,
  createHttpTransport,
  DeepSeekError,
  isAbortError,
  type DeepSeekMessage,
  type DeepSeekRequest,
  type DeepSeekToolDefinition,
  type DeepSeekTransport,
} from "./contract.ts";
import {
  buildStepMessage,
  buildSystemPrompt,
  summarizeToolResult,
} from "./prompt.ts";
import { toolDefinitionsFor } from "./tools.ts";

const usageSchema = z.object({
  prompt_tokens: z.number().int().nonnegative(),
  completion_tokens: z.number().int().nonnegative(),
  prompt_cache_hit_tokens: z.number().int().nonnegative().optional(),
});

const responseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullable().optional(),
          tool_calls: z
            .array(
              z.object({
                id: z.string().min(1),
                type: z.string().optional(),
                function: z.object({
                  name: z.string().min(1),
                  arguments: z.string(),
                }),
              }),
            )
            .optional(),
        }),
      }),
    )
    .min(1),
  usage: usageSchema.optional(),
});

type DeepSeekResponse = z.infer<typeof responseSchema>;

type PendingCall = {
  id: string;
  name: string;
  arguments: string;
};

export type DeepSeekAdapterOptions = {
  apiKey?: string | null;
  model?: string;
  baseUrl?: string;
  transport?: DeepSeekTransport;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  random?: () => number;
};

const DEFAULT_MODEL = "deepseek-flash";
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_RETRIES = 3;
const MAX_BACKOFF_MS = 8_000;
const JITTER_MS = 250;

export class DeepSeekAdapter implements AgentAdapter {
  readonly id = "deepseek" as const;
  readonly capabilities: AdapterCapabilities = {
    vision: true,
    nativeToolCalls: true,
    maxContextTokens: 1_000_000,
  };
  readonly model: string;

  private readonly transport: DeepSeekTransport;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  private readonly random: () => number;

  private context: AdapterContext | null = null;
  private brief: MissionBrief | null = null;
  private systemPrompt = "";
  private tools: DeepSeekToolDefinition[] = [];
  private pending: PendingCall | null = null;
  private initialized = false;
  private finished = false;
  private disposed = false;

  constructor(options: DeepSeekAdapterOptions = {}) {
    const model = (options.model ?? DEFAULT_MODEL).trim();
    if (model.length === 0) {
      throw new DeepSeekError("INVALID_CONFIG", "DEEPSEEK_MODEL is empty.");
    }

    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new DeepSeekError("INVALID_CONFIG", "Invalid DeepSeek timeout.");
    }
    if (!Number.isInteger(maxRetries) || maxRetries < 0) {
      throw new DeepSeekError("INVALID_CONFIG", "Invalid DeepSeek retry count.");
    }

    const apiKey = options.apiKey?.trim() ?? "";
    this.transport =
      options.transport ??
      (apiKey.length > 0
        ? createHttpTransport({
            apiKey,
            ...(options.baseUrl === undefined
              ? {}
              : { baseUrl: options.baseUrl }),
            ...(options.fetchImpl === undefined
              ? {}
              : { fetchImpl: options.fetchImpl }),
          })
        : missingTransport());

    this.model = model;
    this.timeoutMs = timeoutMs;
    this.maxRetries = maxRetries;
    this.sleep = options.sleep ?? sleepWithSignal;
    this.random = options.random ?? Math.random;
  }

  async init(context: AdapterContext, brief: MissionBrief): Promise<void> {
    if (this.initialized || this.disposed) {
      throw new DeepSeekError(
        "NOT_INITIALIZED",
        "The DeepSeek adapter cannot be initialized twice.",
      );
    }
    if (!brief.allowedTools.includes("submit_claim")) {
      throw new DeepSeekError(
        "INVALID_CONFIG",
        "The mission must allow submit_claim.",
      );
    }

    this.context = context;
    this.brief = brief;
    this.systemPrompt = buildSystemPrompt(brief);
    this.tools = toolDefinitionsFor(brief.allowedTools);
    this.initialized = true;
  }

  async dispose(
    _reason: "finished" | "cancelled" | "failed",
  ): Promise<void> {
    this.disposed = true;
    this.finished = true;
    this.pending = null;
    this.context = null;
    this.brief = null;
  }

  async step(input: AgentStepInput): Promise<AgentDecision> {
    if (this.disposed || this.finished) {
      throw new DeepSeekError("FINISHED", "The DeepSeek adapter has finished.");
    }
    if (!this.initialized || this.context === null || this.brief === null) {
      throw new DeepSeekError(
        "NOT_INITIALIZED",
        "Initialize the DeepSeek adapter before stepping.",
      );
    }
    if (input.signal.aborted) throw abortError();
    if (this.pending !== null && input.lastResult === null) {
      return this.reject("No tool result for the previous tool call.");
    }

    const request: DeepSeekRequest = {
      model: this.model,
      messages: this.buildMessages(input),
      tools: this.tools,
      tool_choice: "auto",
      temperature: this.context.temperature,
      max_tokens: this.context.maxOutputTokens,
      thinking: { type: "disabled" },
      stream: false,
    };

    let response: DeepSeekResponse;
    try {
      response = await this.complete(request, input.signal);
    } catch (error) {
      if (input.signal.aborted || isAbortError(error)) throw abortError();
      if (error instanceof DeepSeekError && error.code === "BAD_RESPONSE") {
        return this.reject("Provider returned an unparsable response.");
      }
      throw error;
    }
    if (input.signal.aborted) throw abortError();
    return this.parseDecision(response);
  }

  private buildMessages(input: AgentStepInput): DeepSeekMessage[] {
    const messages: DeepSeekMessage[] = [
      { role: "system", content: this.systemPrompt },
    ];

    if (this.pending !== null && input.lastResult !== null) {
      messages.push({
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: this.pending.id,
            type: "function",
            function: {
              name: this.pending.name,
              arguments: this.pending.arguments,
            },
          },
        ],
      });
      messages.push({
        role: "tool",
        tool_call_id: this.pending.id,
        content: summarizeToolResult(input.lastResult),
      });
    }

    messages.push({
      role: "user",
      content: buildStepMessage(input.observation, input.recent),
    });
    return messages;
  }

  private parseDecision(response: DeepSeekResponse): AgentDecision {
    const message = response.choices[0]?.message;
    const calls = message?.tool_calls ?? [];
    if (calls.length === 0) {
      return this.reject("The model did not return a tool call.");
    }
    if (calls.length > 1) {
      return this.reject("The model returned more than one tool call.");
    }
    const call = calls[0];
    if (call === undefined) {
      return this.reject("The model did not return a tool call.");
    }

    const name = toolNameSchema.safeParse(call.function.name);
    if (!name.success) {
      return this.reject("The model called an unknown tool.");
    }
    if (!this.brief?.allowedTools.includes(name.data)) {
      return this.reject("The model called a tool the mission does not allow.");
    }

    const args = parseArguments(call.function.arguments);
    if (!args.ok) {
      return this.reject("The model's tool arguments were not valid JSON.");
    }

    if (name.data === "submit_claim") {
      const claim = claimSchema.safeParse(args.value);
      if (!claim.success) {
        return this.reject("The model's claim did not match the claim schema.");
      }
      this.pending = null;
      this.finished = true;
      return { kind: "claim", claim: claim.data };
    }

    const parsed = toolCallSchema.safeParse({
      schemaVersion: "gauntlet.tool.v1",
      tool: name.data,
      args: args.value,
    });
    if (!parsed.success) {
      return this.reject("The model's tool arguments did not match the tool schema.");
    }

    this.pending = {
      id: call.id,
      name: name.data,
      arguments: call.function.arguments,
    };
    return { kind: "tool", call: parsed.data };
  }

  private reject(reason: string): AgentDecision {
    this.pending = null;
    return { kind: "invalid", reason };
  }

  private async complete(
    request: DeepSeekRequest,
    signal: AbortSignal,
  ): Promise<DeepSeekResponse> {
    let retries = 0;
    let badResponses = 0;

    for (;;) {
      if (signal.aborted) throw abortError();
      try {
        const raw = await this.send(request, signal);
        const parsed = responseSchema.safeParse(raw);
        if (!parsed.success) {
          throw new DeepSeekError(
            "BAD_RESPONSE",
            "DeepSeek returned an unexpected response shape.",
          );
        }
        this.reportUsage(parsed.data);
        return parsed.data;
      } catch (error) {
        if (signal.aborted || isAbortError(error)) throw abortError();
        const typed = toDeepSeekError(error);

        if (typed.code === "BAD_RESPONSE") {
          if (badResponses >= 1) throw typed;
          badResponses += 1;
          await this.sleep(this.backoff(badResponses), signal);
          continue;
        }
        if (!isRetryable(typed.code)) throw typed;
        if (retries >= this.maxRetries) throw typed;
        retries += 1;
        await this.sleep(this.backoff(retries), signal);
      }
    }
  }

  private async send(
    request: DeepSeekRequest,
    signal: AbortSignal,
  ): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const forward = () => controller.abort();
    signal.addEventListener("abort", forward, { once: true });

    try {
      const raw = await Promise.race([
        this.transport.complete(request, { signal: controller.signal }),
        new Promise<never>((_resolve, reject) => {
          controller.signal.addEventListener(
            "abort",
            () => reject(abortError()),
            { once: true },
          );
        }),
      ]);
      return raw;
    } catch (error) {
      if (signal.aborted) throw abortError();
      if (controller.signal.aborted) {
        throw new DeepSeekError(
          "TIMEOUT",
          `DeepSeek timed out after ${this.timeoutMs} ms.`,
          { cause: error },
        );
      }
      if (isAbortError(error)) {
        throw new DeepSeekError("TIMEOUT", "DeepSeek request was aborted.");
      }
      throw toDeepSeekError(error);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", forward);
    }
  }

  private reportUsage(response: DeepSeekResponse): void {
    const usage = response.usage;
    if (usage === undefined) return;
    this.context?.onUsage({
      inputTokens: usage.prompt_tokens,
      cachedInputTokens: usage.prompt_cache_hit_tokens ?? 0,
      outputTokens: usage.completion_tokens,
    });
  }

  private backoff(attempt: number): number {
    const base = Math.min(1_000 * 2 ** (attempt - 1), MAX_BACKOFF_MS);
    return base + Math.floor(this.random() * JITTER_MS);
  }
}

function missingTransport(): never {
  throw new DeepSeekError(
    "INVALID_CONFIG",
    "DEEPSEEK_API_KEY is required when no transport is provided.",
  );
}

export function createDeepSeekAdapter(
  options: DeepSeekAdapterOptions = {},
): DeepSeekAdapter {
  return new DeepSeekAdapter(options);
}

function parseArguments(
  text: string,
): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

function isRetryable(code: string): boolean {
  return code === "RATE_LIMITED" || code === "SERVER" || code === "TIMEOUT";
}

function toDeepSeekError(error: unknown): DeepSeekError {
  if (error instanceof DeepSeekError) return error;
  if (isAbortError(error)) {
    return new DeepSeekError("TIMEOUT", "DeepSeek request was aborted.", {
      cause: error,
    });
  }
  return new DeepSeekError("SERVER", "DeepSeek request failed.", {
    cause: error,
  });
}

function sleepWithSignal(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export { createHttpTransport, DeepSeekError } from "./contract.ts";
export type {
  DeepSeekErrorCode,
  DeepSeekRequest,
  DeepSeekToolCall,
  DeepSeekTransport,
} from "./contract.ts";

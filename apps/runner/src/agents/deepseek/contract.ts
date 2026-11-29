export type DeepSeekErrorCode =
  | "AUTH"
  | "QUOTA"
  | "RATE_LIMITED"
  | "SERVER"
  | "TIMEOUT"
  | "BAD_RESPONSE"
  | "INVALID_CONFIG"
  | "NOT_INITIALIZED"
  | "FINISHED";

export class DeepSeekError extends Error {
  readonly code: DeepSeekErrorCode;

  constructor(code: DeepSeekErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "DeepSeekError";
    this.code = code;
  }
}

export type DeepSeekToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

export type DeepSeekToolDefinition = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

export type DeepSeekMessage =
  | { role: "system" | "user"; content: string }
  | {
      role: "assistant";
      content: string | null;
      tool_calls?: DeepSeekToolCall[];
    }
  | { role: "tool"; tool_call_id: string; content: string };

export type DeepSeekRequest = {
  model: string;
  messages: DeepSeekMessage[];
  tools: DeepSeekToolDefinition[];
  tool_choice: "auto";
  temperature: number;
  max_tokens: number;
  thinking: { type: "disabled" };
  stream: false;
};

export type DeepSeekTransport = {
  complete(
    request: DeepSeekRequest,
    options: { signal: AbortSignal },
  ): Promise<unknown>;
};

export type HttpTransportOptions = {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
};

const DEFAULT_BASE_URL = "https://api.deepseek.com";

export function createHttpTransport(
  options: HttpTransportOptions,
): DeepSeekTransport {
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const apiKey = options.apiKey;

  return {
    async complete(request, { signal }) {
      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(request),
          signal,
        });
      } catch (error) {
        throw new DeepSeekError("SERVER", "DeepSeek request failed.", {
          cause: error,
        });
      }

      const text = await response.text();
      if (!response.ok) {
        throw new DeepSeekError(
          statusCode(response.status),
          `DeepSeek returned HTTP ${response.status}.`,
        );
      }
      if (text.length === 0) {
        throw new DeepSeekError("BAD_RESPONSE", "DeepSeek returned an empty body.");
      }
      try {
        return JSON.parse(text) as unknown;
      } catch (error) {
        throw new DeepSeekError(
          "BAD_RESPONSE",
          `DeepSeek returned unparsable JSON (${text.length} chars).`,
          { cause: error },
        );
      }
    },
  };
}

function statusCode(status: number): DeepSeekErrorCode {
  if (status === 401 || status === 403) return "AUTH";
  if (status === 402) return "QUOTA";
  if (status === 429) return "RATE_LIMITED";
  if (status === 408) return "TIMEOUT";
  if (status >= 500) return "SERVER";
  return "BAD_RESPONSE";
}

export function abortError(): Error {
  const error = new Error("DeepSeek adapter aborted.");
  error.name = "AbortError";
  return error;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}


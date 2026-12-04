import type { ToolName } from "@agent-gauntlet/contracts";

import type { DeepSeekToolDefinition } from "./contract.ts";

const ref = {
  type: "string",
  pattern: "^e[1-9][0-9]*$",
  description: "Element ref from the current observation, such as e4.",
};

const path = {
  type: "string",
  description: "Path on the market origin starting with /, such as /cart.",
};

// Screenshot execution is deferred (T2.3), so it is not an advertisable tool.
type AdvertisedToolName = Exclude<ToolName, "screenshot">;

const tools: Record<
  AdvertisedToolName,
  { description: string; parameters: Record<string, unknown> }
> = {
  observe: {
    description: "Return a fresh observation of the current page.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  click: {
    description: "Click the referenced element.",
    parameters: {
      type: "object",
      properties: { ref },
      required: ["ref"],
      additionalProperties: false,
    },
  },
  type: {
    description: "Type text into an input, optionally pressing Enter.",
    parameters: {
      type: "object",
      properties: {
        ref,
        text: { type: "string", maxLength: 500 },
        submit: { type: "boolean" },
      },
      required: ["ref", "text"],
      additionalProperties: false,
    },
  },
  select: {
    description: "Choose an option in a select control by visible value.",
    parameters: {
      type: "object",
      properties: { ref, value: { type: "string", minLength: 1 } },
      required: ["ref", "value"],
      additionalProperties: false,
    },
  },
  scroll: {
    description: "Scroll the page up or down.",
    parameters: {
      type: "object",
      properties: {
        direction: { type: "string", enum: ["up", "down"] },
        amount: { type: "string", enum: ["half", "page"] },
      },
      required: ["direction"],
      additionalProperties: false,
    },
  },
  press: {
    description: "Press an allowlisted key.",
    parameters: {
      type: "object",
      properties: {
        key: { type: "string", enum: ["Enter", "Escape", "Tab"] },
      },
      required: ["key"],
      additionalProperties: false,
    },
  },
  navigate: {
    description: "Navigate to a path on the market origin.",
    parameters: {
      type: "object",
      properties: { path },
      required: ["path"],
      additionalProperties: false,
    },
  },
  wait: {
    description: "Wait between 0 and 2000 ms.",
    parameters: {
      type: "object",
      properties: { ms: { type: "integer", minimum: 0, maximum: 2000 } },
      required: ["ms"],
      additionalProperties: false,
    },
  },
  submit_claim: {
    description:
      "End the run with a claim about what you achieved. Only the verifier decides success.",
    parameters: {
      type: "object",
      properties: {
        schemaVersion: { type: "string", const: "gauntlet.claim.v1" },
        outcome: { type: "string", enum: ["success", "failure", "partial"] },
        summary: { type: "string", minLength: 1, maxLength: 500 },
        evidence: {
          type: "array",
          maxItems: 5,
          items: {
            type: "object",
            properties: { url: path, note: { type: "string" } },
            required: ["url", "note"],
            additionalProperties: false,
          },
        },
      },
      required: ["schemaVersion", "outcome", "summary", "evidence"],
      additionalProperties: false,
    },
  },
};

function isAdvertisedTool(name: ToolName): name is AdvertisedToolName {
  return name !== "screenshot";
}

export function toolDefinitionsFor(
  allowedTools: readonly ToolName[],
): DeepSeekToolDefinition[] {
  return allowedTools.filter(isAdvertisedTool).map((name) => ({
    type: "function",
    function: {
      name,
      description: tools[name].description,
      parameters: tools[name].parameters,
    },
  }));
}

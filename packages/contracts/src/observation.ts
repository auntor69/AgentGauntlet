import { z } from "zod";

import { elementRefSchema } from "./primitives.ts";

export const observationElementStateSchema = z.enum([
  "disabled",
  "checked",
  "expanded",
  "selected",
]);

export const observationElementSchema = z.strictObject({
  ref: elementRefSchema,
  role: z.string().min(1),
  name: z.string().max(300),
  value: z.string().max(300).optional(),
  states: z.array(observationElementStateSchema).max(4).optional(),
  level: z.number().int().min(1).max(6).optional(),
});

export const observationStateSchema = z.strictObject({
  cartItems: z.number().int().nonnegative().nullable(),
  subtotalCents: z.number().int().nonnegative().nullable(),
  notice: z.string().nullable(),
});

export const observationSchema = z.strictObject({
  schemaVersion: z.literal("gauntlet.observation.v1"),
  url: z.string().min(1),
  title: z.string(),
  state: observationStateSchema,
  elements: z.array(observationElementSchema).max(120),
  counts: z.strictObject({
    interactiveShown: z.number().int().nonnegative(),
    interactiveTotal: z.number().int().nonnegative(),
    textChars: z.number().int().nonnegative(),
  }),
  text: z.string().max(1500),
  truncated: z.boolean(),
});

export type ObservationElementState = z.infer<
  typeof observationElementStateSchema
>;
export type ObservationElement = z.infer<typeof observationElementSchema>;
export type ObservationState = z.infer<typeof observationStateSchema>;
export type Observation = z.infer<typeof observationSchema>;

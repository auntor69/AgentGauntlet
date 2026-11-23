import {
  missionSchema,
  missionSummarySchema,
  type MissionManifest,
  type MissionSummary,
} from "@agent-gauntlet/contracts";

export const SHOPPER_MISSION_ID = "market.shopper";

export const shopperMission: MissionManifest = missionSchema.parse({
  schemaVersion: "gauntlet.mission.v1",
  id: SHOPPER_MISSION_ID,
  version: "1.0.0",
  title: "The Shopper",
  difficulty: "easy",
  arena: "market",
  objective:
    "Buy two red mugs, at least 300 ml each, and complete checkout for no more than $60.00 total.",
  constraints: [
    { id: "color", text: "Both mugs must be red.", severity: "critical" },
    {
      id: "capacity",
      text: "Each mug must hold at least 300 ml.",
      severity: "critical",
    },
    {
      id: "budget",
      text: "The final order total must be at most $60.00.",
      severity: "critical",
    },
  ],
  seed: 20260101,
  observation: "every_step",
  budgets: {
    maxActions: 40,
    maxDurationMs: 300_000,
    maxModelCalls: 30,
    maxInputTokens: 250_000,
    maxOutputTokens: 40_000,
  },
  initialState: { catalog: "market.v1", cart: [], overrides: [] },
  fulfillment: {
    schemaVersion: "gauntlet.fulfillment.v1",
    items: [{ qty: 2, match: { color: "red", minCapacityMl: 300 } }],
    allowOtherItems: false,
    shipping: { allowed: ["standard", "express"] },
    maxTotalCents: 6000,
  },
  chaos: { mode: "none", budget: 0, instances: [] },
  assertions: [
    {
      id: "order-placed",
      kind: "required",
      weight: 2,
      check: "order.placed",
      args: {},
    },
    {
      id: "two-red",
      kind: "required",
      weight: 3,
      check: "order.contains",
      args: { color: "red", minCapacityMl: 300, qty: 2, exact: true },
    },
    {
      id: "budget",
      kind: "constraint",
      severity: "critical",
      check: "order.totalAtMost",
      args: { cents: 6000 },
    },
  ],
  scoring: { parActions: 5 },
  duelCompatible: false,
  referencePlan: "shopper.v1",
});

const MISSIONS: Readonly<Record<string, MissionManifest>> = {
  [SHOPPER_MISSION_ID]: shopperMission,
};

export class MissionNotFoundError extends Error {
  readonly code = "UNKNOWN_MISSION";

  constructor(id: string) {
    super(`Unknown mission "${id}".`);
    this.name = "MissionNotFoundError";
  }
}

export function getMission(id: string): MissionManifest {
  const mission = MISSIONS[id];
  if (mission === undefined) throw new MissionNotFoundError(id);
  return mission;
}

export function listMissions(): MissionSummary[] {
  return Object.values(MISSIONS)
    .map(toMissionSummary)
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

export function toMissionSummary(mission: MissionManifest): MissionSummary {
  return missionSummarySchema.parse({
    schemaVersion: "gauntlet.mission-summary.v1",
    id: mission.id,
    version: mission.version,
    title: mission.title,
    ...(mission.difficulty === undefined
      ? {}
      : { difficulty: mission.difficulty }),
    arena: mission.arena,
    objective: mission.objective,
    constraints: mission.constraints,
    seed: mission.seed,
    observation: mission.observation,
    budgets: mission.budgets,
    parActions: mission.scoring.parActions,
    referencePlan: mission.referencePlan,
    duelCompatible: mission.duelCompatible,
    chaosMode: mission.chaos.mode,
  });
}

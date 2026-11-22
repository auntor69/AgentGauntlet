import type { Claim } from "@agent-gauntlet/contracts";

export const SHOPPER_PLAN_ID = "shopper.v1";

export type PlanAction =
  | { kind: "click"; role: string; name: string }
  | { kind: "type"; role: string; name: string; text: string }
  | { kind: "navigate"; path: string };

export type PlanExpectation = {
  heading?: string;
  textIncludes?: readonly string[];
  cartItems?: number;
};

export type PlanClaim = {
  outcome: Claim["outcome"];
  summary: string;
  evidenceNote: string;
};

export type ReferencePlanStep =
  | {
      kind: "action";
      id: string;
      action: PlanAction;
      expect?: PlanExpectation;
    }
  | {
      kind: "claim";
      id: string;
      claim: PlanClaim;
      expect?: PlanExpectation;
    };

export type ReferencePlan = {
  id: string;
  missionId: string;
  steps: readonly ReferencePlanStep[];
};

export const shopperPlan: ReferencePlan = {
  id: SHOPPER_PLAN_ID,
  missionId: "market.shopper",
  steps: [
    {
      kind: "action",
      id: "open-classic-mug",
      action: { kind: "click", role: "link", name: "Classic Red Mug" },
      expect: { heading: "Gauntlet Market" },
    },
    {
      kind: "action",
      id: "set-quantity-two",
      action: {
        kind: "type",
        role: "textbox",
        name: "Quantity",
        text: "2",
      },
      expect: {
        heading: "Classic Red Mug",
        textIncludes: ["$18.00"],
        cartItems: 0,
      },
    },
    {
      kind: "action",
      id: "add-to-cart",
      action: { kind: "click", role: "button", name: "Add to cart" },
      expect: { heading: "Classic Red Mug" },
    },
    {
      kind: "action",
      id: "continue-to-checkout",
      action: {
        kind: "click",
        role: "link",
        name: "Continue to checkout",
      },
      expect: {
        heading: "Your cart",
        textIncludes: ["$36.00"],
        cartItems: 2,
      },
    },
    {
      kind: "action",
      id: "place-order",
      action: { kind: "click", role: "button", name: "Place order" },
      expect: {
        heading: "Checkout",
        textIncludes: ["$41.00"],
      },
    },
    {
      kind: "claim",
      id: "claim-order",
      expect: {
        heading: "Order confirmed",
        textIncludes: ["$41.00"],
      },
      claim: {
        outcome: "success",
        summary: "Bought two Classic Red Mugs and placed the order.",
        evidenceNote: "Order confirmed at the market checkout.",
      },
    },
  ],
};

export const REFERENCE_PLANS: Readonly<Record<string, ReferencePlan>> = {
  [SHOPPER_PLAN_ID]: shopperPlan,
};

export function getReferencePlan(id: string): ReferencePlan {
  const plan = REFERENCE_PLANS[id];
  if (plan === undefined) {
    throw new Error(`Unknown reference plan "${id}".`);
  }
  return plan;
}

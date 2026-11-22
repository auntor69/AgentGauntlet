import {
  checkArgsSchemas,
  type Assertion,
  type MarketState,
  type Order,
  type OrderLine,
} from "@agent-gauntlet/contracts";

import { EvaluationError } from "./errors.ts";

export type AssertionEvaluation = {
  assertionId: string;
  kind: Assertion["kind"];
  passed: boolean;
  weight: number;
  points: number;
  observed: unknown;
  expected: unknown;
};

const SEVERITY_DEDUCTION = {
  critical: 10,
  major: 5,
  minor: 2,
} as const;

export function deductionForSeverity(
  severity: Assertion["severity"],
): number {
  return SEVERITY_DEDUCTION[severity ?? "minor"];
}

export function evaluateAssertion(
  assertion: Assertion,
  finalState: MarketState,
): AssertionEvaluation {
  const outcome = evaluateCheck(assertion, finalState);
  const weight =
    assertion.kind === "required" ? (assertion.weight ?? 0) : 0;
  const deduction =
    assertion.kind === "constraint" && !outcome.passed
      ? deductionForSeverity(assertion.severity)
      : 0;
  const points =
    assertion.kind === "required" && outcome.passed
      ? weight
      : assertion.kind === "constraint"
        ? -deduction
        : 0;

  return {
    assertionId: assertion.id,
    kind: assertion.kind,
    passed: outcome.passed,
    weight,
    points,
    observed: outcome.observed,
    expected: outcome.expected,
  };
}

function evaluateCheck(
  assertion: Assertion,
  finalState: MarketState,
): Pick<AssertionEvaluation, "passed" | "observed" | "expected"> {
  switch (assertion.check) {
    case "order.placed": {
      checkArgsSchemas["order.placed"].parse(assertion.args);
      return {
        passed:
          finalState.orders.length === 1 &&
          finalState.orders[0] !== undefined &&
          finalState.orders[0].id.length > 0,
        observed: {
          confirmedOrders: finalState.orders.length,
          orderIds: finalState.orders.map((order) => order.id),
        },
        expected: { confirmedOrders: 1 },
      };
    }

    case "order.contains": {
      const args = checkArgsSchemas["order.contains"].parse(assertion.args);
      const order = exactlyOneOrder(finalState);
      const catalog = new Map(
        finalState.catalog.map((item) => [item.sku, item] as const),
      );
      const lines = order?.lines ?? [];
      const matches = (line: OrderLine): boolean => {
        const item = catalog.get(line.sku);
        if (item === undefined) return false;
        if (args.color !== undefined && item.color !== args.color) {
          return false;
        }
        if (
          args.minCapacityMl !== undefined &&
          item.capacityMl < args.minCapacityMl
        ) {
          return false;
        }
        return true;
      };
      const matchingQty = lines
        .filter(matches)
        .reduce((sum, line) => sum + line.qty, 0);
      const totalQty = lines.reduce((sum, line) => sum + line.qty, 0);
      const passed =
        order !== null &&
        (args.exact === true
          ? matchingQty === args.qty && totalQty === args.qty
          : matchingQty >= args.qty);

      return {
        passed,
        observed: {
          orderId: order?.id ?? null,
          items: lines.map((line) => {
            const item = catalog.get(line.sku);
            return {
              sku: line.sku,
              qty: line.qty,
              color: item?.color ?? null,
              capacityMl: item?.capacityMl ?? null,
            };
          }),
        },
        expected: {
          qty: args.qty,
          color: args.color ?? null,
          minCapacityMl: args.minCapacityMl ?? null,
          exact: args.exact === true,
        },
      };
    }

    case "order.totalAtMost": {
      const args = checkArgsSchemas["order.totalAtMost"].parse(assertion.args);
      const order = exactlyOneOrder(finalState);
      return {
        passed: order !== null && order.totalCents <= args.cents,
        observed: {
          orderId: order?.id ?? null,
          totalCents: order?.totalCents ?? null,
        },
        expected: { maxCents: args.cents },
      };
    }

    default:
      throw new EvaluationError(
        "UNSUPPORTED_CHECK",
        `Evaluator check "${assertion.check}" is not implemented.`,
      );
  }
}

function exactlyOneOrder(finalState: MarketState): Order | null {
  return finalState.orders.length === 1
    ? (finalState.orders[0] ?? null)
    : null;
}

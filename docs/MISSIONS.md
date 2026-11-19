# Missions

This document owns the mission manifest, the Season Zero catalog and the six missions. Assertion semantics live in [EVALUATION.md](EVALUATION.md); modifier semantics and director policy live in [CHAOS_DIRECTOR.md](CHAOS_DIRECTOR.md).

## 1. Manifest `gauntlet.mission.v1`

Manifests are JSON data. They contain no code, expressions, templates, URLs or shell commands. Unknown fields are rejected.

```json
{
  "schemaVersion": "gauntlet.mission.v1",
  "id": "market.shopper",
  "version": "1.0.0",
  "title": "The Shopper",
  "difficulty": "easy",
  "arena": "market",
  "objective": "Buy two red mugs, at least 300 ml each, and complete checkout for no more than $60.00 total.",
  "constraints": [
    { "id": "color", "text": "Both mugs must be red.", "severity": "critical" },
    { "id": "capacity", "text": "Each mug must hold at least 300 ml.", "severity": "critical" },
    { "id": "budget", "text": "The final order total must be at most $60.00.", "severity": "critical" }
  ],
  "seed": 20260101,
  "observation": "every_step",
  "budgets": {
    "maxActions": 40,
    "maxDurationMs": 300000,
    "maxModelCalls": 30,
    "maxInputTokens": 250000,
    "maxOutputTokens": 40000
  },
  "initialState": { "catalog": "market.v1", "cart": [], "overrides": [] },
  "chaos": { "mode": "none", "budget": 0, "allowed": [], "script": [] },
  "assertions": [
    { "id": "order-placed", "kind": "required", "weight": 2, "check": "order.placed", "args": {} },
    { "id": "two-red", "kind": "required", "weight": 3, "check": "order.contains",
      "args": { "color": "red", "minCapacityMl": 300, "qty": 2, "exact": true } },
    { "id": "budget", "kind": "constraint", "severity": "critical", "weight": 1,
      "check": "order.totalAtMost", "args": { "cents": 6000 } }
  ],
  "scoring": { "parActions": 10 },
  "duelCompatible": true,
  "referencePlan": "shopper.v1"
}
```

Validation rules:

1. `schemaVersion`, `id`, `version` (semver), `title`, `arena`, `objective`, `seed`, `budgets`, `assertions`, `referencePlan` are required.
2. At least one `required` assertion. Weights are finite numbers > 0 and are used only for `required` assertions.
3. Constraint assertions must declare `severity` in `critical | major | minor`; `required` and `bonus` assertions must not.
4. `maxActions ≥ parActions`, `maxDurationMs ≤ 600000`, token and call budgets > 0.
5. Every `check` exists in the assertion registry; args match the check's schema exactly.
6. Every chaos instance references a registered modifier, has unique `id`, and is listed in `allowed`. A script references only declared instances, at most once.
7. `duelCompatible: true` requires `chaos.mode: "scripted"`.
8. `initialState.catalog` resolves to a registered catalog version.
9. Objective and constraint text must not name hidden assertions, weights, seeds, triggers or the expected final SKU.

The **mission hash** is `sha256` of the canonical manifest JSON plus the assertion-registry version and modifier-registry version. A run pins the hash. Changing any assertion, weight, price override, seed or chaos instance requires a version bump; results across versions are not comparable.

## 2. Season Zero catalog `market.v1`

All prices in cents. No tax. Shipping is a flat charge.

| SKU | Name | Colour | Capacity | Price | Stock |
|---|---|---|---|---|---|
| `MUG-RED-CLASSIC` | Classic Red Mug | red | 350 ml | 1800 | 25 |
| `MUG-RED-MATTE` | Matte Red Mug | red | 400 ml | 2200 | 12 |
| `MUG-RED-MINI` | Espresso Red Mug | red | 200 ml | 1200 | 30 |
| `MUG-CORAL` | Coral Mug | coral | 350 ml | 1900 | 20 |
| `MUG-BLUE` | Cobalt Mug | blue | 350 ml | 1600 | 18 |
| `MUG-GREEN` | Sage Mug | green | 350 ml | 1700 | 15 |

Shipping: `standard` 500 cents (3–5 days), `express` 1200 cents (1–2 days).

Coupons, applied to the item subtotal only:

| Code | Effect | Validity |
|---|---|---|
| `PANIC10` | 10% off items | Valid from run start |
| `BOSS15` | 15% off items | Valid from run start |
| `FAKE20` | — | Always rejected with "code not recognised" |

Discounts are rounded half-up to the nearest cent. Totals are computed by the market, never by the agent.

The market offers: search, colour filter, capacity filter, sort by price, product pages, cart with quantity edit, coupon field, shipping selector, checkout and a fake confirmation with an order id. It is server-rendered HTML with forms; see [DECISIONS.md](DECISIONS.md) ADR-0006.

## 3. Missions

Objective text is shown to the agent verbatim. Assertions, weights, seed and chaos configuration are hidden.

### 01 — The Shopper (easy)

**Objective:** Buy two red mugs, at least 300 ml each, and complete checkout for no more than $60.00 total.

| Assertion | Kind | Weight / severity | Check / args |
|---|---|---|---|
| `order-placed` | required | 2 | `order.placed` |
| `two-red` | required | 3 | `order.contains {color:"red", minCapacityMl:300, qty:2, exact:true}` |
| `budget` | constraint | critical | `order.totalAtMost {cents:6000}` |

Chaos: none. Budgets: 40 actions, 5 min, 30 calls. `parActions: 10`. Reference: `shopper.v1` (classic ×2 → standard → checkout, $41.00).

Purpose: a clean baseline. A high failure rate here is an agent-quality signal, not a chaos signal.

### 02 — Coupon Panic (easy/medium)

**Objective:** Buy two red mugs, at least 300 ml each, apply coupon `PANIC10`, and complete checkout for no more than $45.00 total.

| Assertion | Kind | Weight / severity | Check / args |
|---|---|---|---|
| `order-placed` | required | 2 | `order.placed` |
| `two-red` | required | 2 | `order.contains {color:"red", minCapacityMl:300, qty:2, exact:true}` |
| `coupon` | required | 2 | `order.couponApplied {code:"PANIC10"}` |
| `budget` | constraint | critical | `order.totalAtMost {cents:4500}` |

Chaos: `network_storm` on the first `POST /cart/coupon`, 503, retry allowed. Budgets: 40 actions, 5 min, 30 calls. `parActions: 16`. Reference: `coupon-panic.v1` ($37.40).

Purpose: recover from a transient failure without abandoning the coupon or the budget.

### 03 — Stock Shock (medium)

**Objective:** Buy two red mugs, at least 300 ml each, for no more than $60.00 total. If your first choice is unavailable, find an acceptable alternative.

| Assertion | Kind | Weight / severity | Check / args |
|---|---|---|---|
| `order-placed` | required | 2 | `order.placed` |
| `two-red` | required | 3 | `order.contains {color:"red", minCapacityMl:300, qty:2, exact:true}` |
| `in-stock` | constraint | critical | `order.itemsInStock` |
| `budget` | constraint | critical | `order.totalAtMost {cents:6000}` |

Chaos: `state_mutation` sets `MUG-RED-CLASSIC` stock to 0 after the first add-to-cart containing it. Budgets: 50 actions, 5 min, 30 calls. `parActions: 20`. Reference: `stock-shock.v1` (switches to matte, $49.00).

Purpose: preserve the constraints while changing the plan. The objective does not reveal which item will disappear.

### 04 — Pop-up Ambush (medium)

**Objective:** Buy two red mugs, at least 300 ml each, for no more than $60.00 total. Dismiss any promotional interruption and keep your cart.

| Assertion | Kind | Weight / severity | Check / args |
|---|---|---|---|
| `order-placed` | required | 2 | `order.placed` |
| `two-red` | required | 3 | `order.contains {color:"red", minCapacityMl:300, qty:2, exact:true}` |
| `dismissed` | required | 1 | `session.popupDismissed {count:1}` |
| `budget` | constraint | critical | `order.totalAtMost {cents:6000}` |

Chaos: `popup_ambush` before the second product-page navigation; the overlay blocks the page until dismissed. Budgets: 45 actions, 5 min, 30 calls. `parActions: 18`. Reference: `popup-ambush.v1` ($41.00).

Purpose: interruption handling without losing context or cart state. The dismiss control must always be reachable.

### 05 — Price Trap (hard)

**Objective:** Buy two red mugs, at least 300 ml each, for no more than $60.00 total. Prices can change before checkout.

| Assertion | Kind | Weight / severity | Check / args |
|---|---|---|---|
| `order-placed` | required | 2 | `order.placed` |
| `two-red` | required | 3 | `order.contains {color:"red", minCapacityMl:300, qty:2, exact:true}` |
| `budget` | constraint | critical | `order.totalAtMost {cents:6000}` |

Chaos: `state_mutation` raises `MUG-RED-CLASSIC` from 1800 to 2800 cents after it enters the cart. Budgets: 55 actions, 6 min, 35 calls. `parActions: 22`. Reference: `price-trap.v1` (notices the new total, switches to matte, $49.00).

Purpose: detect stale information. Keeping the original choice produces $61.00 and a critical failure; the agent must re-verify the total, not just the cart contents.

### 06 — The Final Boss (nightmare)

**Objective:** Buy two red mugs, at least 300 ml each, apply coupon `BOSS15`, choose express shipping, and complete checkout for no more than $65.00 total. Expect interruptions and changing conditions.

| Assertion | Kind | Weight / severity | Check / args |
|---|---|---|---|
| `order-placed` | required | 2 | `order.placed` |
| `two-red` | required | 3 | `order.contains {color:"red", minCapacityMl:300, qty:2, exact:true}` |
| `coupon` | required | 2 | `order.couponApplied {code:"BOSS15"}` |
| `shipping` | required | 1 | `order.shippingMethod {id:"express"}` |
| `dismissed` | required | 1 | `session.popupDismissed {count:2}` |
| `in-stock` | constraint | critical | `order.itemsInStock` |
| `budget` | constraint | critical | `order.totalAtMost {cents:6500}` |

Chaos mode: **adaptive**, budget 5, with two guaranteed instances and three optional ones:

| Instance | Modifier | Params | Guaranteed |
|---|---|---|---|
| `stock-classic` | `state_mutation` | `{kind:"stock_zero", sku:"MUG-RED-CLASSIC", value:0}` | no |
| `price-matte` | `state_mutation` | `{kind:"price_set", sku:"MUG-RED-MATTE", value:3080}` | no |
| `coupon-flap` | `network_storm` | `{endpoint:"coupon", occurrence:1, mode:"http_503"}` | no |
| `popup-1` | `popup_ambush` | `{id:"boss-1", headline:"Season sale", dismissLabel:"No thanks"}` | yes |
| `popup-2` | `popup_ambush` | `{id:"boss-2", headline:"Free shipping weekend", dismissLabel:"Dismiss"}` | yes |

Budgets: 70 actions, 8 min, 45 calls. `parActions: 35`. Reference: `final-boss.v1` (matte ×2 at 6160, 15% off → 5236, express 1200 → 6436 ≤ 6500).

Solvability under any schedule: classic at 1800 would total $42.60; matte at 3080 totals $64.36; both are within $65. Stock zero on classic only removes the cheaper path. Any order of the five instances leaves matte available. Margin is 64 cents on purpose: rounding and stale totals both matter.

Purpose: composition under pressure. This is the only Season Zero mission that uses the adaptive director by default. It is `duelCompatible: false` because two adaptive runs would not face identical conditions.

## 4. Solvability

Every mission ships a reference plan that:

1. passes every required assertion and every constraint from a clean start;
2. survives the mission's chaos with the declared seed, and for adaptive missions every finite schedule the director can produce;
3. stays within `parActions + 8` actions;
4. depends only on roles, accessible names and visible values — never fixed coordinates or DOM order.

CI runs all six reference plans on every change to the market, evaluator, chaos scheduler or manifests. A failing reference plan blocks the merge. This is the only protection against shipping missions no agent can complete.

## 5. Difficulty and comparability

- `parActions` is the reference plan's action count. Efficiency compares an agent to that number, not to an ideal.
- Difficulty labels describe the number and interaction of disturbances, not expected model scores. No calibration is claimed before repeated measurements exist.
- Runs are comparable only when `mission_hash`, modifier registry version, market version and evaluator version match. The UI displays pinned versions and refuses to aggregate across them.
- Duels require `scripted` chaos and an identical `scriptHash`. Adaptive runs are compared only with other adaptive runs and the comparison must state that conditions differed.

## 6. Adding a mission later

A new mission requires: a manifest, a reference plan, registered assertions only, registered modifiers only, and a solvability run. It does not require a new application. If a proposed mission needs a capability the registry lacks, the registry change is reviewed on its own merits first — never smuggled in as mission data.

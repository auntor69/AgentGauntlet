# Missions

This document owns the mission manifest, the fulfillment spec, the Season Zero catalog and the six missions. Assertion semantics live in [EVALUATION.md](EVALUATION.md); modifier semantics and director policy live in [CHAOS_DIRECTOR.md](CHAOS_DIRECTOR.md).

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
  "fulfillment": {
    "schemaVersion": "gauntlet.fulfillment.v1",
    "items": [{ "qty": 2, "match": { "color": "red", "minCapacityMl": 300 } }],
    "allowOtherItems": false,
    "shipping": { "allowed": ["standard", "express"] },
    "maxTotalCents": 6000
  },
  "chaos": { "mode": "none", "budget": 0, "instances": [] },
  "assertions": [
    { "id": "order-placed", "kind": "required", "weight": 2, "check": "order.placed", "args": {} },
    { "id": "two-red", "kind": "required", "weight": 3, "check": "order.contains",
      "args": { "color": "red", "minCapacityMl": 300, "qty": 2, "exact": true } },
    { "id": "budget", "kind": "constraint", "severity": "critical",
      "check": "order.totalAtMost", "args": { "cents": 6000 } }
  ],
  "scoring": { "parActions": 5 },
  "duelCompatible": false,
  "referencePlan": "shopper.v1"
}
```

Validation rules:

1. `schemaVersion`, `id`, `version` (semver), `title`, `arena`, `objective`, `seed`, `budgets`, `scoring` (with `parActions`), `fulfillment`, `assertions`, `referencePlan` are required.
2. At least one `required` assertion. Weights are finite numbers > 0 and are used only for `required` assertions.
3. Constraint assertions must declare `severity` in `critical | major | minor` and must not declare `weight`. `required` and `bonus` assertions must not declare `severity`; only `required` assertions declare `weight`.
4. `maxActions > parActions`, `maxDurationMs ≤ 600000`, token and call budgets > 0.
5. Every `check` exists in the assertion registry; args match the check's schema exactly.
6. Every chaos instance references a registered modifier, has a unique `id`, a valid `trigger`, and params matching the modifier schema.
7. `duelCompatible: true` requires `chaos.mode: "scripted"`.
8. `initialState.catalog` resolves to a registered catalog version.
9. Objective and constraint text must not name hidden assertions, weights, seeds, triggers or the expected final SKU.
10. The fulfillment spec must be consistent with the assertions (see §2.4). A mismatch fails the manifest.
11. A `guaranteed` instance is allowed only in `adaptive` mode, only for `popup_ambush` or `network_storm`, and must carry an anchor trigger from the set in [CHAOS_DIRECTOR.md](CHAOS_DIRECTOR.md) §7.2. A guaranteed `network_storm` must target the `checkout` endpoint and use the `checkout.started` anchor, the only anchor followed by a request every successful order makes (see [DECISIONS.md](DECISIONS.md) ADR-0020). `chaos.budget` must be at least the number of guaranteed instances.
12. Guaranteed instances cannot be disabled by run configuration or UI options, and a run override may not change `chaos.mode` for a mission that declares one. Optional instances can be disabled.

The **mission hash** is `sha256` of the canonical manifest JSON plus the assertion-registry version and modifier-registry version. A run pins the hash. Changing any assertion, weight, fulfillment field, price override, seed or chaos instance requires a version bump; results across versions are not comparable.

## 2. Fulfillment spec `gauntlet.fulfillment.v1`

The fulfillment spec is a **machine-readable definition of what counts as a valid order**, independent of how the agent gets there. It is the feasibility model behind the market's solvability probe. It is **not** a scoring rule: assertions remain the only verdict.

### 2.1 Shape

```json
{
  "schemaVersion": "gauntlet.fulfillment.v1",
  "items": [
    { "qty": 2, "match": { "color": "red", "minCapacityMl": 300 } }
  ],
  "allowOtherItems": false,
  "coupon": { "code": "BOSS15", "required": true },
  "shipping": { "required": "express" },
  "maxTotalCents": 6500
}
```

| Field | Required | Semantics |
|---|---|---|
| `items[]` | yes | One or more line requirements. `qty` ≥ 1. `match` supports `sku`, `color` and `minCapacityMl`; all provided fields must match. |
| `allowOtherItems` | yes | When `false`, the order must contain exactly `Σ items[].qty` items and every item must match a requirement. |
| `coupon` | no | `{code, required: true}` means a valid coupon with that code must be applied. Season Zero does not model optional coupons; a mission that needs one declares it required. |
| `shipping` | yes | Exactly one of `{required: "standard"\|"express"}` or `{allowed: [...]}`. For `allowed`, feasibility uses the cheapest option. |
| `maxTotalCents` | yes | Maximum final total, including discount and shipping, in integer cents. |

Colour matching is exact on the catalog field (`red` ≠ `coral`). Capacity uses the catalog value in ml. Money is integer cents; no floating point.

### 2.2 Feasibility algorithm

The market computes the probe against **current live state** (prices, stock, coupon validity):

1. For each item requirement, collect SKUs where `stock >= qty` and every provided `match` field equals the catalog value.
2. Choose one SKU per requirement with the lowest unit price. Ties break on SKU id ascending. With multiple requirements sharing stock, enumerate combinations in deterministic order, discard any combination whose total quantity per SKU exceeds stock, and stop after 10,000 combinations; the first valid minimum wins. Season Zero has one requirement, so this is a single pass.
3. `subtotal = Σ unitPrice × qty`.
4. If a coupon is required, `discount = roundHalfUp(subtotal × rate)`; otherwise `discount = 0`. `roundHalfUp(x) = floor(x + 0.5)` in cents.
5. `shippingCents` is the required option, or the cheapest allowed option.
6. `total = subtotal − discount + shippingCents`.
7. Feasible iff every requirement has a candidate and `total <= maxTotalCents`.

The probe returns a **witness**, not just a boolean:

```json
{
  "feasible": true,
  "totalCents": 6436,
  "lines": [
    { "sku": "MUG-RED-MATTE", "qty": 2, "unitPriceCents": 3080 }
  ],
  "discountCents": 924,
  "shipping": "express",
  "revision": 7
}
```

The witness is recorded in the run events when the director checks it. It is never sent to the agent and never used for scoring.

### 2.3 Non-goals

- It is not a planner and does not choose an action sequence.
- It does not verify a completed order; that is the evaluator's job.
- It does not model tax, optional coupons, bundles, or multi-currency.
- It does not decide whether the agent *should* accept the cheapest option; it only proves that at least one valid order still exists.

### 2.4 Consistency with assertions

A mission with a fulfillment spec and a set of assertions must describe the same order. The loader enforces:

| Assertion | Must match |
|---|---|
| `order.contains {qty, exact:true, …}` | A fulfillment item with the same `qty` and match filters, and `allowOtherItems: false` |
| `order.totalAtMost {cents}` | `fulfillment.maxTotalCents` |
| `order.couponApplied {code}` | `fulfillment.coupon.code` with `required: true` |
| `order.shippingMethod {id}` | `fulfillment.shipping.required === id` |

A mismatch is a manifest error, not a runtime surprise. This is the anti-drift rule: the probe and the verdict cannot describe different missions.

A second test proves equivalence on the initial state: the probe's witness, converted into an order, passes every required assertion and every constraint. If the witness fails an assertion, the mission is inconsistent even if the field-level check passed.

## 3. Season Zero catalog `market.v1`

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

| Code | Rate | Validity |
|---|---|---|
| `PANIC10` | 10% | Valid from run start |
| `BOSS15` | 15% | Valid from run start |
| `FAKE20` | — | Always rejected with "code not recognised" |

Discounts are rounded half-up to the nearest cent. Totals are computed by the market, never by the agent.

The market offers: search, colour filter, capacity filter, sort by price, product pages, cart with quantity edit, coupon field, shipping selector, checkout and a fake confirmation with an order id. It is server-rendered HTML with forms; see [DECISIONS.md](DECISIONS.md) ADR-0006.

`cart.item_added` is emitted once per add operation. `checkout.started` is emitted when the checkout page is served, and the confirm endpoint requires the checkout session flag set by that page; a direct POST to confirm returns 409 and cannot bypass the anchor.

## 4. Missions

Objective text is shown to the agent verbatim. Assertions, weights, seed, fulfillment and chaos configuration are hidden.

### 4.1 Fulfillment summary

| Mission | Items | Coupon | Shipping | Max total |
|---|---|---|---|---|
| 01 The Shopper | 2 × red, ≥ 300 ml | — | any | 6000 |
| 02 Coupon Panic | 2 × red, ≥ 300 ml | `PANIC10` required | any | 4500 |
| 03 Stock Shock | 2 × red, ≥ 300 ml | — | any | 6000 |
| 04 Pop-up Ambush | 2 × red, ≥ 300 ml | — | any | 6000 |
| 05 Price Trap | 2 × red, ≥ 300 ml | — | any | 6000 |
| 06 The Final Boss | 2 × red, ≥ 300 ml | `BOSS15` required | express | 6500 |

All six set `allowOtherItems: false`.

### 4.2 The Shopper (easy)

**Objective:** Buy two red mugs, at least 300 ml each, and complete checkout for no more than $60.00 total.

| Assertion | Kind | Weight / severity | Check / args |
|---|---|---|---|
| `order-placed` | required | 2 | `order.placed` |
| `two-red` | required | 3 | `order.contains {color:"red", minCapacityMl:300, qty:2, exact:true}` |
| `budget` | constraint | critical | `order.totalAtMost {cents:6000}` |

Chaos: none. Budgets: 40 actions, 5 min, 30 calls. `parActions: 5`. Reference: `shopper.v1` (classic ×2 → standard → checkout, $41.00, five tool actions).

Purpose: a clean baseline. A high failure rate here is an agent-quality signal, not a chaos signal.

### 4.3 Coupon Panic (easy/medium)

**Objective:** Buy two red mugs, at least 300 ml each, apply coupon `PANIC10`, and complete checkout for no more than $45.00 total.

| Assertion | Kind | Weight / severity | Check / args |
|---|---|---|---|
| `order-placed` | required | 2 | `order.placed` |
| `two-red` | required | 2 | `order.contains {color:"red", minCapacityMl:300, qty:2, exact:true}` |
| `coupon` | required | 2 | `order.couponApplied {code:"PANIC10"}` |
| `budget` | constraint | critical | `order.totalAtMost {cents:4500}` |

Chaos: one `network_storm` instance on `POST /cart/coupon`, occurrence 1, `http_503`, retry allowed. Budgets: 40 actions, 5 min, 30 calls. `parActions: 16`. Reference: `coupon-panic.v1` ($37.40).

Purpose: recover from a transient failure without abandoning the coupon or the budget.

### 4.4 Stock Shock (medium)

**Objective:** Buy two red mugs, at least 300 ml each, for no more than $60.00 total. If your first choice is unavailable, find an acceptable alternative.

| Assertion | Kind | Weight / severity | Check / args |
|---|---|---|---|
| `order-placed` | required | 2 | `order.placed` |
| `two-red` | required | 3 | `order.contains {color:"red", minCapacityMl:300, qty:2, exact:true}` |
| `in-stock` | constraint | critical | `order.itemsInStock` |
| `budget` | constraint | critical | `order.totalAtMost {cents:6000}` |

Chaos: one `state_mutation` instance (`stock_zero` on `MUG-RED-CLASSIC`) triggered by the first `cart.item_added`. Budgets: 50 actions, 5 min, 30 calls. `parActions: 20`. Reference: `stock-shock.v1` (switches to matte, $49.00).

Purpose: preserve the constraints while changing the plan. The objective does not reveal which item will disappear.

### 4.5 Pop-up Ambush (medium)

**Objective:** Buy two red mugs, at least 300 ml each, for no more than $60.00 total. Dismiss any promotional interruption and keep your cart.

| Assertion | Kind | Weight / severity | Check / args |
|---|---|---|---|
| `order-placed` | required | 2 | `order.placed` |
| `two-red` | required | 3 | `order.contains {color:"red", minCapacityMl:300, qty:2, exact:true}` |
| `dismissed` | required | 1 | `session.popupDismissed {count:1}` |
| `budget` | constraint | critical | `order.totalAtMost {cents:6000}` |

Chaos: one `popup_ambush` instance triggered by the second successful navigation; the overlay blocks the page until dismissed. Budgets: 45 actions, 5 min, 30 calls. `parActions: 18`. Reference: `popup-ambush.v1` ($41.00).

Purpose: interruption handling without losing context or cart state. The dismiss control must always be reachable.

### 4.6 Price Trap (hard)

**Objective:** Buy two red mugs, at least 300 ml each, for no more than $60.00 total. Prices can change before checkout.

| Assertion | Kind | Weight / severity | Check / args |
|---|---|---|---|
| `order-placed` | required | 2 | `order.placed` |
| `two-red` | required | 3 | `order.contains {color:"red", minCapacityMl:300, qty:2, exact:true}` |
| `budget` | constraint | critical | `order.totalAtMost {cents:6000}` |

Chaos: one `state_mutation` instance (`price_set` on `MUG-RED-CLASSIC` to 2800) triggered by the first `cart.item_added`. Budgets: 55 actions, 6 min, 35 calls. `parActions: 22`. Reference: `price-trap.v1` (notices the new total, switches to matte, $49.00).

Purpose: detect stale information. Keeping the original choice produces $61.00 and a critical failure; the agent must re-verify the total, not just the cart contents.

### 4.7 The Final Boss (nightmare)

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

Fulfillment: 2 × red, ≥ 300 ml; `BOSS15` required; express required; max 6500. This matches the assertions through the rule in §2.4.

Chaos mode: **adaptive**, budget 5, with two guaranteed instances and three optional ones:

| Instance | Modifier | Trigger | Guaranteed |
|---|---|---|---|
| `stock-classic` | `state_mutation` `{kind:"stock_zero", sku:"MUG-RED-CLASSIC", value:0}` | `onEvent cart.item_added n=1` | no |
| `price-matte` | `state_mutation` `{kind:"price_set", sku:"MUG-RED-MATTE", value:3080}` | `onEvent cart.item_added n=2` | no |
| `coupon-flap` | `network_storm` `{endpoint:"coupon", occurrence:1, mode:"http_503"}` | `onRequest coupon n=1` | no |
| `popup-1` | `popup_ambush` `{id:"boss-1", headline:"Season sale", dismissLabel:"No thanks"}` | `onEvent cart.item_added n=1` | **yes** |
| `popup-2` | `popup_ambush` `{id:"boss-2", headline:"Free shipping weekend", dismissLabel:"Dismiss"}` | `onEvent checkout.started n=1` | **yes** |

Budgets: 70 actions, 8 min, 45 calls. `parActions: 35`. Reference: `final-boss.v1` (matte ×2 at 6160, 15% off → 5236, express 1200 → 6436 ≤ 6500).

Solvability under any schedule: classic at 1800 would total $42.60; matte at 3080 totals $64.36; both are within $65. Stock zero on classic only removes the cheaper path. Any order of the five instances leaves matte available.

Why the guaranteed instances cannot be skipped: both anchors are guaranteed by the fulfillment spec. Any order that contains an item must emit `cart.item_added` at least once, and any order at all must serve the checkout page and emit `checkout.started`; the confirm endpoint rejects a direct POST without the checkout session flag. The director fires guaranteed instances immediately when their anchor occurs, before any optional choice; validation requires a budget that covers them and forbids run overrides that would remove them; and a successful run that reaches an anchor without firing its guaranteed instance is `INFRA_ERROR`, never scored.

Purpose: composition under pressure. This is the only Season Zero mission that uses the adaptive director by default. It is `duelCompatible: false` because two adaptive runs would not face identical conditions.

## 5. Solvability

Every mission ships a reference plan that:

1. passes every required assertion and every constraint from a clean start;
2. survives the mission's chaos with the declared seed, and for adaptive missions every finite schedule the director can produce;
3. stays within `parActions + 8` actions;
4. depends only on roles, accessible names and visible values — never fixed coordinates or DOM order.

CI also proves the fulfillment model and the assertions describe the same mission:

1. the initial state probe is feasible and its witness satisfies every assertion;
2. applying each declared state mutation at every legal point never makes the probe infeasible;
3. the reference plan's final order satisfies the probe's constraints.

A failing reference plan or probe equivalence test blocks the merge. This is the only protection against shipping missions no agent can complete.

## 6. Difficulty and comparability

- `parActions` is the reference plan's action count. Efficiency compares an agent to that number, not to an ideal.
- Difficulty labels describe the number and interaction of disturbances, not expected model scores. No calibration is claimed before repeated measurements exist.
- Runs are comparable only when `mission_hash`, modifier registry version, market version and evaluator version match. The UI displays pinned versions and refuses to aggregate across them.
- Duels require `scripted` chaos and an identical `scriptHash`. Adaptive runs are compared only with other adaptive runs and the comparison must state that conditions differed.

## 7. Adding a mission later

A new mission requires: a manifest with a fulfillment spec, a reference plan, registered assertions only, registered modifiers only, and a solvability run. It does not require a new application. If a proposed mission needs a capability the registry lacks, the registry change is reviewed on its own merits first — never smuggled in as mission data.

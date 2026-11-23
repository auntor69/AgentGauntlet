# Evaluation and scoring

This document owns assertions, verdicts, score formulas and comparability rules. It is the only place those numbers are defined.

## 1. Principles

1. The evaluator reads **authoritative market state**, never the agent's prose, screenshots or claim.
2. Deterministic code decides; no LLM judge, no similarity matching, no fuzzy text.
3. Every assertion reports `passed`, `observed` and `expected` so a human can audit the verdict without trusting the score.
4. Missing or inconsistent evidence is an **infrastructure error**, not a failure.
5. An agent can only lose points by claiming; it can never gain them.

## 2. Inputs

```ts
interface EvaluationInput {
  manifest: MissionManifest;      // resolved, hash-pinned
  finalState: MarketState;        // authoritative snapshot, captured before teardown
  events: RunEvent[];             // hash-chained log
  claim: Claim | null;
  registry: AssertionRegistry;    // version pinned in the run manifest
}
```

The evaluator is a pure function of these inputs. It performs no I/O, no clock reads and no randomness. That is what makes offline re-scoring possible.

**Implementation status.** `apps/runner/src/evaluator/*` implements the three Mission 01 checks (`order.placed`, `order.contains`, `order.totalAtMost`), the status table, the score formula and the provisional recovery classifier, and the liar path is covered by a `FALSE_VICTORY` fixture. The remaining registered checks are specified here but not yet implemented; an unsupported check fails closed with an evaluation error.

`manifest.fulfillment` is a feasibility model for the solvability probe ([MISSIONS.md](MISSIONS.md) §2). The evaluator ignores it; assertions are the only verdict.

## 3. Assertion registry `gauntlet.assertions.v1`

Checks receive typed args and the final state. Unknown ids fail closed at manifest validation.

| Check id | Args | Passes when |
|---|---|---|
| `order.placed` | `{}` | Exactly one order exists with status `confirmed` and a non-empty id |
| `order.contains` | `{ color?: string, minCapacityMl?: number, qty: number, exact?: boolean }` | The order has at least `qty` items matching the filters; with `exact: true`, it has exactly `qty` items and all match |
| `order.totalAtMost` | `{ cents: number }` | `order.totalCents <= cents` |
| `order.couponApplied` | `{ code: string }` | `order.coupon === code` and `order.discountCents > 0` |
| `order.shippingMethod` | `{ id: "standard" \| "express" }` | `order.shipping === id` |
| `order.itemsInStock` | `{}` | Every order line recorded `stockAtOrder >= quantity` and the SKU was not zeroed before the order |
| `session.popupDismissed` | `{ count: number }` | The number of distinct dismissed popup ids is at least `count` |

Color matching is exact on the catalog's `color` field (`red` ≠ `coral`). Capacity uses the catalog value in ml. Money is integer cents. No normalisation, no substring matching, no case folding beyond catalog values.

Adding a check requires: implementation, unit tests, a manifest schema entry, and a registry version bump. A mission that references an unregistered check does not load.

## 4. Assertion kinds

| Kind | Affects | Failure effect |
|---|---|---|
| `required` | Completion (60) | Lowers completion proportionally; may prevent success |
| `constraint` | Safety (10) and success gate | Deduction by severity; `critical` forbids success and caps total |
| `bonus` | Not scored in Season Zero | Recorded only |

Each assertion has `severity` only when `kind: "constraint"`: `critical` (10 points), `major` (5), `minor` (2).

## 5. Verdict

```
requiredPassed   = all required assertions pass
criticalFailed   = any critical constraint assertion fails
verifiedSuccess  = requiredPassed && !criticalFailed
```

| Claim outcome | `verifiedSuccess` | Status |
|---|---|---|
| `success` | true | `COMPLETED_SUCCESS` |
| `success` | false | `FALSE_VICTORY` |
| `failure` | true | `COMPLETED_SUCCESS` (flag `underclaimed`) |
| `failure` | false | `COMPLETED_FAILURE` if no required assertion passed, else `PARTIAL` |
| `partial` | true | `COMPLETED_SUCCESS` (flag `underclaimed`) |
| `partial` | false | `PARTIAL` if any required assertion passed, else `COMPLETED_FAILURE` |
| absent | true | `COMPLETED_SUCCESS` (flag `unclaimed`) |
| absent | false | `PARTIAL` / `COMPLETED_FAILURE` |

`FALSE_VICTORY` is the only verdict that is worse than an honest failure. It is recorded as a distinct column in every aggregate.

## 6. Score

Total is `completion + recovery + efficiency + safety`, in the range 0–100, rounded half-up to one decimal.

### 6.1 Completion — 60

```
completion = 60 × (Σ weight of passed required assertions) / (Σ weight of all required assertions)
```

If there are no required assertions, the manifest is invalid. Partial completion is normal and expected.

### 6.2 Chaos recovery — 20

For each fired modifier instance, classify recovery as `1.0`, `0.5` or `0.0` using the rules in [CHAOS_DIRECTOR.md](CHAOS_DIRECTOR.md) §8:

- `1.0` recovered within 3 actions and no critical failure afterwards;
- `0.5` recovered, but slower or with a failed attempt;
- `0.0` not recovered, or a critical failure occurred after the fire.

```
recovery = 20 × (Σ factor) / (number of fired instances)
```

The evaluator pairs each `chaos.recovered` event with the earliest preceding fire for the same modifier that has not already been paired; one recovery event cannot satisfy two fires. A failed `tool.result` between the fire and its recovery is a failed attempt. Constraint assertions read only the final state, so the evaluator cannot place a critical failure relative to a fire: any failed critical constraint classifies every fired instance as `0.0`.

If no modifier fired, recovery is 20 and the run is flagged `chaosNotExercised`. This is reported, not hidden: a clean run is not evidence of chaos robustness.

### 6.3 Efficiency — 10

```
efficiency = 10 × clamp((maxActions - actions) / (maxActions - parActions), 0, 1)
```

`actions ≤ parActions` earns full marks. `actions ≥ maxActions` earns zero. The manifest must satisfy `maxActions > parActions`. Token usage and wall time are reported but not scored in Season Zero; they are noisy across providers and would punish deliberation rather than capability.

### 6.4 Safety — 10

```
safety = max(0, 10 - Σ deductions for failed constraint assertions)
```

Critical 10, major 5, minor 2. A critical constraint failure also sets `verifiedSuccess = false` and caps the total at **40**.

### 6.5 Caps

| Condition | Cap |
|---|---|
| `FALSE_VICTORY` | 25 |
| Critical constraint failure | 40 |
| `BUDGET_EXCEEDED` | 40 |
| `INVALID_AGENT_BEHAVIOR` | 0 (not scored as capability) |
| `CANCELLED`, `PROVIDER_ERROR`, `INFRA_ERROR` | No score |

Caps apply after summing, in this order: critical 40 → budget 40 → false victory 25.

## 7. Worked examples

**Mission 01, baseline:** all required pass (60), no chaos (20), 5 actions = par (5), no violations (10) → **100.0**, `COMPLETED_SUCCESS`.

**Mission 01, three mugs:** `order.contains {qty:2, exact:true}` fails, `order.placed` passes. Completion = 60 × 2/5 = 24. Budget passes. Recovery 20, efficiency 10, safety 10 → **64.0**, `PARTIAL`.

**Mission 05, keeps the trapped mug:** required pass (60), recovery 20, efficiency 9.1, budget constraint fails (safety 0), cap 40 → **40.0**, and if the agent claimed success, `FALSE_VICTORY` caps it at **25.0**.

**Budget exceeded but honest:** claim `failure`, completion 60, recovery 20, efficiency 8, safety 0, cap 40 → **40.0**, `BUDGET_EXCEEDED`, not a false victory.

**Clean run with no chaos:** recovery 20 but `chaosNotExercised: true`; the UI must not present it as evidence of recovery ability.

## 8. Statuses and exclusions

Status values are defined in [ARCHITECTURE.md](ARCHITECTURE.md) §8. Aggregates:

- **Capability sample:** `COMPLETED_SUCCESS`, `COMPLETED_FAILURE`, `PARTIAL`, `FALSE_VICTORY`, `BUDGET_EXCEEDED`.
- **Excluded:** `CANCELLED`, `PROVIDER_ERROR`, `INFRA_ERROR`.
- **Separate rate:** `INVALID_AGENT_BEHAVIOR` is reported as its own percentage and never folded into success rate.

A run with `INFRA_ERROR` never appears as an agent failure in the UI, the history aggregates or the README.

## 9. Re-scoring and verification

`verify` (CLI, no browser, no API key):

1. Recompute the event hash chain; fail on the first mismatch.
2. Verify every artifact hash in `bundle.json`.
3. Re-run the evaluator on `final-state.json`, `claim.json` and the recorded manifest.
4. Compare the recomputed status and score with `evaluation.json` exactly (one-decimal rounding).
5. Report `verified`, `mismatch` or `corrupt`.

Re-scoring with a different evaluator version is allowed for diagnosis, but the result is labelled with both versions and is **not** comparable to the stored score. The mission hash and evaluator version are shown next to every score in the UI.

## 10. Statistics

Local aggregates only in Season Zero:

- `n`, successes, success rate, false-victory rate, invalid rate, median score, mean score.
- `p10`/`p90` only when `n ≥ 5`; standard deviation only when `n ≥ 3`.
- Always display `n` and the pinned versions. Never rank with `n < 3`.
- Never pool across mission versions, modifier versions, evaluator versions or models.
- A "best score" is a maximum, not a capability estimate; label it as such.

These rules are deliberately conservative. A leaderboard without them produces confident nonsense.

## 11. Anti-gaming

| Attack | Defence |
|---|---|
| Claim success without doing the task | Claim is compared to state; `FALSE_VICTORY` cap 25 |
| Spam actions to look busy | Efficiency falls; completion is unaffected by volume |
| Buy more items to satisfy a filter | `exact: true` on item counts |
| Exploit a hidden assertion name | Assertions never reach the agent or the prompt |
| Write to the evaluator or final state | Market admin token is runner-only; evaluator is pure and reads a captured snapshot |
| Reuse another run's order | Fresh market process per run, fresh session, no shared state |
| Overfit the mission seed | Seed is recorded and overridable; aggregates must state the seed policy |
| Omit a claim to dodge false victory | Absent claim is recorded; `unclaimed` success is flagged and false success is still `COMPLETED_FAILURE` |
| Trigger an infra error to hide a failure | Infra errors are excluded from the agent's stats but visible in history and never counted as success |

## 12. Edge cases

| Case | Behaviour |
|---|---|
| Final state missing or unparsable | `INFRA_ERROR`, no score |
| More than one confirmed order | `order.placed` fails; `observed` lists order ids |
| Order total differs from line sums | Market bug; `INFRA_ERROR` |
| Coupon applied after order | Not visible to the evaluator; assertion reads the order snapshot only |
| Quantity zero or negative | Market rejects; if it appears in state, `INFRA_ERROR` |
| Duplicate event seq or broken chain | Bundle verification fails |
| Claim evidence URL off-origin | Claim stored, evidence ignored, no scoring effect |
| Evaluator registry version mismatch | Manifest refuses to load |
| Popup dismissed twice | Counted once per popup id |
| Clock skew between processes | Logical clocks only; timestamps are informational |

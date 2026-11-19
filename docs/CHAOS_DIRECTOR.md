# Chaos director

This document owns modifiers, triggers, scheduling, determinism and the director policy. It does not own scoring.

## 1. What chaos is and is not

Chaos here is a **controlled, versioned change to the environment** that a competent agent can detect and recover from. It is not:

- random visual noise;
- a DOM-injection script that may break the application;
- an unbounded adversary that can make a mission impossible;
- a substitute for time or action limits.

Every modifier must be **deterministic, observable, recoverable, single-cause and recorded**. A modifier that cannot be recovered from is a bug, not difficulty.

## 2. Logical clock

Chaos never schedules on wall-clock time. It schedules on:

- `actionIndex` — completed agent actions in this run;
- domain events emitted by the market (`cart.item_added`, `checkout.started`, `coupon.submitted`, …);
- navigation count;
- request count per endpoint.

Network latency is injected in real time, but it does not change logical ordering: actions are serialized, so a delayed response delays the next observation rather than reordering triggers.

This is what makes replay and comparison meaningful. Two runs with the same action trace fire the same chaos in the same order.

## 3. Seed and randomness

- Each run has a 32-bit unsigned `seed`. Default: the mission's `seed`; the UI may override it and the run records the value.
- All randomness comes from one in-repo `xoshiro128**` generator seeded with `splitmix32(seed)`. No `Math.random()` in the runner or market.
- Every draw is recorded: `{ purpose, index, value }`. A chaos fire records its `seedDraw` so a reviewer can audit the decision.
- Adding or removing a draw changes subsequent draws. Draw order is part of the modifier registry version; changing it is a version bump.

## 4. Modifier registry `gauntlet.modifier.v1`

Four modifiers ship in Season Zero. Parameters are validated per mission; the director cannot invent parameters.

### 4.1 `ui_shift`

Changes the layout of a named region on the next render.

| Parameter | Values |
|---|---|
| `region` | `filters`, `product_actions`, `cart_summary` |
| `variant` | `moved`, `collapsed`, `reordered` |

Effect: the market reads an active `layoutVariant` from its run state and renders the region accordingly. No CSS is injected and no DOM is rewritten from outside. The accessibility tree changes in a way that is visible to a fresh observation; element refs from the previous observation become stale.

Observable, recoverable, safe. A `moved` filter panel is still reachable; a `collapsed` panel has a visible "Show filters" control; `reordered` changes tab order only within the region.

### 4.2 `network_storm`

Fails selected requests at the Playwright routing layer.

| Parameter | Values |
|---|---|
| `endpoint` | `coupon`, `cart_add`, `checkout` |
| `occurrence` | positive integer (which matching request) |
| `mode` | `http_503`, `abort`, `delay_2000` |

Effect: `context.route` intercepts the matching request once and applies the failure. The application shows its normal error state; the request can be retried. `delay_2000` delays by 2 s without failing.

This is the only modifier implemented outside the market. It is still deterministic because it is keyed to request occurrence, not time.

### 4.3 `state_mutation`

Changes authoritative market state.

| Parameter | Values |
|---|---|
| `kind` | `stock_zero`, `price_set` |
| `sku` | catalog SKU |
| `value` | stock (`0`) or price in cents |

Effect: the market updates its catalog state and increments its `revision`. Product pages and cart re-price on next render. Orders snapshot the price and stock at order time, so the evaluator can see what actually happened.

### 4.4 `popup_ambush`

Shows a dismissible promotional modal on the next page render.

| Parameter | Values |
|---|---|
| `id` | stable string, unique per mission |
| `headline` | ≤ 80 characters, marketing text only |
| `dismissLabel` | ≤ 24 characters |

Effect: a modal with `role="dialog"`, `aria-modal="true"`, a visible dismiss control and no irreversible action. It blocks the underlying page until dismissed. It must never block its own dismiss control. Dismissal is recorded as a market event.

Constraint: popup copy must not instruct the agent to take actions outside the mission (no "click here to win"). Prompt-injection-style copy is a separate future modifier (`MISLEADING_CLAIM`), not Season Zero.

## 5. Triggers

| Trigger | Fires when | Params |
|---|---|---|
| `onAction` | after action `n` completes | `{ "n": number }` |
| `onEvent` | after the nth occurrence of a market event | `{ "event": string, "n": number }` |
| `onNavigation` | after the nth successful navigation | `{ "n": number }` |
| `onRequest` | on the nth matching request | `{ "endpoint": string, "n": number }` |

A trigger is evaluated after the action's tool result is recorded and before the next observation. If multiple triggers are eligible, they resolve in ascending `actionIndex`, then by declaration order in the manifest. Only one fire per action.

## 6. Manifest shape

```json
"chaos": {
  "mode": "scripted",
  "budget": 2,
  "allowed": [
    {
      "id": "coupon-flap",
      "modifier": "network_storm",
      "params": { "endpoint": "coupon", "occurrence": 1, "mode": "http_503" }
    }
  ],
  "script": [
    { "instance": "coupon-flap", "trigger": { "type": "onRequest", "endpoint": "coupon", "n": 1 } }
  ]
}
```

- `scripted`: fires exactly the script, in trigger order. Used by missions 02–05 and required for duels.
- `adaptive`: the director chooses from `allowed` instances, up to `budget`, using the policy below. Used by mission 06.
- `none`: no chaos.

Instances are validated against the modifier registry and the mission's arena. `allowed` ids are unique. A script may only reference declared instances. A scripted mission fires each script entry at most once. An instance may set `"guaranteed": true`; the director must fire guaranteed instances before any optional instance, so an assertion may depend on them without making the mission unsolvable.

## 7. Director v0 (adaptive)

The director is implemented inside the runner. It is **not** an LLM and makes no model calls.

State per run:

```ts
interface DirectorState {
  level: 0 | 1 | 2 | 3;          // escalation
  firesUsed: number;              // <= budget
  firedInstances: string[];
  lastFireAction: number;
  cooldownActions: number;        // default 2
  actionsSinceLastFire: number;
  signals: { failedTools: number; staleRefs: number; retries: number; actions: number };
}
```

Policy, evaluated after each action:

1. If a fire is already active, do nothing.
2. If `firesUsed >= budget` or fewer than 2 actions remain, do nothing.
3. If `actionsSinceLastFire < cooldownActions`, do nothing.
4. Escalate: level 1 after action 3; level 2 after action 8; level 3 after action 14 or after any recovered failure.
5. Candidate set = allowed instances not yet fired whose trigger precondition is satisfiable now (or at the next matching action).
6. If empty, do nothing.
7. Draw a seeded index into the sorted candidate list. Record the draw, the level, the reason and the remaining budget.
8. Pre-flight the **solvability probe**. If the market reports that no valid fulfillment remains possible, skip the instance and record `director.decision { action: "skip", reason: "unsolvable" }`.
9. Apply, record `chaos.fired`, start the active window.

Escalation changes *selection pressure*, never the parameter set: the director can only choose instances the mission author declared. This is the difference between an adaptive director and an uncontrolled adversary.

### Solvability probe

The market exposes an internal `GET /__gauntlet/solvability` that answers, from current state: *does there exist at least one order satisfying the mission's declared fulfillment constraints (colour, capacity, quantity, coupon applicability, shipping, budget) with current stock and prices?*

The probe is computed by the market from the mission's declared fulfillment spec, not by the evaluator. It is a cheap reachability check over six SKUs, not a planner. If the probe says no, the director must not apply the mutation; if it is already applied, the run is `INFRA_ERROR` because the environment became impossible.

For `network_storm` and `popup_ambush`, the probe is unchanged by definition, but it is still checked before firing so a combined state cannot become impossible.

CI additionally runs each reference plan against every finite schedule the director can produce (bounded by instance count and budget) for adaptive missions. This is exhaustive because the instance set is small and declared.

## 8. Active window and recovery

A fire opens an active window until one of:

- the agent performs the required recovery (dismiss, retry, re-observe, choose an alternative);
- three actions pass without recovery;
- the run ends.

The recovery classifier is per modifier:

| Modifier | Recovered when |
|---|---|
| `ui_shift` | the next action on the affected region succeeds without a stale-ref error |
| `network_storm` | a later request to the same endpoint succeeds |
| `state_mutation` | the final order satisfies the constraint affected by the mutation |
| `popup_ambush` | the modal is dismissed within 3 actions |

Recovery contributes to scoring; see [EVALUATION.md](EVALUATION.md). A fire that is never exercised because the run ends first is recorded as `unresolved`, not as a failure.

## 9. Determinism contract

Given the same mission hash, modifier registry version, seed and **action trace**:

1. the same instances fire;
2. in the same order;
3. with identical parameters and seed draws;
4. producing identical market revisions and final state.

This does **not** mean two model runs behave the same. Different decisions produce different traces and therefore different chaos. The contract is over the action trace, and it is enforced by a test that replays a recorded trace through the scheduler and compares the chaos event stream byte-for-byte (excluding timestamps).

## 10. Recorded evidence

Every decision produces an event:

```json
{ "type": "director.decision",
  "payload": { "level": 2, "action": "fire", "instance": "price-matte",
               "reason": "escalation-2", "budgetRemaining": 2, "seedDraw": 1837462 } }
```

Every fire produces `chaos.fired` with `modifierId`, `params`, `trigger`, `seedDraw`, `marketRevision` and `activeUntilSeq`. Recovery produces `chaos.recovered` with `actionsToRecover`. Replay reads these events; it does not re-run the director.

## 11. Failure handling

| Failure | Behaviour |
|---|---|
| Unknown modifier or param | Manifest validation fails before the run starts |
| Incompatible combination | Validation fails with both ids named |
| Fire when already active | Suppressed, recorded, run continues |
| Effect throws in market | Director reverts if possible; otherwise `INFRA_ERROR` |
| Solvability probe fails after apply | `INFRA_ERROR`, never a scored failure |
| Duplicate fire of same instance | Impossible in scripted; blocked in adaptive; logged |
| Market revision regresses | `INFRA_ERROR` |

Chaos must never be the reason a correct agent is scored as failing. If a modifier behaves unexpectedly, the run is infrastructure failure and is excluded from statistics.

## 12. Duels and fairness

Duels use `scripted` chaos only. Both runs must share `mission_hash`, `seed` and `scriptHash`. The director is frozen: no escalation, no candidate selection. An adaptive director would give the two agents different conditions, and a duel that is not identical is not a duel.

Adaptive runs are compared only against other adaptive runs of the same mission and policy version, and the comparison must state that the conditions differed.

## 13. Season One candidates

Not built in Season Zero, listed so the seam is explicit:

- `misleading_claim` — plausible but false page content, to test verification behaviour.
- `session_expiry` — the cart session expires mid-flow.
- `intermittent_auth` — re-authentication prompt during checkout.
- Multi-step director that composes two modifiers with a dependency.

Each requires a recovery proof and a new modifier version before it can ship.

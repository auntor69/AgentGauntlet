# Chaos director

This document owns modifiers, triggers, scheduling, guarantees, determinism and the director policy. It does not own scoring or the fulfillment model; those live in [EVALUATION.md](EVALUATION.md) and [MISSIONS.md](MISSIONS.md) §2.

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
| `onRequest` | before the nth matching request proceeds | `{ "endpoint": string, "n": number }` |

Evaluation order is fixed:

1. `onRequest` — synchronously inside the route interceptor, before the request continues.
2. `onEvent` — after the market appends the event, before the next observation.
3. `onNavigation` — after the navigation settles.
4. `onAction` — after the tool result is recorded.

If multiple instances are eligible at the same point, guaranteed instances fire first, then instances in declaration order. Only one optional fire per action.

## 6. Manifest shape

Every instance declares its own trigger. There is no separate `script` array, so a trigger cannot drift from the instance it belongs to.

```json
"chaos": {
  "mode": "adaptive",
  "budget": 5,
  "instances": [
    {
      "id": "coupon-flap",
      "modifier": "network_storm",
      "params": { "endpoint": "coupon", "occurrence": 1, "mode": "http_503" },
      "trigger": { "type": "onRequest", "endpoint": "coupon", "n": 1 }
    },
    {
      "id": "popup-1",
      "modifier": "popup_ambush",
      "params": { "id": "boss-1", "headline": "Season sale", "dismissLabel": "No thanks" },
      "trigger": { "type": "onEvent", "event": "cart.item_added", "n": 1 },
      "guaranteed": true
    }
  ]
}
```

Modes:

- `scripted`: every declared instance fires at its trigger, in trigger order. Used by missions 02–05 and required for duels.
- `adaptive`: the director chooses which eligible optional instances fire, up to `budget`. Guaranteed instances always fire. Used by mission 06.
- `none`: no instances.

Validation, in addition to the modifier schema:

- instance `id` is unique;
- the trigger's `n` is ≥ 1 and its event/endpoint is supported;
- `budget ≥ number of guaranteed instances`;
- `guaranteed` appears only in `adaptive` mode and only on `popup_ambush` or `network_storm` (state mutations can change feasibility and are never guaranteed);
- a guaranteed trigger must use an **anchor event** (see §7.2);
- a guaranteed `network_storm` must target the `checkout` endpoint and use the `checkout.started` anchor; other endpoints are not guaranteed to receive a matching request after an anchor (see [DECISIONS.md](DECISIONS.md) ADR-0020);
- guaranteed instances cannot be disabled by run configuration; optional instances can.

## 7. Director v0 (adaptive)

The director is implemented inside the runner. It is **not** an LLM and makes no model calls.

State per run:

```ts
interface DirectorState {
  level: 0 | 1 | 2 | 3;          // escalation
  firesUsed: number;             // <= budget
  firedInstances: string[];
  guaranteedPending: string[];
  lastFireAction: number;
  cooldownActions: number;       // default 2
  actionsSinceLastFire: number;
  signals: { failedTools: number; staleRefs: number; retries: number; actions: number };
}
```

Policy, evaluated after each action and at every trigger point:

1. Collect instances whose trigger precondition is now satisfied and that have not fired.
2. **Guaranteed first.** Fire every eligible guaranteed instance immediately, in declaration order, before any optional instance. Guaranteed fires ignore cooldown and escalation; the budget was validated to cover them.
3. If a guaranteed fire fails the solvability probe, abort the run as `INFRA_ERROR`. Never skip a guaranteed instance, and never continue with an environment the mission declared impossible.
4. If no guaranteed instance is eligible: if `firesUsed >= budget`, or fewer than 2 actions remain, or `actionsSinceLastFire < cooldownActions`, do nothing.
5. Escalate: level 1 after action 3; level 2 after action 8; level 3 after action 14 or after any recovered failure.
6. Candidate set = eligible optional instances not yet fired.
7. If empty, do nothing.
8. Draw a seeded index into the sorted candidate list. Record the draw, level, reason and remaining budget.
9. Pre-flight the solvability probe for state mutations. If the witness is infeasible, skip the optional instance and record `director.decision { action: "skip", reason: "unsolvable" }`.
10. Apply, record `chaos.fired`, start the active window.

Escalation changes *selection pressure*, never the parameter set: the director can only choose instances the mission author declared.

### 7.1 Solvability probe

The market exposes `GET /__gauntlet/solvability`, which runs the algorithm in [MISSIONS.md](MISSIONS.md) §2.2 against current prices, stock, coupon validity and the mission's fulfillment spec. It returns the witness, not just a boolean.

The director calls it:

- before every optional `state_mutation`;
- after every guaranteed fire (a guaranteed popup or network fault must not change feasibility, so a failure indicates a market bug);
- at run start, as a pre-flight recorded in the events.

If the probe is infeasible at run start, the run is `INFRA_ERROR` before the agent acts. If an optional mutation would make it infeasible, it is skipped and recorded. If a guaranteed fire makes it infeasible, the run is `INFRA_ERROR`. No path converts a broken environment into an agent failure.

### 7.2 Guaranteed instances

A guarantee means: **the disturbance is part of the mission, not a choice.** Three mechanisms enforce it.

**Anchor validity.** A guaranteed trigger must be an event that every valid fulfillment produces:

| Anchor | Guaranteed by |
|---|---|
| `cart.item_added` with `n = 1` | Every non-empty order requires at least one add operation. The event counts add operations, not units, so adding quantity 2 in one operation still satisfies it. |
| `checkout.started` with `n = 1` | Every order serves the checkout page. The confirm endpoint requires the checkout session flag set there, so a direct POST cannot bypass it. |

`onAction`, `onNavigation` and `onRequest` are not accepted as guaranteed anchors, because an efficient or failing agent can skip them. Validation rejects the manifest.

**Immediate delivery.** When an anchor occurs, the director fires the guaranteed instance before evaluating any optional instance. Cooldown, escalation and seeded selection do not apply. The budget includes guaranteed fires, and validation requires it to be large enough. Run configuration cannot remove them or change `chaos.mode`. A guaranteed `network_storm` is valid only on the `checkout` endpoint, anchored to `checkout.started`: it arms on the anchor and fails the next checkout request, which every successful order must make.

**No silent pass.** If a guaranteed instance is still unfired when a run ends:

- if its anchor occurred, the run is `INFRA_ERROR` with `GUARANTEE_UNMET` — the environment failed to deliver a promised condition, so the run is not scored;
- if its anchor never occurred, the mission was not completed; the run keeps its normal failure status and records `guaranteedUnmet: true` for audit.

A successful run is therefore impossible without every guaranteed disturbance having fired.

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

Every fire produces `chaos.fired` with `modifierId`, `params`, `trigger`, `seedDraw`, `marketRevision` and `activeUntilSeq`. Solvability checks record the witness hash and result. Recovery produces `chaos.recovered` with `actionsToRecover`. Replay reads these events; it does not re-run the director.

## 11. Failure handling

| Failure | Behaviour |
|---|---|
| Unknown modifier or param | Manifest validation fails before the run starts |
| Missing or invalid trigger | Manifest validation fails |
| Guaranteed without anchor or with budget < guaranteed count | Manifest validation fails |
| Attempt to disable a guaranteed instance | Run creation rejected |
| Fire when already active | Suppressed, recorded, run continues |
| Effect throws in market | Director reverts if possible; otherwise `INFRA_ERROR` |
| Solvability probe fails at start | `INFRA_ERROR` before the agent acts |
| Optional mutation would break feasibility | Skipped and recorded |
| Guaranteed fire breaks feasibility | `INFRA_ERROR`, never a scored failure |
| Guaranteed unfired and anchor occurred | `INFRA_ERROR` / `GUARANTEE_UNMET`, not scored |
| Market revision regresses | `INFRA_ERROR` |

Chaos must never be the reason a correct agent is scored as failing. If a modifier behaves unexpectedly, the run is infrastructure failure and is excluded from statistics.

## 12. Duels and fairness

Duels use `scripted` chaos only. Both runs must share `mission_hash`, `seed` and `scriptHash`, where `scriptHash` is the hash of the resolved scripted instance list (ids, modifiers, params and triggers in declaration order). The director is frozen: no escalation, no candidate selection. An adaptive director would give the two agents different conditions, and a duel that is not identical is not a duel.

Adaptive runs are compared only against other adaptive runs of the same mission and policy version, and the comparison must state that the conditions differed.

## 13. Season One candidates

Not built in Season Zero, listed so the seam is explicit:

- `misleading_claim` — plausible but false page content, to test verification behaviour.
- `session_expiry` — the cart session expires mid-flow.
- `intermittent_auth` — re-authentication prompt during checkout.
- Guaranteed `state_mutation` with a dependency-aware probe and a proof obligation.

Each requires a recovery proof and a new modifier version before it can ship.

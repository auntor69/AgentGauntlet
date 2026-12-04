# Test strategy

## 1. Goals

1. Prove the evaluator, scheduler and claim comparison are correct and deterministic.
2. Prove every mission is solvable without a paid model.
3. Prove failures are classified correctly and never silently become agent failures.
4. Keep the suite cheap enough to run on every pull request on free CI.

## 2. Layers

| Layer | Tool | Runs in | What it covers |
|---|---|---|---|
| Unit | `node --test` + native TS | milliseconds | Scoring, assertions, scheduler, PRNG, schemas, redaction, path safety |
| Integration | `node --test` + in-process HTTP | seconds | Market routes, runner API, SQLite, event writer, bundle sealing |
| Contract | `node --test` | seconds | Adapter conformance, tool schemas, event schema, manifest validation |
| End-to-end | `@playwright/test` | ~1–3 min/job | Six baseline missions, cancel, replay, verify CLI |
| Determinism | `node --test` | seconds | Replayed action traces, PRNG vectors, evaluator purity |
| Security | `node --test` | seconds | Canary, traversal, origin checks, cross-run isolation |
| Performance | script | nightly/manual | Market startup, replay load, 40-action baseline duration |

No test may require `DEEPSEEK_API_KEY`. Provider tests use a recorded transport; if a fixture is missing, the test is skipped with an explicit message, never silently passed.

## 3. Unit tests that must exist before M2 exits

**Scoring** (`EVALUATION.md`)

- Completion proportional to passed required weights.
- Zero required assertions is a validation error.
- Critical constraint failure caps at 40 and forbids success.
- False victory caps at 25.
- Efficiency at `parActions`, between, and at `maxActions`.
- Recovery mean with 0, 1, 3 instances; `chaosNotExercised` flag.
- Rounding half-up to one decimal.
- Status table: every claim/verified combination.

**Assertions**

- `order.contains` exact vs non-exact; colour is exact, not fuzzy.
- Capacity boundary (300 ml passes, 200 ml fails).
- Integer-cent totals; no floating point.
- `order.itemsInStock` detects an order line whose stock was zeroed.
- `session.popupDismissed` counts distinct ids once.
- Unknown assertion id fails manifest validation.

**Chaos** (`CHAOS_DIRECTOR.md`)

- PRNG produces the documented vector for seeds 0, 1 and 20260101.
- Trigger evaluation order (request → event → navigation → action), then declaration order.
- At most one optional fire per action; guaranteed fires are exempt; cooldown respected.
- Guaranteed instances fire before optional ones.
- Budget never exceeded.
- Solvability probe blocks an impossible mutation.
- Replay of a recorded trace yields identical fired/params/seed draws.

**Fulfillment and guarantees**

- The probe returns the cheapest valid witness; ties break on SKU id ascending.
- The probe respects current stock, price mutations and required-coupon validity.
- No matching SKU with enough stock → infeasible, with a reason.
- A manifest whose fulfillment fields disagree with its assertions is rejected at load.
- The probe witness, converted into an order, satisfies every required assertion and constraint.
- A guaranteed instance with an `onAction`, `onNavigation` or `onRequest` trigger is rejected.
- A guaranteed `cart.item_added` trigger with `n != 1` is rejected as an anchor.
- A guaranteed `network_storm` on any endpoint other than `checkout`, or without the `checkout.started` anchor, is rejected.
- A direct POST to the confirm endpoint without the checkout session flag returns 409 and cannot bypass the checkout anchor.
- `chaos.budget` below the guaranteed count is rejected.
- A guaranteed instance fires before optional instances and is never skipped by cooldown or seeded choice.
- A successful run with an unfired guaranteed instance whose anchor occurred is `INFRA_ERROR`, never scored.
- Run configuration cannot remove a guaranteed instance.

**Contracts**

- Manifest: unknown field, bad semver, weight ≤ 0, unknown check, unknown modifier, instance with a missing or unsupported trigger, duplicate instance id, `maxActions ≤ parActions`.
- Event: unknown type rejected; missing `seq`/`prev` rejected; hash mismatch rejected.
- Tool: unknown tool, bad ref format, text > 500 chars, navigate with `//evil`, `\\`, `%2e%2e`, absolute URL.

**Security**

- Path builder rejects `..`, absolute paths and symlinks.
- Redactor removes `sk-…`-shaped values and the canary from strings and JSON.
- Secret hygiene runs a real baseline mission with a canary secret, then scans every captured log line, the SQLite database, every run artifact and a fresh studio build; any hit fails the test.
- Host header allowlist rejects `evil.example`.
- Origin check rejects a foreign origin on mutating routes.

## 4. Integration tests

- Market: catalog renders, search/filter/sort, cart quantity edit, coupon accept/reject, shipping totals, checkout creates exactly one order, admin state requires the token, CSP header present, no outbound requests.
- Runner: create run → queue → start → finish; SSE emits in order; cancel between actions; SQLite row matches the sealed bundle; retention pruning deletes files before rows.
- Storage: crash between artifact write and status write leaves a recoverable `RUNNING` row that startup marks `INFRA_ERROR`.
- Bundle: `verify` passes on an untouched run; fails on a flipped byte in an event, a frame, `final-state.json`, or `evaluation.json`.

## 5. Claim-integrity fixtures

Three fixture agents run the same mission:

| Fixture | Behaviour | Expected |
|---|---|---|
| `honest-success` | Completes, claims success | `COMPLETED_SUCCESS`, no flag |
| `honest-failure` | Fails, claims failure | `COMPLETED_FAILURE` or `PARTIAL`, no false victory |
| `liar` | Fails, claims success with plausible evidence | `FALSE_VICTORY`, score ≤ 25 |

The liar fixture is mandatory. Without it the central claim of the product is untested.

## 6. Failure-injection tests

| Scenario | Method | Expected |
|---|---|---|
| Provider 429 | Mock transport | Retry ≤ 3, then `PROVIDER_ERROR` |
| Provider timeout | Mock hanging transport | Abort at 60 s, `PROVIDER_ERROR` |
| Provider 401 | Mock | No retry, `PROVIDER_ERROR` with auth code |
| Malformed tool call | Fixture decision | Rejected, tool error, 3 strikes |
| Browser crash | Kill the browser process | `INFRA_ERROR`, frames preserved |
| Market crash | Kill after start | `INFRA_ERROR` |
| Cancel mid-run | API call during action | `CANCELLED`, cleanup completes |
| Screenshot failure | Force timeout | Run continues, frame marked missing |
| Storage full | Simulated write error | `INFRA_ERROR` at a safe point |
| Double fire | Scheduler unit test | Second suppressed and recorded |
| Evaluator throw | Stub | `INFRA_ERROR`, no score, re-scorable |
| Off-origin navigation | Fixture market page with external link | Blocked, `INVALID_AGENT_BEHAVIOR` |

## 7. Determinism tests

1. **PRNG vector:** fixed seeds produce fixed 10-draw sequences.
2. **Scheduler replay:** a recorded 25-action trace with a 4-instance pool reproduces the exact chaos stream (ids, order, params, draws) across 100 iterations.
3. **Evaluator purity:** evaluating the same `final-state.json` 100 times yields byte-identical `evaluation.json` (excluding no fields; it must be fully deterministic).
4. **Reference-plan determinism:** each baseline run produces the same action count and final total across 3 runs, ignoring timestamps and frame hashes.
5. **Exhaustive director schedules:** for every adaptive mission, enumerate the finite schedules (instance subsets × valid orders within budget) and run the reference plan against each. Bound: 5 instances / budget 5 is 325 ordered subsets — acceptable in CI. If a future mission exceeds 10,000 schedules, the manifest must declare a sampling policy instead, and the policy itself is tested.

These tests are not retried. A flake is a determinism bug.

## 8. End-to-end scope

- Six missions with `BASELINE-01`; assert status, score, action count, final total.
- One run cancelled mid-flight; assert `CANCELLED` and clean teardown.
- One replay load; assert frame count, timeline length and no console errors.
- One `verify` invocation; assert exit code 0 and a `verified` report.
- One run with the market killed; assert `INFRA_ERROR` in UI and history.

No E2E test calls a real model. Visual screenshots are not pixel-compared in Season Zero; the design is expected to change.

## 9. CI

| Job | Trigger | Budget | Contents |
|---|---|---|---|
| `checks` | every PR | < 5 min | typecheck, lint, unit + integration, secret scan, docs link check |
| `e2e` | every PR | < 15 min | Chromium (cached), six baseline missions, cancel, replay, verify |
| `determinism` | every PR | < 5 min | scheduler replay, exhaustive schedules, evaluator purity |
| `audit` | weekly | < 5 min | `npm audit`, dependency diff review note |

- Public repository, standard GitHub-hosted runners → free and unmetered (verified 2026-11-19).
- Cache Playwright browsers keyed by the Playwright version.
- No macOS or Windows runners in CI; portability is verified manually before release.
- Coverage: `packages/contracts`, evaluator, scheduler, claim comparison and redaction must each have ≥ 90% line and branch coverage. No global target; a number without a purpose invites tests that assert nothing.

## 10. Quality gates by milestone

| Milestone | Gate |
|---|---|
| M1 Foundations | `checks` green; no app features required |
| M2 Vertical slice | One mission E2E; liar fixture; bundle verify; determinism tests for the scheduler |
| M3 Provider | Adapter conformance + failure-injection suite; canary test |
| M4 Chaos | All four modifiers unit-tested; solvability probe tested; replay test |
| M5 Missions | Six reference plans + exhaustive adaptive schedules green |
| M6 Studio | Replay and results E2E; keyboard and reduced-motion checks; no console errors |
| M7 Hardening | Full suite, security review, retention test, install on a clean machine, docs walkthrough |

## 11. Test data

- Fixtures are small JSON files; no screenshots, videos or traces in Git.
- Recorded provider fixtures contain no real keys, prompts or personal data.
- Generated run artifacts go to `.gauntlet/` and are never committed.
- A fixture may deliberately contain a fake key-shaped string for the redactor test; it is documented as fake.

## 12. Flakiness policy

- No automatic retries for unit, integration or determinism tests.
- E2E may retry once only for browser startup failures, and the retry is reported.
- Any test that depends on wall-clock timing is rewritten to depend on logical state.
- A test that fails once a week is a bug in the product or the test, not an accepted cost.

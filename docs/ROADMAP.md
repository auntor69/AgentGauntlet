# Implementation roadmap

## 1. How to use this

Each task is sized for one focused pull request. A task is done only when its acceptance criteria and required tests pass. Task IDs are stable; reference them in commits and PRs. If a task is not here, it is not authorised scope.

Sequencing principle: **prove the loop before widening it.** The vertical slice (M2) must run one mission end to end with no model before any provider, chaos or design work begins. Chaos is interleaved with missions so each modifier is proven by a mission that needs it, rather than built as a speculative subsystem.

### Implementation status

Last updated: 2026-12-04.

| Task | Status |
|---|---|
| T1.1–T1.6 | Complete |
| T2.1 | Complete — market storefront core |
| T2.2 | Complete — browser session and observer |
| T2.3 | Complete — validated tool executor |
| T2.4 | Complete — JSONL recorder, frames and artifact registry |
| T2.5 | Complete — `shopper.v1` and `BASELINE-01`; live browser runs use 5 tool actions and finish at $41.00 |
| T2.6 | Complete — pure evaluator, three Mission 01 checks, score/status table, recovery classifier and claim comparison |
| T2.7 | Complete — run API and SSE; one active run with a five-deep FIFO queue, cancel, finished-stream resume, restart recovery for orphaned runs, event replay and live baseline runs through HTTP |
| T2.8 | Complete — minimal studio; start a run, watch events and live frames, and read the verified result through a same-origin runner proxy |
| T2.9 | Complete — replay v0; a recorded run's timeline, the frame at each action and the paired tool call/result, read-only through the runner API |
| T2.10 | Complete — every run seals its `bundle.json` with a chain head, event count and a sha256 for every other file in the run directory; the `verify` CLI recomputes the chain, re-checks those hashes and re-scores offline, reporting `verified`, `mismatch` or `corrupt` |
| T3.1 | Complete — `deepseek-flash` adapter: nine executable tool schemas (`screenshot` deferred to T2.3), 60 s timeout, jittered 429/5xx/timeout retries, typed errors, per-call usage, thinking disabled and a `PROVIDER_NOT_CONFIGURED` preflight; conformance suite and failure injection run on a scripted transport |
| T3.2 | Complete — deterministic system-prompt prefix, observations delimited as untrusted page data with boundary-marker escaping, and prompt snapshot plus hidden-data/secret leak checks |
| T3.3 | Complete — canary scan covers a live baseline run's SQLite database, every run artifact, captured log lines and a fresh studio build; no hit in any surface |

## 2. Milestones

### M0 — Blueprint (this commit)

Documentation only. No application code. Exit: owner review of this directory.

### M1 — Foundations

Goal: an empty but correct skeleton that installs, typechecks, tests and runs one HTTP health check.

| ID | Objective | Depends on | Key files | Acceptance | Tests |
|---|---|---|---|---|---|
| T1.1 | Workspace scaffold | M0 | root `package.json`, `tsconfig.base.json`, `.gitignore`, `.env.example`, `README` dev section | `npm install` works; `typecheck` and `lint` pass on empty packages | CI runs both |
| T1.2 | Contracts | T1.1 | `packages/contracts/src/*` | Zod schemas for mission, event, tool, claim, market state and bundle; inferred types exported | Schema round-trip + rejection tests |
| T1.3 | Runner skeleton | T1.1 | `apps/runner/src/{index,config,logger,server}.ts` | `/v1/health` on loopback; token file created 0600; structured logs | Health + Host/origin rejection tests |
| T1.4 | Storage | T1.2, T1.3 | `apps/runner/src/store/*` | Migration runner, `runs`/`assertion_results`/`artifacts`, WAL, FK on | Migration idempotence; insert/read test |
| T1.5 | Dev orchestration | T1.1 | `scripts/dev.mjs`, root scripts | One command starts runner + studio; signals propagate | Smoke: both respond, Ctrl-C kills both |
| T1.6 | CI | T1.1 | `.github/workflows/ci.yml` | `checks` job green on a fresh clone; Playwright cache key defined | Workflow run |

### M2 — Vertical slice

Goal: `market.shopper` runs end to end with `BASELINE-01`, is verified, scored, recorded, replayable and independently checkable.

| ID | Objective | Depends on | Key files | Acceptance | Tests |
|---|---|---|---|---|---|
| T2.1 | Market core | T1.2 | `apps/market/src/{server,catalog,pages,cart,checkout}.ts` | Catalog, search, product, cart, coupon, shipping, checkout; one order | Route + total-math tests; no outbound requests |
| T2.2 | Browser session and observer | T2.1 | `apps/runner/src/browser/*` | Chromium per run, context hardened, observation with refs, origin allowlist | Ref stability; off-origin block; popup close |
| T2.3 | Tool executor | T2.2 | `apps/runner/src/tools/*` | All tools except `screenshot`/`submit_claim` validated and executed with timeouts | Schema rejection; stale ref; timeout |
| T2.4 | Recorder and chain | T1.2, T1.4 | `apps/runner/src/recorder/*` | JSONL chain, frames, artifact registry, atomic writes | Chain verification; unknown type rejected |
| T2.5 | Baseline adapter | T2.3 | `packages/missions/src/plans/*`, `apps/runner/src/agents/baseline.ts` | `shopper.v1` completes within par+8; no API key | Deterministic action count |
| T2.6 | Evaluator and claim | T2.4 | `apps/runner/src/evaluator/*` | Three checks from M2 mission; status table; claim comparison | Scoring + liar fixture |
| T2.7 | Run API and SSE | T1.3, T2.4 | `apps/runner/src/routes/*` | Create, read, stream, cancel; queue depth 5 | Queue, cancel, SSE order |
| T2.8 | Minimal studio | T2.7 | `apps/studio/app/{page,runs,missions}/*` | Start a run, watch events and frames, see result | E2E baseline run |
| T2.9 | Replay v0 | T2.8 | `apps/studio/app/runs/[id]/replay/*` | Timeline, frame at index, tool call/result | Load + scrub test |
| T2.10 | Bundle seal and verify | T2.4 | `apps/runner/src/bundle/*`, CLI | `verify` passes untouched, fails on tamper | Four tamper cases |

### M3 — DeepSeek provider

| ID | Objective | Depends on | Acceptance | Tests |
|---|---|---|---|---|
| T3.1 | Adapter | T2.5, T1.2 | `deepseek-flash`, tools, retries, usage, typed errors, thinking disabled | Conformance suite + failure injection |
| T3.2 | Prompt and context | T3.1 | Stable cacheable prefix; page content marked as data; no assertions or secrets in prompt | Snapshot test of the system prompt |
| T3.3 | Secret hygiene | T2.10, T3.1 | Canary absent from DB, artifacts, logs, studio bundle | Canary scan test |

### M4 — Chaos

| ID | Objective | Depends on | Acceptance | Tests |
|---|---|---|---|---|
| T4.1 | Scheduler | T2.4 | PRNG, triggers, logical clock, at most one optional fire per action, events | Replay stream identical |
| T4.2 | Network and UI modifiers | T4.1 | `network_storm`, `ui_shift`; refs go stale; no CSS injection | Stale-ref recovery; 503 recovery |
| T4.3 | State mutation and probe | T4.1, T2.1 | `stock_zero`, `price_set`; fulfillment-driven solvability probe with witness; revision increments | Probe witness satisfies assertions; impossible mutation blocked |
| T4.4 | Popup modifier | T4.1, T2.1 | Accessible dialog; dismiss reachable; blocks page | Dismissal within 3 actions |
| T4.5 | Director v0 | T4.1–T4.4 | Adaptive choice over declared instances; budget; guaranteed instances fire on anchors and cannot be skipped; recorded decisions | Exhaustive schedules + guarantee invariants |
| T4.6 | Chaos evidence | T4.5 | `chaos.fired`/`recovered` in replay; recovery factors scored | Determinism + recovery tests |

### M5 — Remaining missions

| ID | Mission | Depends on | Acceptance | Tests |
|---|---|---|---|---|
| T5.1 | 02 Coupon Panic | T4.2 | Reference plan passes with 503 on first coupon | Mission E2E |
| T5.2 | 04 Pop-up Ambush | T4.4 | Reference plan passes; cart preserved | Mission E2E |
| T5.3 | 03 Stock Shock | T4.3 | Reference plan switches SKU; in-stock constraint | Mission E2E |
| T5.4 | 05 Price Trap | T4.3 | Keeping the trapped SKU fails; switching passes | Mission E2E + negative fixture |
| T5.5 | 06 Final Boss | T4.5 | Reference plan passes every schedule; both guaranteed popups are delivered | Exhaustive schedules + guarantee check |
| T5.6 | Break Ledger seed | T5.1–T5.5 | Six documented failure entries with bundle hashes | Format validation |

### M6 — Arena experience

| ID | Objective | Depends on | Acceptance | Tests |
|---|---|---|---|---|
| T6.1 | Design system and home | T2.8 | Tokens, type, layout, arena home, status honesty | Visual review, AA contrast |
| T6.2 | Mission selection and config | T6.1 | Mission cards, constraints, modifier availability, agent and budget form | Invalid config rejected pre-run |
| T6.3 | Live battle | T6.1, T2.7 | Frame stream, event rail, active modifier, budgets, cancel | No console errors |
| T6.4 | Results | T6.1, T2.6 | Status, score split, assertions, claim verdict, cost estimate | Liar run renders `FALSE_VICTORY` |
| T6.5 | Replay Studio | T6.1, T2.9 | Scrub, keyboard, chaos markers, claim, evidence | Keyboard + reduced-motion |
| T6.6 | History and aggregates | T6.1, T2.6 | Filters, n, versions, exclusions | Version-mixing prevented |

### M7 — Reliability and open-source readiness

| ID | Objective | Depends on | Acceptance | Tests |
|---|---|---|---|---|
| T7.1 | Security review | M6 | Threat table re-checked; all mitigations tested | Security suite |
| T7.2 | Install and quickstart | M6 | Clean machine → first run using README only | Manual walkthrough |
| T7.3 | Retention and performance | M6 | Caps enforced; startup and replay budgets met | Perf script |
| T7.4 | `v0.1.0` release | T7.1–T7.3 | Tag, changelog, known limitations | Release checklist |

## 3. Risks

| Risk | Likelihood | Impact | Mitigation | Residual |
|---|---|---|---|---|
| Scope creep into a general agent platform | High | High | SCOPE non-goals; roadmap task IDs; reject unlisted work | Medium |
| DeepSeek model or pricing changes | Medium | Medium | Provider adapter, dated pricing snapshot, estimate labelled | Low |
| `node:sqlite` is a release candidate | Medium | Medium | Thin driver, pin Node 26, fallback to `better-sqlite3` behind the same interface | Low |
| Chaos produces unsolvable or broken states | Medium | High | Declared instances only, probe, reference plans, exhaustive schedules | Low |
| Determinism claims overreach | Medium | High | Contract is over action traces; docs and UI say "replayable", not "reproducible model" | Low |
| Evaluator accidentally rewards volume | Low | High | Exact counts, critical constraints, efficiency penalty, assertion sensitivity tests | Low |
| Studio polish consumes the schedule | Medium | Medium | Plain UI in M2; design pass isolated in M6 | Medium |
| Browser flakiness in CI | Medium | Medium | Logical waits, single Chromium, no retries for determinism, cached install | Medium |
| Windows contributors blocked | Medium | Low | WSL2 documented as the supported path | Medium |
| Name collision with existing projects | High | Medium | `PROPOSED` ADR-0017; no uniqueness claims; scoped package names; owner decision before launch | High |
| Leaderboard comparability | Medium | High | Version pinning, n thresholds, no cross-version pooling | Medium |
| Prompt injection mistaken for a system breach | Medium | Medium | Documented threat model; injection is a scored agent failure | Low |

## 4. Open questions

1. **Name and namespace.** `agentgauntlet/agent-gauntlet` and npm `agent-gauntlet` already exist. Keep the name, rename, or use a distinct product surface? ADR-0017 is `PROPOSED`.
2. **Score weights.** 60/20/10/10 is a starting hypothesis. Validate against the first 50 runs before freezing for Season One.
3. **Director default.** Mission 06 is adaptive; 01–05 are scripted. Should Season One make adaptive the default for all missions?
4. **Untrusted community missions.** Deferred until a container boundary is designed; Season Zero accepts data-only missions from maintainers.
5. **Local models.** The adapter could support an OpenAI-compatible local endpoint later; out of scope until the DeepSeek path is proven.
6. **Hosted verification.** Bundles are self-contained, but a public verifier is a separate service and a separate cost decision.
7. **Retention defaults.** 100 runs / 2 GB is a guess; measure real artifact sizes in M2.

## 5. Season Zero exit criteria

1. All P0 requirements in [SCOPE.md](SCOPE.md) pass.
2. Six missions, six reference plans, exhaustive adaptive schedules, all green in CI.
3. Liar fixture demonstrates `FALSE_VICTORY` end to end.
4. A bundle verifies offline on a second machine with no browser and no key.
5. No paid dependency in the core path; CI green with no API key.
6. A newcomer completes the README walkthrough without asking a question.

## 6. Recommended first milestone

**M1 — Foundations (T1.1–T1.6).** It is small, independently reviewable, and everything after it depends on the contracts, storage and CI being correct. Do not start the market before the contracts package exists.

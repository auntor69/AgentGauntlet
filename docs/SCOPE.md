# Scope and requirements

## Vision

Agent Gauntlet is a local-first adversarial arena where autonomous browser agents attempt real multi-step missions while a controlled director changes the environment underneath them. Every run is verified against application state, scored deterministically, recorded as a replayable bundle, and kept honest by a claim-versus-reality check. The product is equal parts engineering benchmark, spectator sport and failure catalogue.

## Who it is for

| User | What they get |
|---|---|
| Agent developer | A reproducible way to find where their agent breaks, with a bundle they can inspect and share |
| Applied AI team | A local, zero-infrastructure regression range for browser agents |
| Benchmark researcher | A deterministic chaos control plane and verifiable artifacts, not another static task list |
| Curious developer / viewer | A watchable run with a clear story: what the agent saw, tried, survived and failed |

## Product principles

1. The environment is the adversary; the evaluator is the referee; the model is the player.
2. A run must be interesting to watch and defensible to cite.
3. Nothing is true because the agent said it.
4. Difficulty is a property of the environment, not of a longer prompt.
5. A contributor can add difficulty without adding an application.
6. The core experience runs on one laptop with no account and no bill.

## Functional requirements

Priority: **P0** = Season Zero blocker, **P1** = Season Zero if it does not threaten the milestone, **P2** = Season One.

| ID | Requirement | Priority | Acceptance criteria | Owner doc |
|---|---|---|---|---|
| FR-001 | Run one mission end to end with the scripted `BASELINE-01` agent and no API key | P0 | From a clean clone, `npm run dev` + one UI action produces a completed run with score, events and frames | ARCHITECTURE, TESTING |
| FR-002 | Ship six missions in one arena | P0 | All six manifests validate; each has a passing baseline run in CI | MISSIONS |
| FR-003 | Select mission, agent, budgets and permitted modifiers before a run | P0 | Invalid combinations are rejected before the browser starts; guaranteed modifiers cannot be disabled; defaults come from the mission | MISSIONS, CHAOS |
| FR-004 | Watch a run live | P0 | Event feed, latest frame, active modifier, action count and cancel control update without reload | ARCHITECTURE |
| FR-005 | Show a verified result | P0 | Status, category scores, every assertion with observed/expected, duration, actions, token usage and cost estimate | EVALUATION |
| FR-006 | Replay a finished run | P0 | Timeline scrubbing shows the frame, action, tool result, chaos event and claim at each step | ARCHITECTURE |
| FR-007 | Evaluate from market state, never from agent text | P0 | Removing the agent's claim changes no assertion outcome except claim integrity | EVALUATION |
| FR-008 | Require a structured claim and detect false victories | P0 | Claim `success` + failed verification yields `FALSE_VICTORY`, cap 25, distinct UI | EVALUATION |
| FR-009 | Deterministic chaos for a fixed action trace | P0 | Same mission version, seed and recorded action trace reproduce identical chaos event ids, order and params | CHAOS |
| FR-010 | Director with a chaos budget, hard guarantees and a solvability guard | P0 | No run exceeds its fire budget; each fire passes the fulfillment-driven solvability probe; a guaranteed instance fires when its anchor occurs; if the anchor occurred and it did not fire, the run is `INFRA_ERROR` / `GUARANTEE_UNMET`; if the anchor never occurred, the run keeps its normal failure status and records `guaranteedUnmet`; no successful run can skip one; CI proves every mission solvable for every schedule the director can produce | CHAOS |
| FR-011 | DeepSeek adapter with budgets, retries, timeouts and cancellation | P0 | Malformed tool calls are rejected; 429/timeout retried ≤3; cancel takes effect within one step | AGENT_AND_TOOLS |
| FR-012 | Bind every run to immutable versions | P0 | Run row stores mission hash, evaluator version, modifier registry version, market version, pricing snapshot id and seed | ARCHITECTURE |
| FR-013 | Local run history and aggregates | P1 | History lists runs; aggregate view groups by mission + agent + model with n and success rate | EVALUATION |
| FR-014 | Hash-chained bundle with offline verification | P0 | `verify` recomputes the chain, checks artifact hashes and re-scores from `final-state.json` without a browser or key | ARCHITECTURE |
| FR-015 | Validate mission manifests on load | P0 | Unknown assertion, modifier, field or version fails closed with a precise error | MISSIONS |
| FR-016 | One concurrent run with a visible queue | P0 | A second start is queued, not run in parallel; queue state is visible | ARCHITECTURE |
| FR-017 | Cancel a run safely | P0 | Cancellation closes browser and market, writes a final event and status, keeps artifacts consistent | ARCHITECTURE |
| FR-018 | Structured, redacted logs | P0 | Logs are JSONL with run and event ids; a secret-canary test finds no key material | SECURITY |
| FR-019 | Distinguish failure classes | P0 | Agent failure, invalid behaviour, budget exhaustion, provider error, infra error and cancellation are visually and statistically distinct | EVALUATION |
| FR-020 | Retention and pruning | P1 | Oldest unstarred runs are pruned at the configured run/byte caps without corrupting the database | ARCHITECTURE |
| FR-021 | Reproduce a run from its manifest | P1 | Exporting a run's manifest and re-running it with the same agent seed recreates the starting conditions | MISSIONS |
| FR-022 | Report model usage and estimated cost | P1 | Token counts come from provider usage; cost uses the dated pricing snapshot and is labelled an estimate | COMPETITIVE_AND_COST |
| FR-023 | Baseline as solvability gate | P0 | CI fails if any mission's reference plan cannot pass its own assertions | TESTING |
| FR-024 | Create a duel from a completed run | P2 | Same mission, seed and script hash; two runs compared side by side | MISSIONS |

## Non-functional requirements

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| NFR-001 | Zero mandatory infrastructure cost | P0 | No account, card or hosted service needed for clone → test → baseline run |
| NFR-002 | Tests never spend money | P0 | Full CI passes with no `DEEPSEEK_API_KEY` present |
| NFR-003 | No secret exposure | P0 | Key absent from browser bundle, SQLite, events, frames, logs and Git; canary test enforces |
| NFR-004 | Run isolation | P0 | Fresh market process, browser context, port and token per run; no shared cookies or state |
| NFR-005 | Determinism contract | P0 | Chaos and evaluation reproduce for a fixed action trace; model nondeterminism is documented, not hidden |
| NFR-006 | Responsiveness | P1 | Market ready < 2 s after start; live event appears < 1 s after emission; 100-event replay loads < 2 s |
| NFR-007 | Bounded storage | P1 | Default caps 100 runs / 2 GB; pruning is observable and safe |
| NFR-008 | Accessibility | P1 | AA contrast, visible focus, keyboard replay controls, `prefers-reduced-motion` honoured |
| NFR-009 | Offline capability | P0 | Everything except real model calls works with no internet; UI explains the limitation |
| NFR-010 | Portability | P1 | macOS 14+, Ubuntu 22.04/24.04, Windows via WSL2; documented Chromium install |
| NFR-011 | CI within free tier | P1 | Public-repo CI completes in < 15 min per job with cached browsers |
| NFR-012 | Maintainable boundaries | P0 | Studio cannot import runner internals; market imports no runner or model code; contracts are the only shared surface |

## Season mapping

| Scope | Contents |
|---|---|
| **Season Zero (this blueprint)** | One arena, six missions, four modifiers, director v0, baseline + DeepSeek agents, objective evaluation, claim integrity, hash-chained bundles, live view, results, replay, local history |
| **Season One** | Adaptive director as the default for all missions, mirrored duels, Elo with confidence intervals, Break Ledger contributions, bundle export/import, hosted read-only verification |
| **Explicitly excluded** | Real shopping or payments, real accounts, hosted runner, multi-tenant auth, arbitrary contributed code, LLM judging, mobile apps, distributed execution, vector search, chat assistant, model training |

## Non-goals

- **Not a general agent framework.** The adapter contract is narrow on purpose.
- **Not a leaderboard launch.** Season Zero produces local results; comparability rules must exist before any public ranking.
- **Not tamper-proof.** The hash chain makes tampering evident; it does not resist an attacker with root on your machine.
- **Not a security sandbox for hostile code.** Season Zero runs only reviewed, in-repo missions. Docker-based isolation for untrusted missions is a later decision.
- **Not a replacement for WebArena or WebArena-Verified.** It tests a different axis: behaviour under controlled change.

## Definition of done for Season Zero

1. All P0 requirements pass their acceptance criteria.
2. Six missions pass their reference plans in CI, and each has at least one recorded failure mode from a real agent or from a deliberately weakened baseline.
3. A run bundle can be verified offline on a second machine with no browser and no API key.
4. The false-victory path is demonstrated end to end by a fixture agent that claims success while failing.
5. No paid service, account or secret is required to run the full test suite.
6. A newcomer can go from clone to first run using only the README.

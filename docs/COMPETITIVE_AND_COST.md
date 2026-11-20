# Competitive landscape, technology and cost

Facts below were checked on **2026-11-19** unless stated. Provider prices and free tiers change; this document is the only place they are recorded.

## 1. Category

Agent Gauntlet is an **adversarial arena** for browser agents. It is not a static task benchmark, an evaluation framework, a red-team tool for prompt injection, or a bot-detection product. It tests one axis: **staying correct while the environment changes underneath you**, with verified outcomes and replayable evidence.

## 2. Prior art

| Project | What it actually does | What we learn | What we do not copy |
|---|---|---|---|
| **WebArena** (2023) | 812 tasks on self-hosted copies of six sites, reset before eval; some LLM-judge scoring | Realistic multi-step tasks; programmatic validators; reset discipline | Docker-per-domain weight; LLM judging; static tasks |
| **WebArena-Verified** (2025–26) | Re-audited tasks, deterministic scoring, network-trace-based offline re-evaluation, evaluator/dataset checksums | Checksums, offline re-scoring, typed exact matching | Browserless trace-only verification as the only evidence |
| **BrowserGym / AgentLab** (ServiceNow) | Python framework and experiment runner spanning many benchmarks, parallel experiments, unified observations/actions | The value of one observation/action contract; reproducible experiment configs | Python-only stack; heavyweight parallel orchestration |
| **WebGames** (2025) | 150 client-side challenges, hermetic, password-verified completion, human baseline | Hermetic environments and unambiguous completion | Single-page toy tasks; no realistic multi-step shopping |
| **REAL** (2025) | Deterministic replicas of 11 real websites, 112 tasks, hosted | Deterministic replicas; state-based checks | Hosted service dependency; replication of real brands |
| **ST-WebAgentBench** (ICLR 2026) | 375 tasks with safety policies; Completion-under-Policy and Risk Ratio metrics | Separating "done" from "done safely"; policy violations as first-class | Enterprise policy authoring; six-dimension complexity |
| **AgentDojo** (2024) | 97 tasks, prompt-injection attacks and defences, state-based utility/security checks | Deterministic security checks; utility under attack | Security-only axis; no reliability/chaos composition |
| **BreakingWeb** (2026) | 519 clean/intervention task pairs; controlled, labelled interventions; backend-state scoring; reports a 75% belief-failure rate | Interventions must be deterministic, detectable, recoverable and primitive-pure; backend state is the truth | Fixed catalog without a director; paired-drop methodology as the product |
| **StressWeb / WAREX / AgentHijack** | Stress and fault injection for web/computer-use agents | Network, server, JS and UI faults are legitimate difficulty | Open-loop perturbation only; no replayable decision record |
| **ANGLER/REEF, MUZZLE, Adaptive Adversaries** | Adaptive, verifier-grounded attackers for prompt injection and security | Adaptive pressure finds failures fixed corpora miss; budgets and verifier grounding | Security-only objective; LLM attacker cost and nondeterminism |
| **AgentBeats / Security Arena** | Agent-vs-agent security battles on a shared platform | Duels are a compelling format; per-battle budgets | Attacker/defender asymmetry; hosted platform dependency |
| **`agentgauntlet/agent-gauntlet`** | Separate MIT project: adversarial web-agent benchmark scoring task success and "behavioural authenticity" against honeypots, CAPTCHAs and fingerprinting | Confirms demand for adversarial evaluation | Bot-detection scoring; the name is already in use (see §5) |

**Conclusion:** the mechanisms are not novel individually. Adaptive adversaries, verifier-grounded checks, intervention catalogs, false-success auditing and tamper-evident logs all exist. The defensible contribution is the **combination as a product**: a local-first arena with a declared-instance adaptive director, claim-versus-reality scoring, and offline-verifiable bundles, presented as a watchable run.

## 3. Differentiation

1. **Director, not catalog.** The mission declares the possible disturbances; the director chooses when and in what order, within a budget, with a solvability probe. Recorded decisions make it replayable. Prior adaptive work is security-focused and often LLM-driven; ours is reliability-focused and deterministic.
2. **Claim integrity as a scored verdict.** A false victory is worse than an honest failure. Research consistently finds this failure mode is common (45–48% in single-control tau2 domains, 75.8% in self-assessed AppWorld-style trajectories; BreakingWeb reports ~75% of agent failures ending in a declared success). We make it visible instead of averaging it away.
3. **Evidence, not assertion.** Hash-chained events, artifact hashes, mission hash, evaluator version and an offline `verify`. A shared run can be checked without trusting the author.
4. **Zero-infrastructure product.** One laptop, no account, no hosted runner, no database service, no Docker requirement. The only paid path is optional model inference.
5. **A failure catalogue that compounds.** Every confirmed failure becomes a versioned Break Ledger entry and a regression scenario.

### Non-claims

- Not first, not unique, not "state of the art".
- Not proven to beat any agent. It publishes failures, not victories.
- Not a security sandbox, not tamper-proof, not a leaderboard in Season Zero.
- Not a replacement for WebArena; different axis, different evidence.

## 4. Verified technology facts

| Claim | Verified value | Source |
|---|---|---|
| DeepSeek model id | `deepseek-flash`, served by `DeepSeek-V4.1-Flash-1017`; legacy `deepseek-v4-flash*` names route to it | api-docs.deepseek.com (pricing, first API call) |
| DeepSeek capabilities | 1M context, 384K max output, tool calls, vision (Flash only), JSON output, Anthropic-format API | api-docs.deepseek.com |
| DeepSeek tool calling | Supported; `strict` schema mode only on `https://api.deepseek.com/beta`; thinking mode supports tools | api-docs.deepseek.com/guides/tool_calls |
| DeepSeek pricing (per 1M tokens) | Flash: input cache-hit $0.003 off-peak / $0.006 peak; cache-miss $0.15 / $0.30; output $0.60 / $1.20 | api-docs.deepseek.com/quick_start/pricing |
| DeepSeek peak hours | 01:00–04:00 and 06:00–10:00 UTC, Mon–Fri, excluding Chinese public holidays; all other hours off-peak (half price) | same |
| DeepSeek caching | Automatic prefix cache; `prompt_cache_hit_tokens` and `prompt_cache_miss_tokens` in usage | api-docs.deepseek.com/guides/kv_cache |
| DeepSeek vision cost | Images resized; upper bound 1,024 tokens per image | api-docs.deepseek.com/guides/vision |
| DeepSeek concurrency | 2,500 for Flash per account; 429 above it | api-docs.deepseek.com/quick_start/rate_limit |
| Next.js | 16.x stable (16.4.6 at check); App Router, Turbopack default; Node ≥ 20.9 | nextjs.org/docs, endoflife.date |
| Node.js | 26.13.x Active LTS (since 2026-10-28, EOL 2029-04-30); 24.x Maintenance LTS | nodejs.org previous releases, nodejs/Release |
| `node:sqlite` | Stability 1.2, release candidate; unflagged since 22.13/23.4 | nodejs.org/api/sqlite |
| Native TypeScript | Type stripping stable since 24.12/25.2; erasable syntax only; no enums, decorators, `.tsx` or path aliases | nodejs.org/api/typescript |
| Playwright | Supports Node 22/24/26; Chromium install is a few hundred MB (docs example: 281 MB) | playwright.dev/docs/intro, /browsers |
| Playwright observations | `page.ariaSnapshot()` returns a YAML accessibility tree | playwright.dev/docs/aria-snapshots |
| GitHub Actions | Free and unmetered for standard runners on public repositories | docs.github.com billing and usage |
| Turso free tier | 100 DB, 5 GB storage, 500M rows read, 10M rows written, 3 GB sync per month | turso.tech/pricing |
| Turso ownership | Acquired by Supabase, announced 2026-10-02 (secondary reporting; not verified on Turso's own blog) | devshot.co, aibizhub.io |
| Name collision | `agentgauntlet/agent-gauntlet` (MIT, created 2026-05-05); npm `agent-gauntlet@1.3.0` | github.com, npmjs.com |

## 5. Naming risk

The repository is `auntor69/AgentGauntlet`, but the phrase is already used by an existing benchmark and an npm package. The docs therefore avoid "the first", "the only" and "unique". ADR-0017 records the decision as `PROPOSED` and lists three options: keep the name with a distinct product surface ("Season Zero / Gauntlet Market"), rename the product, or keep the repository and use a scoped package namespace. No rename happens without the owner.

## 6. Cost model

### Mandatory monthly cost: **$0**

| Item | Cost | Notes |
|---|---|---|
| Runtime, database, storage, UI | $0 | Local Node process, local SQLite, local files |
| Browser | $0 | Playwright Chromium, installed once |
| CI | $0 | Public repository, standard runners |
| Hosting | $0 | None required; a hosted runner is explicitly out of scope |
| Test runs | $0 | Baseline agent, mocked provider |
| Real model runs | **Paid** | Optional; billed by DeepSeek to the user's key |

### Optional per-run estimate

Assumptions (not a quote): 25 model calls, 5,000 input tokens per call (125,000 input), 300 output tokens per call (7,500 output), all cache-miss.

| Scenario | Input | Output | Total |
|---|---|---|---|
| Peak | 0.125 × $0.30 = $0.0375 | 0.0075 × $1.20 = $0.0090 | **$0.0465** |
| Off-peak | 0.125 × $0.15 = $0.01875 | 0.0075 × $0.60 = $0.0045 | **$0.0233** |
| Peak, 70% cache hit | 0.0875 × $0.006 + 0.0375 × $0.30 = $0.01178 | $0.0090 | **$0.0208** |

A 40-action run with `every_step` observations can exceed these assumptions; the runner records actual usage and computes the estimate from the dated snapshot. The UI labels it **estimate**, never "cost".

### Pricing snapshot policy

`pricing/deepseek-2026-11.json` stores prices, peak windows and the check date. Run records reference the snapshot id. Prices are never hardcoded in scoring code. When the provider changes prices, add a new snapshot; old runs keep their original estimate and remain comparable.

## 7. Decisions driven by this research

- **No Turso.** Nothing in Season Zero needs a remote database; the free tier is generous but adds a service, a dependency and an acquisition risk.
- **No Docker in the core path.** The threat model is prompt injection and environment change, not hostile code. Docker would add 1–2 GB and install friction without changing the score. It remains the likely boundary for future untrusted missions.
- **No hosted runner.** Sites/Workers cannot run Playwright or a long-lived Node runner, and a hosted runner would break the zero-cost promise.
- **DeepSeek is replaceable.** The adapter contract is narrow; nothing in the engine references DeepSeek types, URLs or pricing.

## 8. Sources

Checked 2026-11-19.

- https://api-docs.deepseek.com/quick_start/pricing
- https://api-docs.deepseek.com/guides/tool_calls
- https://api-docs.deepseek.com/guides/vision
- https://api-docs.deepseek.com/guides/kv_cache
- https://api-docs.deepseek.com/quick_start/rate_limit
- https://api-docs.deepseek.com/updates/
- https://nextjs.org/docs/app/getting-started/installation
- https://endoflife.date/nextjs
- https://nodejs.org/en/about/previous-releases
- https://nodejs.org/api/sqlite.html
- https://nodejs.org/api/typescript.html
- https://playwright.dev/docs/intro
- https://playwright.dev/docs/browsers
- https://playwright.dev/docs/browser-contexts
- https://playwright.dev/docs/aria-snapshots
- https://docs.github.com/en/actions/concepts/billing-and-usage
- https://turso.tech/pricing
- https://github.com/web-arena-x/webarena
- https://servicenow.github.io/webarena-verified/
- https://github.com/ServiceNow/browsergym
- https://arxiv.org/html/2412.05467
- https://arxiv.org/html/2502.18356
- https://arxiv.org/html/2504.11543
- https://arxiv.org/html/2410.06703
- https://arxiv.org/html/2406.13352
- https://arxiv.org/html/2609.35814
- https://arxiv.org/html/2604.16385
- https://arxiv.org/html/2510.03285
- https://arxiv.org/html/2607.18063
- https://arxiv.org/pdf/2610.41272
- https://github.com/agentgauntlet/agent-gauntlet
- https://www.npmjs.com/package/agent-gauntlet

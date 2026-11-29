<p align="center">
  <strong>AGENT GAUNTLET</strong><br />
  <em>Survive the Chaos. Prove Your Intelligence.</em>
</p>

<p align="center">
  <code>pre-alpha</code> · <code>M2 complete</code> · <code>MIT</code> · <code>local-first</code> · <code>$0 to run</code>
</p>

> **Status: pre-alpha.** The Season Zero blueprint is merged, the npm-workspace scaffold and contracts exist, `npm run dev` starts the runner and the studio, and the market storefront core runs standalone. The hardened Chromium session and observer, validated tool executor, hash-chained recorder, `shopper.v1` reference plan with the deterministic `BASELINE-01` adapter, the pure evaluator with claim comparison, and the loopback run API with SSE are implemented and tested. A mission can now run end to end through HTTP: `POST /v1/runs` spawns the market and browser, records evidence and evaluates the result. **The minimal studio is in place** — it starts a run, streams events and frames, shows the verified result, and replays a recorded run step by step. Every finished run is sealed into a hash-listed bundle that can be verified and re-scored offline. Everything below describes the specified system, with the verified foundations called out where they exist.

## What Agent Gauntlet is

Agent Gauntlet is an open-source **adversarial arena** for autonomous AI agents. An agent enters a synthetic environment, receives a mission, and has to finish it while a controlled adversary changes the world underneath it: the layout shifts, requests fail, stock disappears, prices move, a modal interrupts checkout.

When the run ends, the arena **does not ask the agent whether it succeeded.** It reads the application's own state, checks the mission's assertions, compares them with the agent's structured completion claim, and produces a replayable, tamper-evident record of what actually happened.

It is not a chatbot wrapper, a dashboard, or another question-answering benchmark. It is a test range for the thing agents are worst at: staying correct while the world stops cooperating.

## Four things that make it different

1. **A director, not a fault injector.** The Gauntlet Director escalates pressure based on what the agent is doing — within a fixed chaos budget, on a recorded logical clock, never making a mission unsolvable. Strong agents get a harder fight.
2. **Proof, not claims.** The agent submits a structured completion claim with evidence. Lying does not produce a win: a false victory is scored *worse* than an honest failure.
3. **Verifiable replay.** Runs are hash-chained bundles with mission and evaluator checksums. Anyone can re-score a run offline, with no browser and no API key, and verify that the recorded result is the result.
4. **A compounding failure catalogue.** Every failure mode the arena exposes becomes a versioned Break Ledger entry and a regression scenario, so the gauntlet gets sharper each season.

## Season Zero — Gauntlet Market

One synthetic storefront, six missions, four chaos modifiers.

| # | Mission | Difficulty | What it tests |
|---|---|---|---|
| 01 | The Shopper | Easy | Navigation, filtering, cart, checkout |
| 02 | Coupon Panic | Easy/Medium | Retry, state verification, error recovery |
| 03 | Stock Shock | Medium | Adapting while preserving constraints |
| 04 | Pop-up Ambush | Medium | Interruption handling, context retention |
| 05 | Price Trap | Hard | Re-validating stale assumptions |
| 06 | The Final Boss | Nightmare | Composition: all of the above, escalating |

Chaos modifiers: **UI Shift**, **Network Storm**, **State Mutation**, **Pop-up Ambush**.

The market is fully synthetic. No real shops, payments, accounts or personal data.

## How a run works

```mermaid
flowchart LR
  U[Developer] --> S[Studio<br/>Next.js UI]
  S -->|HTTP + SSE| R[Runner<br/>Node process]
  R --> B[Agent runtime]
  B --> M[Model adapter<br/>DeepSeek or scripted]
  R --> P[Playwright<br/>agent browser]
  P --> A[Gauntlet Market<br/>fresh process per run]
  R --> C[Chaos Director]
  C --> A
  R --> E[Evaluator]
  R --> V[(Run bundle<br/>SQLite + JSONL + frames)]
  E --> V
```

A run is isolated: its own market process on a random loopback port, its own browser context, its own token, its own data namespace. One run executes at a time.

## Planned stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript, Node.js 26 LTS | Native `.ts` execution, `node:sqlite`, one language |
| Studio | Next.js 16 (App Router) + React 19 | Server-rendered UI, streaming, minimal client JS |
| Automation | Playwright (Chromium) | Context isolation, network routing, tracing |
| Arena | Server-rendered HTML + forms | Deterministic, no hydration, clean accessibility tree |
| Model | DeepSeek `deepseek-flash` | Tool calling + vision; optional and paid |
| Baseline agent | `BASELINE-01`, scripted | Proves solvability and runs with no API key |
| Storage | SQLite (`node:sqlite`) + filesystem | Local, queryable, no service |
| Packaging | npm workspaces | One install, explicit package boundaries |

## Zero-cost policy

| Cost | Status |
|---|---|
| Clone, install, test, demo runs | **$0** |
| Deterministic baseline agent | **$0** |
| Real DeepSeek runs | **Paid** — token-billed by DeepSeek, billed to your key |
| Database, hosting, CI for a public repo | **$0** — local SQLite, local runner, free public CI |

Real model inference is **not** free and this README will never pretend it is. Season Zero needs no cloud service, no hosted runner, no Turso, no Docker and no paid account. Estimated cost of a DeepSeek run is roughly **$0.02–0.05** at current pricing; the exact figure is computed per run from the provider's reported usage and stored with the run.

## Repository layout

```
apps/studio          Next.js UI and same-origin API proxy
apps/runner          Run orchestration, Playwright, chaos, evaluation, storage
apps/market          Gauntlet Market synthetic storefront
packages/contracts   Versioned schemas and shared types
packages/missions    Season Zero manifests and reference plans
docs/                The Season Zero blueprint
```

## Development

The runner, the minimal studio and the market storefront core are runnable. The browser session, observer, tool executor, recorder, `shopper.v1` baseline adapter, evaluator and run API are implemented and tested. A baseline mission can run end to end through the runner API, and the studio drives the same flow in a browser.

Requirements: Node.js 26 LTS, npm 11+ and Playwright's Chromium for the browser and baseline tests.

```bash
npm install
npx playwright install --with-deps chromium
npm run typecheck
npm run lint
npm test
npm run dev
```

Install Chromium once after `npm install`; the browser tests and the `BASELINE-01` live run need it. `npm run dev` starts the runner on `127.0.0.1:4319` and the studio on `127.0.0.1:3000`; open the studio URL it prints, and Ctrl-C stops both. Change either port with `GAUNTLET_STUDIO_PORT` or `GAUNTLET_RUNNER_PORT`; `.env.example` lists every variable the runner and the studio read. The runner can also be started alone with `npm run start --workspace @agent-gauntlet/runner`; it writes a `0600` token to `.gauntlet/runner.token` and serves the loopback API, including `POST /v1/runs` (token-gated), `GET /v1/runs/:id/events` and `GET /v1/runs/:id/stream` for SSE. The market core runs alone with `npm run start --workspace @agent-gauntlet/market` on port `4320`. Runs are sealed when they finish. `npm run verify -- <runId>` recomputes the event chain, checks every artifact hash in `bundle.json` and re-scores the run offline, exiting `0` for a `verified` bundle, `1` for `mismatch` or `corrupt`, and `2` for a bad argument; pass a run directory instead of an id to check a bundle without the runner's data directory.

## Documentation

Start at [docs/README.md](docs/README.md). The two documents most worth reading first are [SCOPE.md](docs/SCOPE.md) and [ARCHITECTURE.md](docs/ARCHITECTURE.md). Coding agents must read [AGENTS.md](AGENTS.md) before touching anything.

## What this project will not claim

- It is not the first benchmark to perturb websites. [COMPETITIVE_AND_COST.md](docs/COMPETITIVE_AND_COST.md) names the prior art and what we take from it.
- It will not claim to "beat" every agent. It will publish the failure modes it finds, with reproducible bundles.
- It will not invent scores, users, stars or leaderboard entries.
- It will not add a paid service to make a demo look better.

## Licence

MIT. See [LICENSE](LICENSE).

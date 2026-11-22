# Season Zero blueprint

This directory is the engineering specification for Agent Gauntlet Season Zero. It is deliberately small: each concern has exactly one owning document. If two documents disagree, the owning document wins and the other is a bug.

## Reading order

| # | Document | Owns |
|---|---|---|
| 1 | [SCOPE.md](SCOPE.md) | Vision, requirements, acceptance criteria, non-goals |
| 2 | [ARCHITECTURE.md](ARCHITECTURE.md) | Processes, boundaries, data flow, lifecycle, storage, event schema, failure matrix |
| 3 | [AGENT_AND_TOOLS.md](AGENT_AND_TOOLS.md) | Adapter contract, tool schemas, agent loop, budgets, providers |
| 4 | [MISSIONS.md](MISSIONS.md) | Manifest schema, fulfillment spec, registry, the six Season Zero missions |
| 5 | [CHAOS_DIRECTOR.md](CHAOS_DIRECTOR.md) | Modifiers, triggers, seeds, director policy, determinism |
| 6 | [EVALUATION.md](EVALUATION.md) | Assertions, claim integrity, scoring, statuses, statistics |
| 7 | [SECURITY.md](SECURITY.md) | Trust boundaries, threats, key handling, sandboxing |
| 8 | [TESTING.md](TESTING.md) | Test layers, fixtures, CI, quality gates |
| 9 | [ROADMAP.md](ROADMAP.md) | Milestones, task IDs, risks, exit criteria |
| 10 | [COMPETITIVE_AND_COST.md](COMPETITIVE_AND_COST.md) | Prior art, differentiation, verified facts, cost model, sources |
| 11 | [DECISIONS.md](DECISIONS.md) | Architecture decision records |

`README.md` (repository root) is the landing page. `AGENTS.md` is normative for coding agents. `CONTRIBUTING.md` covers contribution process.

## Source-of-truth rules

- **Score weights and formulas** exist only in `EVALUATION.md`. Other documents link to them.
- **Status values** are defined in `ARCHITECTURE.md` §8 and used verbatim everywhere.
- **Schema versions** are defined in `packages/contracts` when code exists; until then, this directory is authoritative.
- **Tool names and schemas** exist only in `AGENT_AND_TOOLS.md`.
- **Modifier semantics** exist only in `CHAOS_DIRECTOR.md`.
- **Mission data** is specified in `MISSIONS.md`; executable reference plans live in `packages/missions/src/plans`. Mission manifests are still specification-only until the run pipeline registers them.
- **Provider prices, free tiers and competitor facts** exist only in `COMPETITIVE_AND_COST.md`, with the date checked. Catalog prices and mission totals are mission data in `MISSIONS.md`.

## Schema versions

| Schema | Version | Owner |
|---|---|---|
| Mission manifest | `gauntlet.mission.v1` | [MISSIONS.md](MISSIONS.md) §1 |
| Fulfillment spec | `gauntlet.fulfillment.v1` | [MISSIONS.md](MISSIONS.md) §2 |
| Event line | `gauntlet.event.v1` | [ARCHITECTURE.md](ARCHITECTURE.md) §7 |
| Assertion registry | `gauntlet.assertions.v1` | [EVALUATION.md](EVALUATION.md) §3 |
| Modifier registry | `gauntlet.modifier.v1` | [CHAOS_DIRECTOR.md](CHAOS_DIRECTOR.md) §4 |
| Observation | `gauntlet.observation.v1` | [AGENT_AND_TOOLS.md](AGENT_AND_TOOLS.md) §4 |
| Tool call | `gauntlet.tool.v1` | [AGENT_AND_TOOLS.md](AGENT_AND_TOOLS.md) §5 |
| Claim | `gauntlet.claim.v1` | [AGENT_AND_TOOLS.md](AGENT_AND_TOOLS.md) §5 |
| Market snapshot | `gauntlet.market.v1` | [ARCHITECTURE.md](ARCHITECTURE.md) §5 |
| Run bundle | `gauntlet.bundle.v1` | [ARCHITECTURE.md](ARCHITECTURE.md) §6.1 |

## Glossary

| Term | Meaning |
|---|---|
| **Arena** | A synthetic application agents act inside. Season Zero has one: Gauntlet Market. |
| **Run** | One agent's attempt at one mission version. The UI calls it a battle. |
| **Duel** | Two runs on the same mission version, seed and scripted chaos, compared. Season One. |
| **Director** | The chaos control plane that decides when a modifier fires. |
| **Modifier** | A named, versioned disturbance type: UI Shift, Network Storm, State Mutation, Pop-up Ambush. |
| **Assertion** | A deterministic check against authoritative state, from a fixed registry. |
| **Claim** | The agent's structured completion report, compared against verified state. |
| **False victory** | A success claim that verified state contradicts. Scored worse than failure. |
| **Bundle** | A run's hash-chained events, artifacts and checksums, sufficient for offline re-scoring. |
| **Baseline** | `BASELINE-01`, the scripted deterministic agent that needs no API key. |
| **Fulfillment spec** | The manifest's machine-readable definition of a valid order, used only by the solvability probe. |

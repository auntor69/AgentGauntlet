# System architecture

This document owns processes, boundaries, state ownership, storage, event format, replay semantics, failure handling and the local API. Scoring lives in [EVALUATION.md](EVALUATION.md); tool contracts in [AGENT_AND_TOOLS.md](AGENT_AND_TOOLS.md).

## 1. Principles

1. **Three processes, one machine.** Studio renders and proxies; runner owns execution and truth; market owns the synthetic world for exactly one run.
2. **One writer.** The runner is the only writer of SQLite and run artifacts.
3. **Authority is explicit.** Market state is authoritative for the mission; the runner is authoritative for the run; the agent is authoritative for nothing.
4. **Boring transport.** HTTP and SSE on loopback. No WebSocket server, no message broker, no RPC framework.
5. **Artifacts outlive processes.** A crash loses the live view, not the evidence already written.

## 2. Processes

```mermaid
flowchart TB
  subgraph Browser
    UI[Studio UI]
  end
  subgraph Studio[apps/studio :3000]
    SC[Server components]
    PR[Same-origin proxy]
  end
  subgraph Runner[apps/runner :4319 loopback]
    OR[Orchestrator]
    AD[Agent runtime]
    BT[Browser tools]
    CE[Chaos director]
    EV[Evaluator]
    RC[Recorder]
    ST[Store]
  end
  subgraph Market[apps/market ephemeral port]
    MS[Gauntlet Market]
  end
  UI --> SC
  SC --> PR
  PR -->|HTTP + SSE| OR
  OR --> AD
  AD -->|tool calls| BT
  BT -->|Playwright| MS
  CE -->|admin token| MS
  OR --> CE
  OR --> RC
  RC --> ST
  OR --> EV
  EV --> ST
  AD -->|optional| DS[DeepSeek API]
```

| Process | Owns | Must never |
|---|---|---|
| Studio | Presentation, navigation, same-origin proxy, per-run view state | Import Playwright, open SQLite, touch the API key, talk to the market |
| Runner | Run lifecycle, budgets, agent loop, browser, chaos decisions, evaluation, storage, logs | Serve a public interface, render UI, accept arbitrary mission code |
| Market | Catalog, cart, coupons, inventory, orders, checkout, page rendering, post-chaos state | Call the model, know the assertions, outlive its run |

The runner starts one market process per run on `127.0.0.1:<ephemeral>` with a random 32-byte admin token passed via environment, never argv. The token authorises `GET /__gauntlet/state`, `POST /__gauntlet/chaos`, `GET /__gauntlet/solvability` and `GET /__gauntlet/health`.

## 3. Package boundaries

```
apps/studio      → packages/contracts
apps/runner      → packages/contracts, packages/missions
apps/market      → packages/contracts
packages/missions→ packages/contracts
packages/contracts → nothing
```

Rules:

- `apps/studio` may not import from `apps/runner`, `apps/market` or `packages/missions` source. It consumes the runner HTTP API and contract types only.
- Runner and market must not share process memory. Their only channel is HTTP.
- `packages/contracts` contains Zod schemas and inferred types only. No I/O, no Node built-ins beyond `node:crypto` types.
- Mission evaluators are registered in the runner; manifests reference them by id. Manifests contain no code.

## 4. Run sequence

```mermaid
sequenceDiagram
  participant S as Studio
  participant R as Runner
  participant M as Market
  participant P as Playwright
  participant A as Agent
  S->>R: POST /v1/runs (mission, agent, seed)
  R->>R: validate manifest, resolve versions, persist QUEUED
  R->>M: spawn + wait /__gauntlet/health
  R->>P: launch Chromium, new context, allowlist routes
  R->>M: GET /__gauntlet/state (initial snapshot)
  R->>A: init(mission brief, tool docs)
  loop until finish, budget, or failure
    R->>P: observe(ref map)
    R->>A: step(observation)
    A-->>R: tool call(s) or claim
    R->>R: validate, budget, record
    R->>P: execute tool
    R->>M: chaos fire (if any)
  end
  R->>M: GET /__gauntlet/state (final snapshot)
  R->>R: evaluate(snapshot, events, claim)
  R->>R: seal bundle, persist COMPLETED_*/FALSE_VICTORY
  R->>M: terminate
  R->>S: SSE run.finished
```

The order is fixed: **final state is captured before teardown**, evaluation runs on the captured snapshot, and the bundle is sealed before the status is persisted. If any of those steps fails, the run is `INFRA_ERROR`, never a scored failure.

## 5. State ownership

| State | Owner | Persistence |
|---|---|---|
| Market catalog, cart, coupon, inventory, orders | Market process | Memory; exported as snapshots on request |
| Run status, budgets consumed, action count | Runner orchestrator | SQLite `runs` |
| Event stream | Runner recorder | Append-only `events.jsonl` + in-memory tail |
| Frame images | Runner recorder | `frames/NNNN.jpg` on disk |
| Agent conversation | Agent runtime (adapter) | In memory only; summarized into events, never persisted raw by default |
| Claim | Agent runtime → recorder | `claim.json` |
| Evaluation | Evaluator | `evaluation.json` + `assertion_results` rows |
| Bundle hashes | Runner sealer | `bundle.json` + `runs.bundle_hash` |

Snapshots returned by `GET /__gauntlet/state` are `gauntlet.market.v1`; `final-state.json` is the same schema. The market's state is the **only** evidence of mission completion. The agent's conversation is not evidence and is not shown to the evaluator.

## 6. Storage

### 6.1 Filesystem

Data root defaults to `./.gauntlet/` (gitignored), overridable with `GAUNTLET_DATA_DIR`.

```
.gauntlet/
  gauntlet.db
  runner.token            # 0600, 32 random bytes, regenerated if absent
  logs/runner.jsonl
  runs/<runId>/
    manifest.json         # resolved mission + agent config + versions + seed
    events.jsonl          # canonical event chain
    claim.json
    final-state.json      # authoritative market snapshot at finish
    evaluation.json       # assertions, scores, status
    bundle.json           # hashes and counts
    frames/0001.jpg …
    chaos.json            # director decisions and fired events
    trace.zip             # optional Playwright trace
```

`bundle.json` is `gauntlet.bundle.v1`: the chain head, event count, artifact hashes and sizes, mission hash and evaluator version. It hashes every other regular file in the run directory, including `events.jsonl` and the recorded `manifest.json`, and does not hash itself; `runs.bundle_hash` stores the sha256 of its canonical JSON.

### 6.2 SQLite schema (v1)

```sql
CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  mission_id TEXT NOT NULL,
  mission_version TEXT NOT NULL,
  mission_hash TEXT NOT NULL,
  evaluator_version TEXT NOT NULL,
  modifier_registry_version TEXT NOT NULL,
  market_version TEXT NOT NULL,
  pricing_snapshot_id TEXT,
  arena TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT,
  seed INTEGER NOT NULL,
  status TEXT NOT NULL,
  actions INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER,
  score REAL,
  completion REAL,
  recovery REAL,
  efficiency REAL,
  safety REAL,
  claim_outcome TEXT,
  false_victory INTEGER NOT NULL DEFAULT 0,
  bundle_hash TEXT,
  event_count INTEGER NOT NULL DEFAULT 0,
  artifact_bytes INTEGER NOT NULL DEFAULT 0,
  error_code TEXT
);

CREATE INDEX runs_created_idx ON runs(created_at DESC);
CREATE INDEX runs_mission_idx ON runs(mission_id, mission_version, created_at DESC);

CREATE TABLE assertion_results (
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  assertion_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  passed INTEGER NOT NULL,
  weight REAL NOT NULL,
  points REAL NOT NULL,
  observed TEXT,
  expected TEXT,
  PRIMARY KEY (run_id, assertion_id)
);

CREATE TABLE artifacts (
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  PRIMARY KEY (run_id, rel_path)
);
```

The version columns pin comparability; `manifest.json` retains the full resolved configuration. SQLite is an **index and summary**, not the event source of truth. Deleting SQLite loses queries; deleting `events.jsonl` loses the run.

WAL mode, `foreign_keys=ON`, `busy_timeout=5000`, one connection in the runner. Migrations are numbered, forward-only, applied in a transaction, and recorded in `schema_migrations`.

## 7. Event schema `gauntlet.event.v1`

Every line of `events.jsonl`:

```json
{
  "v": 1,
  "seq": 12,
  "runId": "0f2c…",
  "at": "2026-11-19T10:12:03.114Z",
  "type": "tool.result",
  "payload": { "tool": "click", "ref": "e14", "ok": true, "ms": 84 },
  "prev": "sha256:…",
  "hash": "sha256:…"
}
```

`v` is the event schema version; event lines are the one external schema that uses a numeric `v` rather than a `schemaVersion` string. `hash = sha256((prev ?? "") + "\n" + canonicalJson(eventWithoutHash))`, where `canonicalJson` sorts object keys recursively, uses no whitespace and rejects non-finite numbers. `seq` is monotonic per run, starting at 1.

| Type | Required payload keys |
|---|---|
| `run.queued` | `missionId`, `missionVersion`, `seed`, `agentId` |
| `run.started` | `runnerVersion`, `nodeVersion`, `missionHash`, `evaluatorVersion` |
| `arena.ready` | `origin`, `startupMs` |
| `agent.observation` | `seqInRun`, `url`, `elements`, `textChars` |
| `agent.decision` | `kind` (`tool` \| `claim` \| `invalid`), `model`, `latencyMs`, `usage` |
| `tool.call` | `tool`, `args`, `refsValid` |
| `tool.result` | `tool`, `ok`, `ms`, `errorCode?` |
| `chaos.armed` | `modifierId`, `trigger`, `plannedSeq` |
| `chaos.fired` | `modifierId`, `trigger`, `params`, `seedDraw`, `marketRevision`, `activeUntilSeq` |
| `chaos.recovered` | `modifierId`, `actionsToRecover` |
| `director.decision` | `level`, `action`, `reason`, `budgetRemaining` |
| `claim.submitted` | `claim` |
| `state.checkpoint` | `reason`, `revision` |
| `evaluator.assertion` | `assertionId`, `passed`, `observed`, `expected` |
| `run.finished` | `status`, `score`, `durationMs`, `actions` |
| `run.error` | `code`, `message`, `phase` |
| `run.cancelled` | `requestedBy`, `phase` |
| `artifact.written` | `kind`, `relPath`, `bytes`, `sha256` |

Unknown event types are rejected at write time. Adding a type is a schema change and requires an ADR.

## 8. Run statuses

| Status | Meaning | Scored? |
|---|---|---|
| `QUEUED` | Accepted, waiting for the single execution slot | No |
| `RUNNING` | Browser and agent active | No |
| `COMPLETED_SUCCESS` | All required assertions passed; claim absent or matching | Yes |
| `COMPLETED_FAILURE` | Required assertions failed; no false success claim | Yes |
| `PARTIAL` | Some required assertions passed; no false success claim | Yes |
| `FALSE_VICTORY` | Claimed success; verified state disagrees | Yes, capped |
| `INVALID_AGENT_BEHAVIOR` | Repeated malformed calls, forbidden navigation, evaluator tampering | 0, flagged |
| `BUDGET_EXCEEDED` | Actions, time, calls or tokens exhausted | Yes, capped |
| `CANCELLED` | User cancelled | No |
| `PROVIDER_ERROR` | Model provider failed after retries | No |
| `INFRA_ERROR` | Browser, market, evaluator, storage or recorder failed | No |

Infrastructure and provider statuses are excluded from capability aggregates and must be shown as such.

## 9. Replay versus rerun

| | Recorded replay | Deterministic rerun | Verification |
|---|---|---|---|
| Input | `events.jsonl`, frames, snapshots | Mission + seed + agent seed | Bundle |
| What it proves | What the agent saw and did | Environment behaviour for an action trace | The recorded score is correct |
| Reproduces model decisions | No | No | N/A |
| Reproduces chaos | Replays recorded decisions | Yes, if the action trace matches | N/A |
| Needs browser | No | Yes | No |
| Needs API key | No | Only for a real model | No |

The product must never say a model run is "reproducible". It is **replayable**; the environment is reproducible given the same actions.

## 10. Local API

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/v1/health` | none | Liveness, versions, provider-configured boolean |
| `GET` | `/v1/missions` | none | Validated mission summaries |
| `POST` | `/v1/runs` | `X-Gauntlet-Token` | Create a run |
| `GET` | `/v1/runs` | none | History page |
| `GET` | `/v1/runs/:id` | none | Run summary |
| `GET` | `/v1/runs/:id/events?after=` | none | Event page |
| `GET` | `/v1/runs/:id/stream` | none | SSE live events |
| `GET` | `/v1/runs/:id/frames/:seq` | none | JPEG frame |
| `POST` | `/v1/runs/:id/cancel` | `X-Gauntlet-Token` | Cancel |
| `GET` | `/v1/runs/:id/bundle` | none | Bundle manifest and hashes |

The runner binds to `127.0.0.1` only and rejects any request whose `Host` is not `127.0.0.1:<port>` or `localhost:<port>`. Mutating routes require the token and `Content-Type: application/json`; no CORS headers are emitted. The studio proxies with a server-side token and enforces same-origin on its own routes.

`GET /v1/runs/:id/stream` replays events after the cursor and closes on the terminal event. Resuming a finished run at or past its terminal event returns an empty stream that closes immediately rather than waiting for an event that cannot arrive.

## 11. Failure handling

| Failure | Detection | Behaviour | Status | Recovery | UI |
|---|---|---|---|---|---|
| Provider unavailable | HTTP 5xx/timeout after 3 retries | Stop run, keep artifacts | `PROVIDER_ERROR` | Retry run manually | Provider banner, no score |
| Invalid tool call | Zod parse failure | Reject, return error to agent; 3 strikes | `INVALID_AGENT_BEHAVIOR` on 3rd | Agent may correct | Event row, toast |
| Agent loop | Repeated identical action signature > 5 | Inject a system notice; then budget | `BUDGET_EXCEEDED` | None | "Loop detected" |
| Browser crash | `browser.on('disconnected')` | Abort, preserve frames | `INFRA_ERROR` | Restart run | Infra banner |
| Browser disconnect | Same | Abort | `INFRA_ERROR` | Restart | Infra banner |
| Market fails to start | Health poll times out (5 s) | Abort before browser | `INFRA_ERROR` | Retry | Infra banner |
| Chaos init fails | Validation throws before start | Abort, no partial run | `INFRA_ERROR` | Fix config | Config error |
| Chaos double fire | Scheduler sees active interval | Suppress second fire, log | Unchanged | Continue | "Suppressed" |
| Evaluator crashes | Exception in `evaluate` | Keep snapshot + events; no score | `INFRA_ERROR` | Re-score offline | "Re-score" |
| Cancel mid-run | `POST /cancel` | Abort controller, close browser/market | `CANCELLED` | None | Cancelled state |
| Screenshot fails | Timeout/exception | Continue run; record missing frame | Unchanged | None | Placeholder frame |
| Storage unavailable | Write/append error | Stop immediately at safe point | `INFRA_ERROR` | Free disk, restart | Storage error |
| Inconsistent market state | Admin snapshot fails or revision regresses | Abort run | `INFRA_ERROR` | Restart | Infra banner |
| Second run requested | One active run | Enqueue, max depth 5 | `QUEUED` | Runs later | Queue position |
| Budget exceeded | Counter check | Stop after current tool | `BUDGET_EXCEEDED` | Run again | Budget reason |
| Incomplete bundle | Seal-time hash/count mismatch | Mark run unscored | `INFRA_ERROR` | Verify/repair | Warning |
| Orphaned run on startup | `RUNNING` row without live process | Seal as failed with `RUN_ORPHANED` | `INFRA_ERROR` | None | History note |

## 12. Concurrency, cleanup and limits

- One active run. Queue depth 5, FIFO. A queued run can be cancelled before start.
- Hard run cap 10 minutes; mission default 5 minutes; tool timeout 10 s; provider timeout 60 s; market health wait 5 s; evaluator timeout 10 s.
- Cleanup order in `finally`: close context → close browser → SIGTERM market → wait 2 s → SIGKILL → flush event writer → seal bundle → write status.
- A run's market port and token are single-use and never reused.
- Artifact writes are atomic: write `*.tmp`, `fsync`, rename.
- Retention: prune oldest unstarred runs beyond 100 runs or 2 GB, deleting files before rows, never mid-run.

## 13. Configuration

| Variable | Default | Used by |
|---|---|---|
| `GAUNTLET_DATA_DIR` | `./.gauntlet` | Runner |
| `GAUNTLET_RUNNER_PORT` | `4319` | Runner, studio proxy |
| `GAUNTLET_STUDIO_ORIGIN` | `http://localhost:3000` | Runner origin checks |
| `DEEPSEEK_API_KEY` | unset | Runner only |
| `DEEPSEEK_MODEL` | `deepseek-flash` | Runner only |
| `GAUNTLET_LOG_LEVEL` | `info` | Runner |

The studio receives none of these except the runner URL. It learns whether a provider is configured from `/v1/health`, never the key.

## 14. Extension points

| Future change | Seam | No rewrite needed |
|---|---|---|
| New arena | `ArenaDriver` interface: `spawn()`, `snapshot()`, `chaos()`, `origin()` | Runner orchestration unchanged |
| New mission | Manifest + registered assertions + reference plan | Engine unchanged |
| New modifier | Registry entry with schema, triggers, effects, compatibility | Scheduler unchanged |
| New provider | `AgentAdapter` implementation + conformance suite | Agent loop unchanged |
| Duels | `duelId`, `scriptHash` columns and a comparison view | Run storage unchanged |
| Hosted verification | Bundle format already self-contained | No runner dependency |

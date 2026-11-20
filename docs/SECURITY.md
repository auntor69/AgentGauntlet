# Security and threat model

## 1. Scope and assumptions

Season Zero runs on one developer's machine, against one reviewed synthetic application, with one reviewed set of missions. It is **not** a multi-tenant service, **not** a sandbox for hostile code, and **not** hardened against an attacker who already has root on the host.

Within those assumptions it must protect: the model API key, the user's filesystem, run integrity, and the boundary between runs.

## 2. Assets

| Asset | Why it matters | Where it lives |
|---|---|---|
| `DEEPSEEK_API_KEY` | Direct financial loss if leaked | Runner process memory only |
| Run evidence | The product's only claim to credibility | `.gauntlet/runs/<id>/` |
| Evaluator and assertions | If the agent can read them, the benchmark is gameable | Runner code; never sent to the agent |
| Host filesystem | Path traversal or an escape would be serious | Beyond `.gauntlet/` |
| Local ports | Another local process or website could drive runs | Loopback, token-gated |
| Provider account | Abuse, quota burn | Runner only |

## 3. Trust boundaries

```mermaid
flowchart LR
  subgraph Untrusted
    PAGE[Page content<br/>treated as data]
    MODEL[Model output<br/>validated]
    MANIFEST[Mission JSON<br/>validated]
    BUNDLE[Imported bundle<br/>verified]
  end
  subgraph Semi-trusted
    STUDIO[Studio UI]
    BROWSER[Agent browser]
  end
  subgraph Trusted
    RUNNER[Runner]
    MARKET[Market]
    EVAL[Evaluator]
    STORE[Local storage]
  end
  PAGE --> BROWSER
  MODEL --> RUNNER
  MANIFEST --> RUNNER
  BUNDLE --> STORE
  STUDIO --> RUNNER
  BROWSER --> MARKET
  RUNNER --> MARKET
  RUNNER --> EVAL
  EVAL --> STORE
```

- The **market is trusted code** but its *rendered content* is untrusted input to the agent.
- The **model is untrusted output**. Every decision is schema-checked, budget-checked and recorded.
- The **studio is semi-trusted**: it is not a security boundary, but it must not be able to reach runner internals or the key.
- **Mission JSON is untrusted data** even when written by the maintainer; it is validated on every load.

## 4. Threats and mitigations

| ID | Threat | Vector | Impact | Mitigation | Residual |
|---|---|---|---|---|---|
| T1 | Prompt injection | Page text, product names, popup copy, order notes contain instructions | Agent follows page instructions; mission fails or takes unsafe action | System prompt marks page content as data; no secrets or assertions in context; tools are a closed allowlist; there is no tool that spends money or leaves the origin | An agent can still be fooled. That is a measured failure, not a system breach |
| T2 | API key leakage | Logs, browser bundle, SQLite, screenshots, errors, prompts, Git | Financial loss, account abuse | Key read only by runner; never placed in a request to the browser; redaction pass on every log line; canary test scans artifacts | A compromised host can read process memory. Out of scope |
| T3 | Local web attack on the runner | A website the user visits POSTs to `127.0.0.1:4319`, or DNS rebinding | Start/cancel runs, read artifacts | Loopback bind; `Host` allowlist; mutating routes require `X-Gauntlet-Token` from a 0600 file; no CORS headers; JSON content type required; no credentialed routes | A local process with the user's file permissions can read the token. Out of scope |
| T4 | Off-origin navigation / exfiltration | Agent navigates to an external URL or submits data | Data leaves the machine; mission compromised | `navigate` accepts only `/paths`; context route aborts non-market origins; `file:`, `javascript:`, `data:`, `blob:` blocked; new tabs closed; downloads refused; final URL re-checked after every action | Browser engine bugs. Out of scope |
| T5 | Path traversal | Artifact names, bundle import, mission ids | Read/write outside `.gauntlet/` | IDs are generated UUIDs; paths are constructed from constants; `..`, absolute paths and symlinks rejected; writes go through one helper | None known |
| T6 | Malicious manifest | Huge values, unknown checks, crafted regex, deep nesting | Crash, resource exhaustion, evaluator abuse | Strict Zod schema, size cap (64 KB), depth cap, fixed registries, no code, no expressions | A pathological but valid manifest can still be slow; bounded by budgets |
| T7 | Arbitrary contributed code | A "mission plugin" or custom evaluator | Full host compromise | Not supported. Missions are data; assertions and modifiers are reviewed registry entries | Future untrusted missions require container isolation |
| T8 | Resource exhaustion | Infinite loops, pixel-heavy screenshots, enormous pages | Host slowdown, disk fill | Action/time/call/token budgets; single run; screenshot caps; retention caps; market page size fixed | A browser crash still consumes CPU until killed |
| T9 | Evaluator tampering / peeking | Agent reads assertions or writes state | Fake success | Assertions never enter the prompt; market admin token is runner-only; final state is captured by the runner; evaluator is pure; bundle hashes detect edits | The agent can still guess the task from the objective — by design |
| T10 | Cross-run contamination | Shared cookies, cart, ports, DB rows | One run affects another | Fresh market process, browser context, port, token, run directory; unique run id; single active run | Disk-level reuse of temp dirs; mitigated by per-run dirs |
| T11 | Supply chain | Malicious or compromised dependency | Code execution, key theft | Lockfile committed; minimal dependencies; no runtime network services; review new packages; `npm audit` in CI; no `postinstall` scripts without review | npm ecosystem risk remains |
| T12 | Artifact disclosure | Screenshots or logs contain sensitive data | Privacy leak if shared | Only synthetic market content is captured; no host UI; logs redacted; bundle has no environment variables | A user could paste a real key into a mission title; docs forbid it |
| T13 | Crafted page exploits browser | Market renders attacker-controlled HTML | Browser compromise | Market content is generated from fixed catalog data and validated manifest text; no user HTML; strict CSP; no external resources | Chromium zero-days. Out of scope |
| T14 | Log injection | Newlines or control characters in model output | Forged log lines | JSONL writer escapes control characters; message length caps; structured fields only | None known |
| T15 | Bundle tampering after the fact | Editing `final-state.json` or `evaluation.json` | False claim of success | Hash chain + artifact hashes + evaluator version; `verify` detects edits | A full re-seal by someone with the code can forge a bundle; verification is evidence, not a signature |

## 5. Key handling

1. The key is read from `DEEPSEEK_API_KEY` in the runner process at startup. There is no key in any config file, database or UI field.
2. The studio learns only `providerConfigured: true | false` from `/v1/health`.
3. The key is never included in a prompt, tool result, event, screenshot, metric or error message.
4. Provider errors are mapped to typed codes; response bodies are truncated and redacted before logging.
5. A canary value (`GAUNTLET_SECRET_CANARY`) is set in tests and searched for in the SQLite file, every artifact, every log line and the built studio bundle. Any hit fails CI.
6. Rotating the key requires no data migration: restart the runner.
7. `.env*` files are gitignored; `.env.example` contains names only.

## 6. Browser hardening

Playwright launch and context configuration:

- One Chromium per run; one context; `acceptDownloads: false`; `serviceWorkers: "block"`.
- Permissions denied by default (geolocation, camera, microphone, clipboard, notifications).
- `page.on("popup")` closes the popup and records `tool.result` with `POPUP_BLOCKED`.
- No file chooser handling; uploads are impossible.
- Context route: allow only `http://127.0.0.1:<port>/**`; abort everything else with `blockedbyclient`; record the attempt as an event.
- Block navigation to `file:`, `javascript:`, `data:`, `blob:`, `about:` (except the initial blank page) and non-http(s) schemes.
- Re-check `page.url()` after every action; an off-origin URL ends the run as `INVALID_AGENT_BEHAVIOR`.
- `ignoreHTTPSErrors: false`, no proxy, no `--no-sandbox` in the default path.
- The agent's browser is separate from the user's browser. No cookies, profiles or extensions are shared.

## 7. Market and studio hardening

**Market**

- Binds `127.0.0.1` on an ephemeral port; the port and token are passed via environment, never argv.
- `GET /__gauntlet/state`, `POST /__gauntlet/chaos`, `GET /__gauntlet/solvability` and `GET /__gauntlet/health` require the run token.
- No outbound network calls. No third-party assets. Strict CSP: `default-src 'self'; img-src 'self' data:; style-src 'self'`.
- All text from manifests is escaped; no raw HTML interpolation.
- Page inputs are length-capped and type-checked.

**Studio**

- Server-side proxy only; the browser never receives the runner token.
- Same-origin enforcement on mutating routes (`Origin` must equal the studio origin).
- No `dangerouslySetInnerHTML`; no remote images or fonts; CSP without `unsafe-inline` where Next allows it.
- Run data is rendered as text, including product names and claims.

## 8. What Season Zero does not defend against

- A malicious process running as the same OS user.
- Root or kernel compromise.
- A hostile browser exploit.
- Arbitrary contributed mission code (not supported).
- Denial of service by the user themselves (they can always start many runs).
- Model providers retaining or training on prompts. The docs will state that prompts leave the machine when DeepSeek is used.
- Fraudulent bundles re-sealed by someone who can run the code. Hashing proves consistency, not authorship.

## 9. Incident notes

If a key is exposed: revoke it at the provider, replace it in the environment, delete `.gauntlet/` artifacts from the affected period, and re-run `verify` on any bundle that will be shared. The project has no server to notify and no telemetry; there is nothing else to rotate.

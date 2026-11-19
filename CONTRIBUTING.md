# Contributing

Agent Gauntlet is pre-alpha and the specification is still being reviewed. Small, well-argued changes are welcome; large unsolicited features are not yet.

## Before you write code

1. Read [AGENTS.md](AGENTS.md) — its invariants apply to humans too.
2. Read [docs/SCOPE.md](docs/SCOPE.md) and the document that owns the area you want to change.
3. Open an issue describing the problem, the smallest fix, and the tests you expect to add. Do not open a pull request for a new subsystem without agreement first.
4. If your change alters an invariant, schema, score weight or budget, propose an ADR in `docs/DECISIONS.md` in the same pull request.

## What we accept

- Bug fixes with a regression test.
- Determinism fixes, evaluator correctness, security hardening.
- Documentation corrections that remove ambiguity or contradiction.
- Mission proposals that fit the manifest schema and add a genuinely distinct capability test.
- Performance work with a measurement before and after.

## What we reject

- LLM-based judging, "AI review" of results, or anything that lets an agent grade itself.
- New runtime services, paid dependencies, telemetry, auth systems or container requirements for the core path.
- Arbitrary code execution from mission files or community submissions.
- Cosmetic rewrites of working modules, dependency swaps without an ADR, or generated filler.
- Claims of benchmark superiority without a reproducible bundle.

## Missions

A mission proposal is a JSON manifest plus a reference plan, not a new application. It must:

- use only registered assertions and registered chaos modifiers;
- declare budgets, constraints, a seed and a solvability argument;
- ship a deterministic reference plan that passes in CI;
- include at least one test that fails if an assertion is removed;
- keep hidden assertions out of the agent-visible objective text.

See [docs/MISSIONS.md](docs/MISSIONS.md) for the schema and worked examples.

## Development commands (available once M1 lands)

```bash
npm install
npm run setup:browsers     # installs the Chromium build Playwright needs
npm run dev                # runner + studio
npm run typecheck
npm run lint
npm test                   # unit and integration, no API key
npm run test:e2e           # baseline agent missions, no API key
```

## Tests and secrets

- No test may require `DEEPSEEK_API_KEY`. Provider tests use fixtures.
- Never commit `.env`, `.env.local`, `.gauntlet/`, tokens, screenshots or run artifacts.
- If you find a security issue, do not open a public issue with an exploit. Contact the maintainer listed in the repository profile.

## Commits and pull requests

- Keep commits focused and messages imperative: `evaluator: reject unknown assertion ids`.
- Describe what you ran and what you did not run. An honest "not tested" is acceptable during review; a false "tested" is not.
- By contributing you agree that your contribution is licensed under the repository's MIT licence. There is no CLA.

This document describes engineering process only. It does not define project governance, voting, maintainer succession or a code of conduct beyond the repository host's policies; those are decisions for the owner.

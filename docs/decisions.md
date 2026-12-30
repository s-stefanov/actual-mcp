# Decisions

Why the Actual MCP server is the way it is, and what has been decided for work not yet built. Newest first. Each entry has a status: **in place** (built) or **planned** (decided in a spec, not built yet). Read this before reopening a choice; a recorded decision changes only with new information. How the pieces fit is in [architecture.md](architecture.md).

To add one, put a new entry at the top:

```markdown
## YYYY-MM-DD — <decision in a few words>

- **Status:** in place / planned.
- **Decision:** what was decided.
- **Why:** the reason.
- **Rejected:** the alternatives and why not.
- **Spec:** link to the design spec, if there is one.
```

## 2026-12-30 — Month-based reports accept at most 600 months

- **Status:** in place.
- **Decision:** `net-worth`, `budget-vs-actual`, `category-trends`, `balance-history` and `monthly-summary` refuse a `months` value above `MAX_REPORT_MONTHS` (600, 50 years) with a validation error. The limit is part of their input schemas, so clients see it as `maximum`.
- **Why:** each of these tools builds one entry per requested month. `net-worth`, `budget-vs-actual` and `category-trends` do it before reading any data, so a huge value blocked the server's only thread and then ran it out of memory (#307). `balance-history` and `monthly-summary` build the list after fetching, and are capped for the same reason. 50 years covers any real budget history.
- **Rejected:** no limit, which keeps the crash; clamping large values silently, which hides a wrong request; capping `cash-flow`, which buckets transactions instead of listing every requested month.

## 2026-12-28 — HTTP mode without a token is for this machine only

- **Status:** in place.
- **Decision:** without `--enable-bearer`, HTTP mode listens on `127.0.0.1` and refuses requests with a non-local Host or Origin header, or cross-site browser requests without an Origin. Documented URLs use `127.0.0.1`, because `localhost` can resolve to `::1` first. Docker with a published port, other machines, and tunnels or proxies need `--enable-bearer`.
- **Why:** without a token nothing identifies the caller, so other machines and web pages (through DNS rebinding) could read or change the budget. Local setups without a token, such as Codex and the MCP Registry entry, keep working.
- **Rejected:** refusing to start without a token, which breaks safe local setups; a flag or `--host` option that opens the server without a token, because another machine can fake the Host header.

## 2026-12-25 — One local check command, a 500-line ratchet and a PR template

- **Status:** in place.
- **Decision:** the repo has one local check command (`npm run check`), a 500-line ratchet (ESLint `max-lines` plus `eslint-suppressions.json` for the existing violation), and a PR template.
- **Why:** agents and contributors need a local command that matches CI; the 500-line rule was written down but not enforced.
- **Rejected:** a custom line-count script; ESLint has the rule and the suppression list built in.

## 2026-09-05 — One ActualConnection owner behind the actual-api.ts facade

- **Status:** in place.
- **Decision:** an `ActualConnection` class owns the connection lifecycle (lazy init, a queue for every operation, TTL sync, drain on close), and `src/actual-api.ts` stays the facade tools call. Designed for concurrent long-lived HTTP; stdio uses the same path.
- **Why:** tool calls shut the global Actual API down after every call, so overlapping calls closed each other's connection and sequential calls re-downloaded the budget, defeating the sync TTL. Both stdio and long-lived HTTP deployments matter.
- **Rejected:** a minimal in-place patch, and the full target architecture in one go.
- **Spec:** [Phase B](superpowers/specs/2026-09-05-phase-b-connection-and-report-correctness-design.md)

## 2026-09-05 — Report fixes land as corrected behaviour, without flags

- **Status:** in place.
- **Decision:** report correctness fixes change behaviour directly, with no opt-in flags or parameters. They are documented in README and CHANGELOG and released with a version bump.
- **Why:** not recorded in the spec beyond the decision itself.
- **Rejected:** opt-in parameters for the corrected behaviour.
- **Spec:** [Phase B](superpowers/specs/2026-09-05-phase-b-connection-and-report-correctness-design.md)

## 2026-09-05 — Classify income from Actual's data model only

- **Status:** in place.
- **Decision:** income is a category in an `is_income` group; the `amount > 0 ⇒ income` rule is removed, and other activity nets signed amounts into expenses. No savings or investment configuration; the name-substring savings/investment heuristics and the investments bucket are removed.
- **Why:** the old rules misclassified: a +2 000 grocery refund became income, and savings/investments were guessed from substrings in category names.
- **Rejected:** keeping the heuristic bucket or adding configuration for it.
- **Spec:** [Phase B](superpowers/specs/2026-09-05-phase-b-connection-and-report-correctness-design.md)

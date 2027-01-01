# Architecture

How the Actual MCP server fits together. Read this before changing structure or adding a cross-cutting piece; record the reasons for lasting choices in [decisions.md](decisions.md).

## Overview

```
MCP client
   │  stdio, or HTTP (Streamable HTTP on / and /mcp, legacy SSE on /sse)
   ▼
src/index.ts ── parses flags, picks the transport, handles shutdown
   │
   ▼
src/server.ts  createServer({ enableWrite })
   ├── src/resources.ts   MCP resources
   ├── src/prompts.ts     MCP prompts
   └── src/tools/index.ts tool registry (readTools / writeTools)
            │
            ▼
      src/tools/<tool>/   input parser → data fetcher → mapper → report generator
            │
            ▼
      src/core/           shared fetching, aggregation, mapping
            │
            ▼
      src/actual-api.ts   facade: every Actual call goes through it
            │
            ▼
      src/integrations/actual/connection.ts   ActualConnection (one per process)
            │
            ▼
      @actual-app/api  →  local budget copy, synced with the Actual server
```

## Entry point and transports

`src/index.ts` loads `.env`, parses the flags (`--sse`, `--enable-write`, `--enable-bearer`, `--port`, plus two self-test flags) and starts one of two modes:

- **stdio** (default): one `StdioServerTransport`, one server.
- **HTTP** (`--sse`): an Express app serving Streamable HTTP on `/` and `/mcp` and the legacy SSE transport on `/sse` + `/messages`. Each MCP session gets its own server from `createServer`. `--enable-bearer` adds bearer-token auth (`src/utils/bearer-auth.ts`). Without it, the server listens on `127.0.0.1` only and refuses non-local Host and Origin headers and cross-site browser requests without an Origin (`src/utils/local-only.ts`).

Both modes drain the Actual connection on shutdown (`drainAndClose`), with timeouts so a hung sync can't keep the process alive.

`src/server.ts` builds an MCP `Server` (`@modelcontextprotocol/sdk`) and wires resources, prompts and tools.

## Tools

`src/tools/index.ts` holds two lists, `readTools` and `writeTools`. Write tools are only listed and callable when the server runs with `--enable-write`. A call is dispatched by matching `schema.name`; an unknown name or a thrown error becomes an error response (`src/utils/response.ts`).

Each tool lives in its own folder under `src/tools/` (grouped folders such as `src/tools/payees/` hold one folder per tool). The usual files:

| File | Role |
|---|---|
| `index.ts` | `schema` (name, description, JSON schema, usually built from a zod schema with `toJSONSchema`; some tools write it by hand) and `handler` |
| `input-parser.ts` | Validates and normalizes arguments |
| `data-fetcher.ts` | Fetches data through `src/core/data/` or `src/actual-api.ts` |
| `*-mapper.ts` | Shapes rows for output |
| `report-generator.ts` | Builds the markdown response |
| `types.ts` | Tool-specific types |

Simple tools skip files they don't need. Argument schemas shared across tools are zod schemas in `src/types.ts`. Tests sit next to the source as `*.test.ts`; end-to-end tests against a real Actual server (testcontainers) live in `e2e/`.

## Shared code

- `src/core/data/`: fetch helpers (`fetch-accounts.ts`, `fetch-categories.ts`, `fetch-transactions.ts`, ...). `fetch-transactions.ts` fetches per account and enriches rows with payee and category names.
- `src/core/aggregation/`: grouping and summing (`group-by.ts`, `transaction-grouper.ts`).
- `src/core/mapping/`: category classification (`category-mapper.ts`; income = category in an `is_income` group).
- `src/core/input/`, `src/core/types/`: shared input helpers and domain types.
- `src/utils.ts`: dates and formatting. `getDateRange` defaults to the last 3 months when no dates are given; other callers (`spending-by-payee`, `src/prompts.ts`, `src/resources.ts`) rely on that.
- `src/utils/`: response helpers and bearer auth.

## The Actual connection

`@actual-app/api` keeps global state, so the process has exactly one `ActualConnection` (`src/integrations/actual/connection.ts`, reached through `getActualConnection()`). It:

- initializes lazily and shares one in-flight init between concurrent callers;
- runs every operation through a queue (`run(operation)`), so concurrent HTTP sessions never interleave Actual calls;
- re-syncs with the server when the last sync is older than `ACTUAL_SYNC_TTL_MS` (default 60 s);
- drains queued work before closing.

`src/actual-api.ts` is the facade tools use. Its functions run Actual calls inside `getActualConnection().run(...)`, directly or through the private `send()` / `query()` helpers; `initActualApi` and `shutdownActualApi` call `ensureReady()` / `drainAndClose()` instead. Code inside `run` must call raw `api.*` functions, never another facade function, or it waits on its own queue entry.

## Where docs live

- [decisions.md](decisions.md): why things are the way they are.
- `docs/superpowers/specs/`: design specs, one per piece of work.
- `docs/superpowers/plans/`: implementation plans for those specs.
- `README.md`: setup and the user-facing tool list.

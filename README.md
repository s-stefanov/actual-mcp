# Actual Budget MCP Server

MCP server for integrating Actual Budget with Claude and other LLM assistants.

## Overview

The Actual Budget MCP Server allows you to interact with your personal financial data from [Actual Budget](https://actualbudget.com/) using natural language through LLMs. It exposes your accounts, transactions, and financial metrics through the Model Context Protocol (MCP).

## Features

### Resources

- **Account Listings** - Browse all your accounts with their balances
- **Account Details** - View detailed information about specific accounts
- **Transaction History** - Access transaction data with complete details

### Tools

#### Transaction & Account Management

- **`get-transactions`** - List transactions newest first, a page at a time, filtered by account, date, amount, category, payee, or uncategorized. See [Filtering and paging transactions](#filtering-and-paging-transactions)
- **`create-transaction`** - Create a new transaction in an account with optional category, payee, and notes
- **`update-transaction`** - Update an existing transaction with new category, payee, notes, or amount
- **`get-accounts`** - Retrieve a list of all accounts with their current balance and ID
- **`query`** - Run a read-only ActualQL query for anything the other tools don't cover (totals, counts, grouping). See [The `query` tool](#the-query-tool)
- **`balance-history`** - View account balance changes over time

#### Reporting & Analytics

- **`spending-by-category`** - Generate spending breakdowns categorized by type
- **`monthly-summary`** - Get monthly income, expenses, and savings metrics
- **`budget-vs-actual`** - Compare budgeted amounts against actual spending per category
- **`net-worth`** - Track assets, liabilities, and net worth across all accounts over time
- **`category-trends`** - See how spending in each category moves month over month, with trend direction
- **`spending-by-payee`** - Rank payees by how much was spent with (or received from) each one
- **`cash-flow`** - Report income, expenses, and net cash flow per month or week

> The five tools above return JSON rather than markdown, so amounts stay machine-readable. Every amount is an integer number of cents, and each response carries an `amountsIn` field describing the sign conventions it uses.

#### Custom Reports & Dashboards

- **`get-custom-reports`** - Retrieve every saved custom report from the Reports section
- **`create-custom-report`** - Create a saved custom report
- **`update-custom-report`** - Update fields on a saved custom report, leaving the rest unchanged
- **`delete-custom-report`** - Delete a saved custom report
- **`get-dashboards`** - Retrieve every dashboard page and the widgets laid out on it
- **`add-dashboard-widget`** - Add a widget to a dashboard page
- **`update-dashboard-widget`** - Update a widget's configuration, position, or size
- **`remove-dashboard-widget`** - Remove a widget from its page
- **`organize-dashboard`** - Reposition and resize several widgets at once
- **`create-dashboard-page`** / **`rename-dashboard-page`** / **`delete-dashboard-page`** - Manage dashboard pages

#### Categories

- **`get-grouped-categories`** - Retrieve a list of all category groups with their categories
- **`create-category`** - Create a new category within a category group
- **`update-category`** - Update an existing category's name or group
- **`delete-category`** - Delete a category
- **`create-category-group`** - Create a new category group
- **`update-category-group`** - Update a category group's name
- **`delete-category-group`** - Delete a category group

#### Payees

- **`get-payees`** - Retrieve a list of all payees with their details
- **`create-payee`** - Create a new payee
- **`update-payee`** - Update an existing payee's details
- **`delete-payee`** - Delete a payee
- **`merge-payees`** - Merge duplicate payees into a single target payee

#### Rules

- **`get-rules`** - Retrieve a list of all transaction rules
- **`create-rule`** - Create a new transaction rule with conditions and actions
- **`update-rule`** - Update an existing transaction rule
- **`delete-rule`** - Delete a transaction rule

#### Schedules

- **`get-schedules`** - List schedules (recurring and one-off bills and income) with account, payee, category, amount, recurrence and next date; optionally the next N dates of each
- **`create-schedule`** - Create a schedule: account, payee and category by ID or name, amount in integer cents (exact, approximate or a range), monthly/weekly/yearly recurrence (every N periods, month days including the last day, end date or occurrence count, weekend handling), auto-posting, and links to existing transactions
- **`update-schedule`** - Change only the given fields of a schedule, including its category (`null` removes it) and transaction links
- **`delete-schedule`** - Delete a schedule by ID. Only schedules created in the same MCP session can be deleted unless `allowPreexisting: true` is passed

> `create-schedule`, `update-schedule` and `delete-schedule` are write tools (`--enable-write`) and take `dryRun: true` to return what would change without saving.

### Prompts

- **`financial-insights`** - Generate insights and recommendations based on your financial data
- **`budget-review`** - Analyze your budget compliance and suggest adjustments

## Installation

### Prerequisites

- [Node.js](https://nodejs.org/) (v16 or higher)
- [Actual Budget](https://actualbudget.com/) installed and configured
- [Claude Desktop](https://claude.ai/download) or another MCP-compatible client
- [Docker Desktop](https://www.docker.com/products/docker-desktop) (optional)

### Remote access

Pull the latest docker image:

```
docker pull sstefanov/actual-mcp:latest
```

### Local setup

1. Clone the repository:

```bash
git clone https://github.com/s-stefanov/actual-mcp.git
cd actual-mcp
```

2. Install dependencies:

```bash
npm install
```

3. Build the server:

```bash
npm run build
```

4. Build the local docker image (optional):

```bash
docker build -t <local-image-name> .
```

5. Configure environment variables (optional):

```bash
# Path to your Actual Budget data directory (default: ~/.actual)
export ACTUAL_DATA_DIR="/path/to/your/actual/data"

# If using a remote Actual server
export ACTUAL_SERVER_URL="https://your-actual-server.com"
export ACTUAL_PASSWORD="your-password"

# Specific budget to use (optional)
export ACTUAL_BUDGET_SYNC_ID="your-budget-id"

# How long downloaded data stays fresh before the server re-syncs, in ms
# (default: 60000). Use 0 to sync before every call, or -1 to never sync.
export ACTUAL_SYNC_TTL_MS="60000"
```

Amounts are formatted with the budget's own currency and number format (in Actual: Settings → Formatting and Currency). A budget with no currency set gets plain numbers, since Actual itself is currency agnostic.

Optional: separate encryption budget password

If your Actual setup requires a different password to unlock the local/encrypted budget data than the server authentication password, you can set `ACTUAL_BUDGET_ENCRYPTION_PASSWORD` in addition to `ACTUAL_PASSWORD`.

```bash
# If server auth and encryption/unlock use different passwords
export ACTUAL_BUDGET_ENCRYPTION_PASSWORD="your-encryption-password"
```

Optional: OpenID servers (session token auth)

If your Actual server uses OpenID login (for example Google) with `ACTUAL_OPENID_ENFORCE=true`, password login is disabled, so `ACTUAL_PASSWORD` can't be used. Instead, sign in to Actual in a browser and pass the resulting session token. It takes precedence over `ACTUAL_PASSWORD`.

```bash
export ACTUAL_SERVER_URL="https://your-actual-server.com"
export ACTUAL_SESSION_TOKEN="your-session-token"
```

To find the token, sign in to Actual in your browser, open DevTools, and go to **Application → IndexedDB → actual → asyncStorage**. The value of the `user-token` key is your session token. It's a UUID (e.g. `3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c`), not a long JWT-style bearer token. You can check it with `curl -H "X-ACTUAL-TOKEN: <token>" https://your-actual-server.com/account/validate`, which should return `"validated": true`. Treat it like a password: it grants full access to your budgets. How long it stays valid depends on the server's `ACTUAL_TOKEN_EXPIRATION` setting. If it is invalid or expired, the MCP server still starts, but tool calls fail with `Authentication failed: invalid or expired session token`, because the server connects to Actual on the first request (`--test-resources` reports the error immediately). Sign in again, replace the token, and restart the MCP server.

### Connection lifecycle

The server keeps one shared Actual connection for its entire lifetime and serializes budget operations through it. Downloaded data is re-synced when it exceeds the `ACTUAL_SYNC_TTL_MS` freshness window. In both stdio and HTTP modes, SIGINT and SIGTERM drain in-flight work before the server shuts down. Actual is no longer initialized and shut down for each tool call.

### Report semantics

- Balances and balance histories are capped as of today; future-dated transactions are excluded, and the current-month balance-history row is partial.
- Closed on-budget accounts remain included in historical reports; closed off-budget accounts stay excluded by default.
- Monthly income follows Actual's income-group metadata. Refunds net against expenses, zero-activity months count in averages, and uncategorized transfer pairs are skipped.
- The former Investments bucket is removed from monthly summaries.

### Filtering and paging transactions

`get-transactions` filters, sorts and pages in Actual's database, so a small page from a large budget comes back quickly.

- **Inputs:** `accountId`, `startDate`, `endDate`, `minAmount`, `maxAmount` (currency units), `categoryId` or `categoryName`, `payeeName`, `uncategorized`, `limit`, `offset`.
- **Paging:** `limit` defaults to 100. The report says where the page sits and which `offset` to use next, e.g. `Showing 51–100 of 340 matching transactions. Next page: offset 100.`
- **`uncategorized: true`** matches Actual's Uncategorized view: on-budget accounts, no category, not a split parent, and not a transfer between two on-budget accounts. Results shift as you categorise, so after working through a page, call again from `offset: 0`.
- **Splits** come back whole (parent plus every line) when any line matches; lines that don't match show `(outside filter)` after their category. Combined filters apply to each row separately: a split matches when one row, the parent or a single line, meets all the filters. For example, `minAmount` can match the split's total on the parent, and `categoryName` together with `payeeName` needs one line with both.

Changes from earlier versions:

| Change | Before | After |
| --- | --- | --- |
| `categoryName` | Substring: "food" matched Fast Food and Pet Food | Exact, case-insensitive; an unknown name or a name used in two groups returns an error saying what to use |
| No dates | Last 3 months, silently | All history |
| Splits | Split lines were never searched | A split comes back when one of its lines matches |
| No `limit` | Every match | First 100, with the total and the next offset |
| Summary line | `Matching Transactions: x/y` | `Showing 1–100 of 340 matching transactions` |

### The `query` tool

`query` runs a read-only [ActualQL](https://actualbudget.org/docs/api/actual-ql/) query and returns JSON (`{ rows, rowCount, limit, offset }`, or `{ count }` with `count: true`). It takes the same JSON keys as `actual query run` in `@actual-app/cli`: `table`, `select`, `filter`, `orderBy`, `groupBy`, `limit`, `offset`, plus `count` and `splits`. Tables are limited to `transactions`, `accounts`, `categories`, `payees`, `rules` and `schedules`. It is available without `--enable-write`. Only a fixed subset of ActualQL is accepted, because Actual's compiler writes some input into SQL unescaped and silently misreads other input. Filter operators: `$eq`, `$ne`, `$lt`, `$lte`, `$gt`, `$gte`, `$oneof`, `$like`, `$notlike`, `$and`, `$or`. Functions: `$sum`, `$count`, `$lower`, `$nocase`, `$substr`, `$neg`, `$abs`, `$idiv`, `$day`, `$month`, `$year`, with fields written as `"$amount"`; in a filter, apply them with `$transform`. Select names must be unique plain identifiers other than `id`, and single quotes in values are rejected; match a quote with `$like` and `?`, its one-character wildcard (`"%Joe?s%"`). A string value starting with `$` is read as a field reference (`"$amount"`); write `\$` (`"\\$"` in JSON) for a literal `$`. Values starting with `:` are rejected, since ActualQL treats them as named parameters. Each filter operator object takes one operator, so write a range as `{ "date": [{ "$gte": "2026-01-01" }, { "$lte": "2026-01-31" }] }`; each select object takes one key, and select names cannot be SQL reserved words such as `select` or `from`.

Each object in an `$or` list takes one key; to AND fields inside a branch, write `{ "$or": [{ "$and": [{ "a": 1 }, { "b": 2 }] }, { "c": 3 }] }`. `$oneof` is for ids and text only and takes its values literally (no `\$` escape); for amounts, dates, booleans or `null`, use `$or`. Boolean fields cannot be compared with `null`: a joined one such as `category.is_income` shows `false` when there is no category, but a filter on `false` skips those rows, so find them with `{ "category": null }`. `$like` ignores case and matches anywhere in the text (`rent` also finds `current`); `%` and `?` do not cross line breaks. It takes at most two `%` wildcards, and `$regexp` is not supported, because a slow pattern would block the server. When a query uses `$sum`, `$count` or `groupBy`, every other field in `select` or `orderBy` must be in `groupBy`.

Joins can also read `category_groups` (via `category.group.*`) and `account_groups` (via `account.account_group_id.*`, or `account_group_id` on `accounts`), which hold names, sort order and a deleted flag (`tombstone`); category groups also have `is_income` and `hidden`.

Amounts are integer cents. `limit` defaults to 100. For transactions, `splits` defaults to `inline` (split lines, no parents); use `grouped` to get whole splits. To list transactions or find uncategorized ones, `get-transactions` is usually the better fit.

Net spending by category group (refunds included):

```json
{
  "table": "transactions",
  "filter": { "is_parent": false, "category.is_income": false, "date": { "$gte": "2026-01-01" } },
  "groupBy": ["category.group.name"],
  "select": ["category.group.name", { "total": { "$sum": "$amount" } }]
}
```

Count of uncategorized transactions, using Actual's own Uncategorized rules:

```json
{
  "table": "transactions",
  "count": true,
  "filter": {
    "account.offbudget": false,
    "category": null,
    "is_parent": false,
    "$or": [{ "payee.transfer_acct.offbudget": true }, { "payee.transfer_acct": null }]
  }
}
```

Net total per month, highest first (`orderBy` does not know select names, so repeat the aggregate):

```json
{
  "table": "transactions",
  "filter": { "is_parent": false },
  "select": [{ "month": { "$month": "$date" } }, { "total": { "$sum": "$amount" } }],
  "groupBy": [{ "$month": "$date" }],
  "orderBy": [{ "$sum": "$amount", "$dir": "desc" }]
}
```

Largest purchases:

```json
{
  "table": "transactions",
  "filter": { "is_parent": false, "amount": { "$lt": 0 }, "payee.transfer_acct": null },
  "select": ["date", "payee.name", "amount"],
  "orderBy": ["amount"],
  "limit": 10
}
```

## Usage with Claude Desktop

To use this server with Claude Desktop, add it to your Claude configuration:

On MacOS:

```bash
code ~/Library/Application\ Support/Claude/claude_desktop_config.json
```

On Windows:

```bash
code %APPDATA%\Claude\claude_desktop_config.json
```

Add the following to your configuration...

### a. Using Node.js (npx version):

```json
{
  "mcpServers": {
    "actualBudget": {
      "command": "npx",
      "args": ["-y", "actual-mcp", "--enable-write"],
      "env": {
        "ACTUAL_DATA_DIR": "path/to/your/data",
        "ACTUAL_PASSWORD": "your-password",
        "ACTUAL_SERVER_URL": "http://your-actual-server.com",
        "ACTUAL_BUDGET_SYNC_ID": "your-budget-id"
      }
    }
  }
}

### a. Using Node.js (local only):

```json
{
  "mcpServers": {
    "actualBudget": {
      "command": "node",
      "args": ["/path/to/your/clone/build/index.js", "--enable-write"],
      "env": {
        "ACTUAL_DATA_DIR": "path/to/your/data",
        "ACTUAL_PASSWORD": "your-password",
        "ACTUAL_SERVER_URL": "http://your-actual-server.com",
        "ACTUAL_BUDGET_SYNC_ID": "your-budget-id"
      }
    }
  }
}
```

### b. Using Docker (local or remote images):

```json
{
  "mcpServers": {
    "actualBudget": {
      "command": "docker",
      "args": [
        "run",
        "-i",
        "--rm",
        "-v",
        "/path/to/your/data:/data",
        "-e",
        "ACTUAL_PASSWORD=your-password",
        "-e",
        "ACTUAL_SERVER_URL=https://your-actual-server.com",
        "-e",
        "ACTUAL_BUDGET_SYNC_ID=your-budget-id",
        "sstefanov/actual-mcp:latest",
        "--enable-write"
      ]
    }
  }
}
```

After saving the configuration, restart Claude Desktop.

> 💡 `ACTUAL_DATA_DIR` is optional if you're using `ACTUAL_SERVER_URL`.
>
> Without `ACTUAL_SERVER_URL`, the budget is opened from `ACTUAL_DATA_DIR` and never synced. Edits made this way to a copy of a synced budget stay local and are not sent to the server later.

> 💡 Use `--enable-write` to enable write-access tools.

## Running an SSE Server

To expose the server over a port using Docker:

```bash
docker run -i --rm \
  -p 3000:3000 \
  -v "/path/to/your/data:/data" \
  -e ACTUAL_PASSWORD="your-password" \
  -e ACTUAL_SERVER_URL="http://your-actual-server.com" \
  -e ACTUAL_BUDGET_SYNC_ID="your-budget-id" \
  -e BEARER_TOKEN="your-bearer-token" \
  sstefanov/actual-mcp:latest \
  --sse --enable-write --enable-bearer
```

> ⚠️ Important: When using --enable-bearer, the BEARER_TOKEN environment variable must be set.  
> 🔒 Without `--enable-bearer`, only the machine running the server can connect: it listens on `127.0.0.1` and refuses requests with a non-local `Host` or `Origin` header, or that a browser marks as cross-site. Use `--enable-bearer` for Docker with a published port, for access from other machines, and always behind a tunnel or reverse proxy.

### Health check

The HTTP server exposes a liveness endpoint at `GET /health` that returns `200` with
`{"status":"ok"}` whenever the process is up. It is intentionally **not** protected by
the bearer token.

The Docker image is based on Alpine, which ships `wget` (but not `curl`). Add a healthcheck
block to your container like this:

**docker-compose.yml**

```yaml
services:
  actual-mcp:
    # ... elided ...
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://127.0.0.1:3000/health"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 10s
```

## Example Queries

Once connected, you can ask Claude questions like:

- "What's my current account balance?"
- "Show me my spending by category last month"
- "How much did I spend on groceries in January?"
- "What's my savings rate over the past 3 months?"
- "Which categories am I overspending on this month?"
- "How has my net worth changed over the past year?"
- "Which payees do I spend the most with?"
- "Is my grocery spending trending up or down?"
- "Analyze my budget and suggest areas to improve"
- "What custom reports do I have?"
- "Add a net worth widget to my Spending Plan dashboard"
- "Rearrange my dashboard so the cash flow card is full width at the top"

## Usage with Codex CLI

Example Codex configuration:

In `~/.codex/config.toml`:
```toml
[mcp_servers.actual-budget]
url = "http://127.0.0.1:3000"
```

Use `127.0.0.1` rather than `localhost`: without `--enable-bearer` the server listens on IPv4 only, and `localhost` can resolve to the IPv6 address `::1` first.

Point Codex at the same port you pass to `npm start -- --sse --port <PORT>`.

## Development

For development with auto-rebuild:

```bash
npm run watch
```

### Testing the connection to Actual

To verify the server can connect to your Actual Budget data:

```bash
node build/index.js --test-resources
```

### Debugging

Since MCP servers communicate over stdio, debugging can be challenging. You can use the [MCP Inspector](https://github.com/modelcontextprotocol/inspector):

```bash
npx @modelcontextprotocol/inspector node build/index.js
```

### E2E validation gate

The end-to-end test suite (`vitest.e2e.config.ts`) spins up a real Actual Budget server in a Docker container (via Testcontainers), seeds a budget, and drives it through a real MCP client over stdio to verify accounts, transactions, categories, payees, rules, schedules, and imports actually persist. It requires Docker to be running locally.

In CI, the `e2e-test` job in `.github/workflows/pr-validation.yml` only runs on release-please PRs (branch prefix `release-please--`) or when a PR is given the `run-e2e` label — it does not run on every PR by default, since it needs Docker and takes longer than the standard checks.

To run it locally:

```bash
npm run build && npm run test:e2e
```

Docker must be installed and running; the test suite pulls and starts the Actual server image automatically.

## Project Structure

- `index.ts` - Main server implementation
- `types.ts` - Type definitions for API responses and parameters
- `prompts.ts` - Prompt templates for LLM interactions
- `utils.ts` - Helper functions for date formatting and more

## Registry & Discovery

`actual-mcp` is published to the [official MCP Registry](https://registry.modelcontextprotocol.io)
as `io.github.s-stefanov/actual-mcp`. Registry metadata lives in
[`server.json`](./server.json) and is published automatically on each release
(see `.github/workflows/release-please.yml`).

It advertises two transports on the npm package — `stdio` (default) and
`streamable-http` (via the `--sse` flag). (A Docker image is also published,
but is not yet listed as a registry package.)

Post-release directory listings are tracked in
[`docs/mcp-registry-checklist.md`](./docs/mcp-registry-checklist.md).

## License

MIT

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

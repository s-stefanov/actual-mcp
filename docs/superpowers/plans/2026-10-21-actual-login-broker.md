# Actual login broker: implementation plan

Spec: `docs/superpowers/specs/2026-10-21-actual-login-broker-auth-design.md`. Research:
`docs/superpowers/research/2026-10-21-actual-auth-upstream.md`, `.../2026-10-21-mcp-client-oauth-support.md`.

Three slices. Each slice ships on its own and leaves existing env/bearer setups unchanged.

## Slice 1: broker + stdio login (spec items 3, 4)

Fastest win: no more DevTools for OIDC users on stdio.

1. **`src/integrations/actual/session-store.ts`**: read/write `{serverURL, token, userId}` to
   `<ACTUAL_DATA_DIR>/mcp-session.json`, mode `0600`; `clear()`. Tests: round-trip, missing file, permissions.
2. **`src/integrations/actual/login-broker.ts`**: thin `fetch` wrappers over Actual:
   - `getLoginMethods(serverURL)` → `GET /account/login-methods`
   - `startOpenIdLogin(serverURL, returnUrl)` → `POST /account/login {loginMethod:'openid', returnUrl}` → IdP URL.
     Reject `returnUrl` that is not `https:` (except `http://localhost`), has a query/fragment, or a trailing slash.
   - `passwordLogin(serverURL, password)` → token. No automatic retry (Actual locks an IP after 5 failures / 15 min).
   - `validate(serverURL, token)` → `{userId, userName, permission}` via `GET /account/validate` + `X-ACTUAL-TOKEN`;
     distinguishes `token-expired` / `token-not-found` from network errors.
   - `logout(serverURL, token)` → `POST /account/logout`.
   - Tests: `vi.stubGlobal('fetch')` happy path, invalid returnUrl, 401 expired, network failure.
3. **`buildInitConfig`** (`connection.ts:20`): precedence env `ACTUAL_SESSION_TOKEN` > env `ACTUAL_PASSWORD` > stored
   session. Because `doInit` already calls `buildInitConfig` per attempt, a failed init followed by a new stored
   session reconnects with no state-machine change. Update `connection.test.ts`.
4. **CLI `login` / `logout` subcommands** (new `src/cli/login.ts`; `index.ts` dispatches on the first positional
   before starting the server):
   - `login`: read `ACTUAL_SERVER_URL`; if OpenID enabled → one-shot listener on `http://localhost:<random port>`,
     `returnUrl = http://localhost:<port>/<nonce>`, open the browser (print the URL as well), accept only
     `/<nonce>/openid-cb?token=`, validate, save, exit. Timeout 5 min (Actual's pending-request lifetime).
     Password-only → prompt for password on the TTY. `--token <t>` → validate + save.
   - `logout`: Actual `logout` + `clear()`.
   - Tests: nonce mismatch rejected, timeout, `--token` path.
5. **Expired session on stdio**: when Actual reports an expired/unknown token, tool errors say
   `Actual session expired — run "npx actual-mcp login"`.
6. **e2e**: password `login` + a tool call against the existing testcontainers sync-server. OIDC stays mocked.
7. README: stdio onboarding with `login`.

## Slice 2: remote OAuth, DCR only (spec items 5, 7, 8)

New `src/auth/` module (keeps `index.ts`, already 447 lines, under 500).

1. **Enable**: `--oauth` flag + `MCP_PUBLIC_URL` (bare origin, used as issuer). `app.set('trust proxy', …)` from
   `TRUST_PROXY` so the SDK rate limiter sees real client IPs.
2. **Token store** (`src/auth/store.ts`): JSON file in data dir, `0600`. Clients (DCR), auth codes (single use, 60 s,
   bound to `client_id`, `redirect_uri`, PKCE challenge, `resource`), access tokens (~1 h) and rotating refresh
   tokens, stored as SHA-256 hashes. Reused refresh token → `invalid_grant` + revoke the family.
3. **`OAuthServerProvider`** (`src/auth/provider.ts`) mounted via SDK 1.30 `mcpAuthRouter` (`/authorize`, `/token`,
   `/register`, `/revoke`, metadata). `verifyAccessToken` checks the store, `resource` audience and sets `expiresAt`;
   falls back to constant-time compare with `BEARER_TOKEN` when set, so bearer-only clients keep working on `/mcp`.
   The existing 404 discovery stub (`index.ts:241`) stays only when OAuth is off.
4. **Consent + Actual login** (`src/auth/authorize.ts`):
   - `/authorize` → page showing client name + redirect hostname (localhost-only warning) → owner clicks Continue.
   - Set nonce cookie (`HttpOnly; Secure; SameSite=Lax`, unique name), start Actual OIDC with
     `returnUrl = ACTUAL_CALLBACK_BASE/<nonce>` (`ACTUAL_CALLBACK_BASE` defaults to `MCP_PUBLIC_URL/mcp-cb`; set it to
     `https://budget.example.com/mcp-cb` for the subdomain topology).
   - `/mcp-cb/:nonce/openid-cb?token=` → validate token; keep it server-side keyed by nonce; redirect to
     `MCP_PUBLIC_URL/continue?nonce=…`; `/continue` checks cookie == nonce (single use), pins/asserts owner
     `userId`, saves session, issues auth code to the client's redirect URI. `Referrer-Policy: no-referrer` on all.
   - Password-only servers: password form on the consent page.
5. **Expiry chain**: on Actual `token-expired` during a tool call → revoke all MCP tokens, respond 401 with
   `WWW-Authenticate`. `/token` refresh checks the stored Actual session first; dead → `invalid_grant`. This forces
   the client back through `/authorize`.
6. **Revoke**: `npx actual-mcp logout --remote` (same `logout` command, also wipes the token store).
7. Tests per module (provider, store, authorize flow with mocked broker), plus one Express-level test of the full
   DCR → authorize → token → `/mcp` round trip with mocked Actual.
8. README: both topologies, reverse-proxy rule for `/mcp-cb/*` with access logging off, security trade-offs.

`ponytail:` SDK v2 moves `mcpAuthRouter` to `@modelcontextprotocol/server-legacy`; the Renovate v2 bump must switch
imports or replace the router.

## Slice 3: wider client coverage (spec items 6, 9)

1. CIMD: own `/.well-known/oauth-authorization-server` (adds `client_id_metadata_document_supported`), fetch in
   `clientsStore.getClient()` for HTTPS client IDs with SSRF guards and cache.
2. RFC 9207 `iss` on success **and** error redirects (replace SDK error redirect), then advertise it.
3. Token-paste fallback on the consent page for topologies where Actual's hostname check cannot pass.
4. Draft upstream proposal: exact-match allowed return URLs; align with open PR actualbudget/actual#8013 (per-file
   API tokens).

## Open questions

- Does `get-budgets`-style tooling expose other files' names to an ADMIN token? Budget switching is env-pinned
  (`connection.ts:198`), so access is limited to one file, but listing may leak names.

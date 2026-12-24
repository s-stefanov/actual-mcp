# Actual login broker: one-step authenticated setup

Status: framing approved 2026-10-21. Not yet planned or implemented.

## Problem

Getting an authenticated Actual MCP running takes manual work. OIDC (Google) users must copy a session token out of
browser DevTools into `ACTUAL_SESSION_TOKEN`. On the client side, the only protection for the HTTP endpoints is one
static shared `BEARER_TOKEN`, and OAuth discovery is not configured.

Goal: deploy the connector (or install it locally), add it to **any** MCP client, sign in through Actual's normal login
(Google or password), and be done.

## Scope

In scope:

- **Remote HTTPS** connector acting as the MCP OAuth authorization server, following the MCP authorization spec and
  independent of the client. Claude, ChatGPT, VS Code, Cursor, CLIs etc. should all work if they implement the spec.
- **Local stdio**: a `login` command that obtains the Actual credential through the same broker over loopback.
- Getting the Actual credential through Actual's own login (approach A), with a password/paste fallback (approach C).
- One owner and one budget per installation.
- Static `BEARER_TOKEN` kept as a fallback for clients without OAuth support.
- Existing env auth (`ACTUAL_SESSION_TOKEN` / `ACTUAL_PASSWORD`) keeps working and takes precedence.

Non-goals (for now):

- Multi-tenant hosting.
- Upstream Actual code changes (approach B is written up as a proposal, not built).
- A separate identity service or per-user Google Cloud OAuth app.
- Server-enforced read-only or per-budget restrictions. Actual's session tokens are unscoped, so any such limit would
  be connector policy only.

## Key evidence (Actual upstream `0c571bc`, `packages/sync-server/src`)

- `POST /account/login` with `loginMethod: 'openid'` and a `returnUrl` runs the OIDC login. After success, Actual
  redirects to `${returnUrl}/openid-cb?token=<session token>` (`accounts/openid.ts:345`).
- `isValidRedirectUrl` (`accounts/openid.ts:370`) accepts `returnUrl` only if its **hostname** equals the configured
  OpenID `server_hostname`, or is `localhost`. Port and path are not compared. `127.0.0.1` is rejected.
- Session expiry comes from `token_expiration` / `ACTUAL_TOKEN_EXPIRATION`, default `never` (`load-config.js:282`).
- The issued token is an ordinary full-power session, equivalent to the browser's.

This is a spot check. Work item 1 re-confirms it in full.

## Approaches considered

- **A. Same-host login broker (chosen).** The connector starts Actual's own login and receives its own session at a
  callback on the same hostname. No Actual changes needed. Costs: the token is unscoped, it arrives in a URL query
  string, and the connector must share Actual's hostname.
- **B. Upstream "connected apps" in Actual.** Consent screen plus scoped, revocable connector tokens. This gives the
  real security boundary, but it needs maintainer buy-in and a long timeline. Deferred to a written proposal.
- **C. Setup wizard with password form or token paste.** Works with any topology, but OIDC users still go through
  DevTools. Kept as the fallback when hostnames differ.

## Design

### Actual login broker (shared)

- OIDC: `POST /account/login {loginMethod:'openid', returnUrl}` → user signs in → `/openid-cb?token=` → validate the
  token against Actual.
- Password-only servers: `POST /account/login {loginMethod:'password', password}`.
- Store the session in the data dir, file mode `0600`. Re-login when the session stops validating.
- Env credentials override the stored session.

### Remote HTTPS mode

- Serve protected-resource metadata (RFC 9728) and authorization-server metadata (RFC 8414), client registration
  (DCR and/or client ID metadata documents, per research), and `/authorize` + `/token` with PKCE.
- First `/authorize`: user signs in through Actual, the broker stores the session, and the Actual user is pinned as
  the owner.
- Each later `/authorize` requires the owner to log in to Actual again; a cookie alone is never trusted. Then the
  connector issues short-lived MCP access tokens plus refresh tokens.
- The Actual callback is bound to the pending `/authorize` request by a nonce cookie, to prevent token injection or
  login CSRF.
- Deployment: the connector needs its **own origin**. The MCP SDK's OAuth endpoints live at the origin root, and the
  issuer must be a bare origin, so a path prefix on Actual's host (`budget.example.com/mcp`) does not work. Two
  supported topologies:
  - **Own port on Actual's hostname** (`budget.example.com:8443`): passes Actual's hostname-only check directly, no
    proxy rule needed. Cookies are not port-isolated, so the nonce cookie must be `HttpOnly; Secure` with a unique
    name.
  - **Subdomain** (below).
- The nonce cookie is `SameSite=Lax`, not Strict: the callback arrives through a cross-site redirect chain
  (IdP → Actual → connector).
- Subdomain deployment (`mcp.example.com`) via a callback proxy, with no Actual change:
  - One reverse-proxy rule on Actual's host forwards `budget.example.com/mcp-cb/*` to the connector.
  - The connector passes `returnUrl = https://budget.example.com/mcp-cb/<nonce>`. Actual appends `/openid-cb?token=`
    and only checks the hostname, so the nonce in the path comes back and ties the callback to its pending
    `/authorize` request.
  - The connector keeps the token on the server and redirects the browser to `mcp.example.com/continue?nonce=…`, where
    the nonce must match the cookie set when `/authorize` began. The token is never put in a second URL.
  - Long-term fix: an exact-match allowed-return-URL setting in Actual, folded into the upstream proposal (item 9).
    Not "any subdomain", because of subdomain-takeover risk.
- `BEARER_TOKEN` mode stays available for clients without OAuth support.

### Stdio mode

- `npx actual-mcp login`: one-shot loopback listener on `http://localhost:<port>`, opens the browser, saves the token.
- The server reads the stored token. If it is missing or expired, the server returns an error telling the user to
  run `login`.
- `login --token <t>` as the fallback.

### Revocation and reconnect

- `logout` (stdio) / admin revoke (remote) deletes the stored Actual session and all MCP tokens.
- Deleting the session in Actual also cuts access.
- Reconnect runs the same flow again.

## Work items

1. Research: re-confirm Actual OIDC and password login, token validation, session revocation and `returnUrl` rules at
   current upstream.
2. Research: MCP client support matrix for registration methods (DCR vs client ID metadata documents) against the
   2026-07-28 spec.
3. Actual login broker module (OIDC + password, validation, stored session, re-login).
4. Stdio `login` / `logout` CLI (loopback callback, `--token` fallback).
5. Remote MCP OAuth authorization server (metadata, registration, authorize/token with PKCE, owner pinning, callback
   binding).
6. Remote fallback setup page (password form / token paste).
7. Revoke and reconnect for remote installs.
8. README: same-hostname deployment, onboarding steps for each mode, security trade-offs.
9. Draft the upstream "connected apps" proposal (writing only, nothing filed).

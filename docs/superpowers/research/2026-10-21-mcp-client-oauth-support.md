# MCP client OAuth support: research for the Actual login broker

Date: 2026-10-21. All sources were fetched on this date. Covers work item 2 of
`docs/superpowers/specs/2026-10-21-actual-login-broker-auth-design.md`.

## 1. Spec 2026-07-28: what our server must implement as RS + AS

Sources: [authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/index),
[discovery](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/authorization-server-discovery),
[registration](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration),
[security](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations).

**MUST**
- OAuth 2.1 for public and confidential clients, every AS endpoint on HTTPS.
- PRM (RFC 9728) with `authorization_servers`, found via a `401` with `WWW-Authenticate: Bearer resource_metadata="…"` or via `/.well-known/oauth-protected-resource/<mcp-path>`, then the root form.
- RFC 8414 AS metadata or OIDC discovery. `issuer` must equal the URL the well-known path is built from. An issuer with a path is probed at `/.well-known/oauth-authorization-server/<path>`.
- PKCE: `code_challenge_methods_supported` includes `S256`. Without it, clients refuse.
- Exact redirect URI matching. Loopback URIs match on any port (RFC 8252 §7.3).
- Accept only tokens whose audience is this server's RFC 8707 `resource` (clients always send it). Invalid or expired tokens get `401`.
- Rotate refresh tokens for public clients.
- CIMD: fetched `client_id` equals the URL, JSON and `redirect_uris` validated, redirect hostname shown on consent.
- Emitting `iss` requires advertising `authorization_response_iss_parameter_supported: true`.

**SHOULD**
- CIMD (new in 2025-11-25, now preferred): cache documents, guard against SSRF, warn on localhost-only clients.
- `scope` in `WWW-Authenticate`; `403 insufficient_scope` for step-up.
- `iss` (RFC 9207) on success and error redirects. Expected to become a MUST.
- Short-lived access tokens. No `offline_access` in PRM or the challenge.

**MAY**
- Support DCR (RFC 7591). It is **deprecated** in 2026-07-28; it was MAY in 2025-11-25 and SHOULD in 2025-06-18.

Client registration priority: pre-registered, then CIMD (only if `client_id_metadata_document_supported`), then DCR (only if `registration_endpoint` is present), then manual entry.

## 2. Client matrix

| Client | OAuth | CIMD | DCR | Static header | Redirect URIs / quirks |
|---|---|---|---|---|---|
| Claude web/Desktop/mobile ([1](https://claude.com/docs/connectors/building/authentication), [2](https://claude.com/docs/connectors/custom/add-unlisted)) | Yes | Yes, only if metadata has `client_id_metadata_document_supported: true` **and** `none` in `token_endpoint_auth_methods_supported` | Yes, new client per connection | Request headers (beta) | `https://claude.ai/api/mcp/auth_callback`. PRM `resource` = URL as entered; first AS only. Refreshes on `401` / 5 min early; wants `invalid_grant`, form-urlencoded `/token`, under 10 s |
| Claude Code (same) | Yes | Yes ([doc](https://claude.ai/oauth/claude-code-client-metadata)) | Yes | unverified | `http://localhost/callback` and `http://127.0.0.1/callback`, any port |
| ChatGPT ([src](https://developers.openai.com/apps-sdk/build/auth)) | Yes | Yes, preferred (`none` or `private_key_jwt`) | Yes, reused per connection | unverified | `https://chatgpt.com/connector_platform_oauth_redirect` with `iss` support, otherwise `…/connector/oauth/{callback_id}`. Requests advertised OIDC scopes |
| Codex CLI ([src](https://developers.openai.com/codex/mcp)) | Yes | Yes | Yes | `bearer_token_env_var`, `http_headers` | Pre-registered: `http://127.0.0.1/callback`, plus a suffix without `iss` support. Validates `iss` |
| VS Code ([1](https://code.visualstudio.com/api/extension-guides/ai/mcp), [2](https://code.visualstudio.com/docs/copilot/reference/mcp-configuration)) | Yes | In `main` source; Stable unverified | Yes | `headers` | `http://127.0.0.1:33418`, `https://vscode.dev/redirect`; prompts for a client ID as fallback |
| Cursor ([src](https://cursor.com/docs/context/mcp)) | Yes | unverified | Yes | `headers` | `https://www.cursor.com/agents/mcp/oauth/callback`, `http://localhost:8787/callback` |
| Gemini CLI ([src](https://geminicli.com/docs/tools/mcp-server/)) | Yes | No evidence in code search | Yes | `headers` | `http://localhost:<random>/oauth/callback`; strict `iss` |
| Windsurf / Devin Desktop ([src](https://docs.windsurf.com/windsurf/cascade/mcp)) | Yes | unverified | unverified | `headers` | unverified |
| MCP Inspector ([src](https://github.com/modelcontextprotocol/inspector)) | Yes | Yes (`--client-metadata-url`) | unverified | Yes | `http://localhost:6274/oauth/callback` (web), `http://127.0.0.1:6276/oauth/callback` (TUI) |

## 3. `@modelcontextprotocol/sdk` 1.30.0 (pinned; latest v1 is 1.32.1)

**Reusable pieces**
- `mcpAuthRouter`: `/authorize`, `/token` (local PKCE S256 check), `/register` (when `clientsStore.registerClient` exists), `/revoke`, PRM at `/.well-known/oauth-protected-resource<rs-path>`, AS metadata. Rate-limited, so set `trust proxy` behind a proxy.
- `requireBearerAuth` sends the `401`/`403` with `WWW-Authenticate`.
- `redirectUriMatches` already does the any-port loopback match.
- We write one `OAuthServerProvider`. `ProxyOAuthServerProvider` doesn't fit, because Actual is not an OAuth AS.

**Gaps we fill**
- **No CIMD.** Metadata is built internally, so serve our own `/.well-known/oauth-authorization-server` *before* the router, adding `client_id_metadata_document_supported` and the `iss` flag. Fetch CIMD documents in `clientsStore.getClient()` for HTTPS client IDs: SSRF guard (https, no private IPs, size/time caps), `client_id` equals the URL, `redirect_uris` required, cached.
- **Path prefixes break.** `new URL('/authorize', 'https://budget.example.com/mcp/')` gives `https://budget.example.com/authorize` (checked in node). AS metadata exists only at the root well-known path. The issuer must be a bare origin.
- **Error redirects lack `iss`.** `createErrorRedirect` never adds it. Success redirects come from our `authorize()`.
- **No audience check** (no `expectedResource` in 1.30.0). `verifyAccessToken` compares `resource` itself and must set `expiresAt`, or every request gets a `401`.
- **No storage.** We persist clients, codes and tokens. `exchangeAuthorizationCode` checks `redirect_uri` and `resource`, and we rotate refresh tokens.
- **Frozen in v2.** v2 moves the AS helpers to the deprecated `@modelcontextprotocol/server-legacy` ([docs](https://ts.sdk.modelcontextprotocol.io/v2/serving/authorization.html)). `@modelcontextprotocol/express` keeps only `requireBearerAuth` and `mcpAuthMetadataRouter`.

## 4. Recommendation

- **Registration: CIMD and DCR.** CIMD covers Claude, Claude Code, ChatGPT, Codex, VS Code and Inspector. DCR is still needed for Gemini, Cursor, Windsurf and older builds. Advertise `client_id_metadata_document_supported: true` and `none` in `token_endpoint_auth_methods_supported`. Pre-registration is just a stored client.
- **Consent screen is the security boundary.** With open DCR anyone can register a redirect URI. Show the client name and redirect hostname before the Actual login, and warn on localhost-only clients.
- **Topology.** Issuer = connector origin with no path (own subdomain or port). For the same-host path topology, proxy `/.well-known/oauth-*`, `/authorize`, `/token`, `/register` and `/revoke` to the connector, after checking they don't collide with Actual's routes.
- **Endpoints**
  - PRM at `/.well-known/oauth-protected-resource` and at `/.well-known/oauth-protected-resource/mcp`, each with `resource` equal to its exact URL.
  - AS metadata at `/.well-known/oauth-authorization-server`, replacing the 404 stub.
  - `/authorize`, `/token`, `/register`, `/revoke`.
  - OAuth on `/mcp` and `/`. Legacy `/sse` stays on `BEARER_TOKEN`.
- **Scope.** One scope (e.g. `actual`) in both the challenge and `scopes_supported`. No OIDC scopes (ChatGPT requests them) and no `offline_access`. Issue refresh tokens anyway.
- **RFC 9207.** Emit `iss` on success *and* error redirects and advertise it, or do neither. Going halfway makes ChatGPT, Codex and Gemini reject error responses. Going fully gives stable ChatGPT/Codex callbacks.
- **Tokens: opaque, stored hashed** (`0600`, data dir). Access tokens about 1 h. Refresh tokens rotate, with `invalid_grant` on reuse. Both are bound to `resource` and `client_id`. With one owner and the server as its own RS, JWTs only add key management, and opaque tokens make admin revoke a row delete.

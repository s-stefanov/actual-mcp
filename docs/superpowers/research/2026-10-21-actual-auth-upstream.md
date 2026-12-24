# Actual auth: upstream findings for the login broker

Reviewed upstream `actualbudget/actual` at `0c571bc4766c43c982ff107db4c6d5a2b1816ebf` (latest master on 2026-10-21). `S` = `packages/sync-server/src`, `L` = `packages/loot-core/src/server`. Links: `https://github.com/actualbudget/actual/blob/0c571bc/packages/<path>#L<n>`.

## 1. `POST /account/login`

- JSON body. No headers needed except for `header` auth (`x-actual-password` from a trusted proxy). Rate limit: 5 **failed** attempts per 15 min per IP ([S/app-account.js#L31](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/app-account.js#L31)).
- **password**: `{loginMethod:'password', password}` returns `{status:'ok', data:{token}}`. A wrong password returns 400 `{status:'error', reason:'invalid-password'}` ([#L122-133](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/app-account.js#L122)).
- **openid**: `{loginMethod:'openid', returnUrl, password?}` returns `{status:'ok', data:{returnUrl:<IdP authorization URL>}}`. Despite the name, `data.returnUrl` is where you send the browser. A bad URL returns 400 `'Invalid redirect URL'` ([#L102-119](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/app-account.js#L102)).
- `firstTimeLoginPassword` (the body's `password`) is checked only when no named user exists yet and a password method row exists. It covers the first OIDC owner claiming the server ([S/accounts/openid.ts#L119-132](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/accounts/openid.ts#L119)).
- The requested method is used only if it is in `allowedLoginMethods` and has an `auth` row. Otherwise the server falls back to the active method ([S/account-db.js#L61-84](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/account-db.js#L61)).
- Discovery: `GET /account/login-methods` returns `{methods:[{method,active,displayName}]}` ([#L74](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/app-account.js#L74)). `GET /account/needs-bootstrap` adds `loginMethod` and `multiuser` ([#L48](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/app-account.js#L48)).
- `enforceOpenId` only hides `password` from that list ([account-db.js#L37](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/account-db.js#L37)). `/login` does not check it. That is the only place it is used.

## 2. OIDC flow

1. `isValidRedirectUrl` accepts the URL if its hostname equals `server_hostname`'s hostname, or is `localhost`. **Scheme, port and path are not compared** ([openid.ts#L370-392](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/accounts/openid.ts#L370)). The check runs at login (twice) and again on the final URL in the callback.
2. The raw `returnUrl` string goes into `pending_openid_requests` with PKCE, a 300 s expiry, and a purge of expired rows ([#L158-172](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/accounts/openid.ts#L158)). The row is **not deleted after use**. State is not tied to any browser cookie.
3. The IdP redirect URI is fixed at `new URL('/openid/callback', server_hostname)` ([#L96](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/accounts/openid.ts#L96)).
4. `GET /openid/callback` finalizes the login and sends `res.redirect(url)` (302) ([S/app-openid.ts#L99-113](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/app-openid.ts#L99)).
5. The final URL is built by plain concatenation, `` `${return_url}/openid-cb?token=${token}` `` ([#L345](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/accounts/openid.ts#L345)).
   - The path is preserved verbatim: `https://host/mcp-cb/<nonce>` becomes `https://host/mcp-cb/<nonce>/openid-cb?token=…` ✔.
   - A trailing slash gives `//openid-cb`. A query or fragment in `returnUrl` breaks the result, so put the nonce in the path only.
   - The token is a UUIDv4. It is not encoded, and does not need to be.

## 3. Token validation

`GET /account/validate` with header `X-ACTUAL-TOKEN` (a `token` in the body takes precedence) ([S/util/validate-user.ts#L10-42](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/util/validate-user.ts#L10)).

- Success returns `data:{validated, userName, permission ('ADMIN'|'BASIC'), userId, displayName, loginMethod, prefs}` ([app-account.js#L213-234](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/app-account.js#L213)).
- Failure returns 401 with `reason:'unauthorized', details:'token-not-found'`, or with `reason:'token-expired'`.
- A session only validates if its user is `enabled=1` ([account-db.js#L221](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/account-db.js#L221)).
- In password mode the single user has `user_name ''`. Pin the owner by `userId`, not by `userName`.

## 4. Lifetime and revocation

- `expires_at` is in unix seconds, with `-1` meaning never.
- `token_expiration` can be `never` (the default), `openid-provider` (uses the IdP token's `expires_at`, often about 1 h), or a number ([S/load-config.js#L282](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/load-config.js#L282)).
- **The units differ by login method.** Password logins treat the number as minutes (`*60`, [password.js#L144](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/accounts/password.js#L144)). OIDC logins treat it as seconds ([openid.ts#L333](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/accounts/openid.ts#L333)). Sessions are never refreshed.
- `POST /account/logout {token}` deletes exactly that session. It needs no other authentication ([app-account.js#L136](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/app-account.js#L136)).
- **A new login only inserts a row.** The connector's session and the user's browser session do not kill each other. Browser sign-out revokes only the browser's own token ([L/auth/app.ts#L292](https://github.com/actualbudget/actual/blob/0c571bc/packages/loot-core/src/server/auth/app.ts#L292)).
- What does invalidate sessions:
  - A password change deletes **password-method** sessions only ([password.js#L191](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/accounts/password.js#L191)).
  - Disabling or deleting a user deletes that user's sessions ([user-service.ts#L82,L94](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/services/user-service.ts#L82)).
  - Enabling or disabling OpenID deletes **all** sessions ([account-db.js#L167,L202](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/account-db.js#L167)).

## 5. Multi-user

- The `users` table holds `role` (ADMIN/BASIC), `owner` and `enabled`.
- The first OIDC user becomes owner and ADMIN, and inherits the files of the password user ([openid.ts#L270-291](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/accounts/openid.ts#L270)).
- With `userCreationMode:'manual'` (the default), an unknown identity fails with `openid-grant-failed`.
- File access is granted to the file owner, **any ADMIN**, or a user with a `user_access` row ([S/app-sync.ts#L120-137](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/app-sync.ts#L120)). `list-user-files` is filtered per user ([#L483](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/app-sync.ts#L483)).
- The server owner is available from `getOwnerId` ([user-service.ts#L46](https://github.com/actualbudget/actual/blob/0c571bc/packages/sync-server/src/services/user-service.ts#L46)). Per file, `owner` appears in `list-user-files`.

## 6. `@actual-app/api`

- `init({serverURL, sessionToken})` runs `subscribe-set-token` and then `subscribe-get-user`, which calls `/validate` with `X-ACTUAL-TOKEN`. It throws `token-expired` or `network-failure` ([L/main.ts#L319-340](https://github.com/actualbudget/actual/blob/0c571bc/packages/loot-core/src/server/main.ts#L319), [auth/app.ts#L162](https://github.com/actualbudget/actual/blob/0c571bc/packages/loot-core/src/server/auth/app.ts#L162)).
- This matches what the browser does after `/openid-cb` ([desktop-client/…/OpenIdCallback.ts#L18-22](https://github.com/actualbudget/actual/blob/0c571bc/packages/desktop-client/src/components/manager/subscribe/OpenIdCallback.ts#L18)).
- `shutdown()` revokes only sessions that the API created from a `password`. A caller-supplied token is left alone ([api/index.ts#L18,L34](https://github.com/actualbudget/actual/blob/0c571bc/packages/api/index.ts#L18), [api/session.test.ts](https://github.com/actualbudget/actual/blob/0c571bc/packages/api/session.test.ts)).
- **E2E encryption is separate from login.** An encrypted file needs `downloadBudget(syncId, {password})` with the encryption password, otherwise it fails with `missing-key` ([L/api.ts#L248-266](https://github.com/actualbudget/actual/blob/0c571bc/packages/loot-core/src/server/api.ts#L248)). The login gives you nothing toward this key.

## 7. Upstream discussion

- [#8013](https://github.com/actualbudget/actual/pull/8013) (open). Revived per-file, revocable, expiring API tokens. Under review by MatissJanis, last active Sep 2026. It is the closest thing to "connected apps".
- [#8010](https://github.com/actualbudget/actual/issues/8010) and [#6350](https://github.com/actualbudget/actual/pull/6350). The tracking issue (auto-closed as a feature request) and the original stale PR.
- [#8721](https://github.com/actualbudget/actual/issues/8721). "OIDC blocks password auth" for MCP. Resolved by passing a session token (`ACTUAL_SESSION_TOKEN`).
- [#4961](https://github.com/actualbudget/actual/issues/4961). Request for OIDC/header auth in the API client. Closed; the workaround is to allow both login methods.
- [#9223](https://github.com/actualbudget/actual/pull/9223) (WIP). Read-only AppPort bridge that runs the API with the caller's session token.
- [#9152](https://github.com/actualbudget/actual/issues/9152) and [#5009](https://github.com/actualbudget/actual/issues/5009). MCP feature requests, closed with "use community servers". [#9171](https://github.com/actualbudget/actual/pull/9171) and [#8836](https://github.com/actualbudget/actual/pull/8836) list them in the docs.
- [#8648](https://github.com/actualbudget/actual/pull/8648). The client treats 401 `token-not-found` as expired.
- [#4836](https://github.com/actualbudget/actual/pull/4836). The `returnUrl` rename fix. [#5836](https://github.com/actualbudget/actual/issues/5836) (open): there is no UI to set `server_hostname`.
- Nothing found on allowed or exact return URLs, subdomain OIDC, or OAuth-provider or "connected apps" features.

## Risks / surprises for the broker design

1. **Hostname-only check.** `http://budget.example.com/...` passes too, and so does any path on that host. Always build `https` URLs yourself, and make sure nothing else on that hostname can receive `/…/openid-cb`.
2. **No state-to-browser binding upstream, and the state is reusable for 5 min.** The broker's single-use nonce cookie is mandatory, not optional.
3. **The token lands in the Actual host's reverse-proxy access logs** (`/mcp-cb/<nonce>/openid-cb?token=`). Disable logging for that path. Respond with a 303 and `Referrer-Policy: no-referrer`.
4. **`returnUrl` must have no trailing slash, query or fragment.**
5. **`openid-provider` expiry means sessions of about 1 h with no refresh.** MCP refresh tokens will outlive the Actual session, so detect `token-expired` and force an interactive re-auth. Numeric expiry uses minutes for password logins and seconds for OIDC logins.
6. **The rate limiter counts failures per IP.** Server-to-server calls from the connector share one IP, so failures can lock out the connector for 15 min.
7. **An ADMIN token reaches admin endpoints and every file.** Never proxy arbitrary Actual calls, and pin the owner by `userId`.
8. **Sessions are cut by events outside the connector:** a password change (password sessions only), toggling OpenID (all sessions), or disabling the user.
9. **`enforceOpenId` is cosmetic on `/login` today.** Do not build the password fallback on that gap; it may be closed.
10. **The E2E encryption password must be collected separately** for encrypted budgets.
11. **Pass the broker's session as `sessionToken`, not `password`.** With `password`, `api.init` creates and later revokes its own extra session.
12. **For stdio loopback, `localhost` is accepted from any requester and `127.0.0.1` is not.** Use `http://localhost:<random port>`.
13. **Watch [#8013](https://github.com/actualbudget/actual/pull/8013).** If it merges, scoped per-file tokens could replace approach A for API access.

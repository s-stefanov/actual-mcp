# Research handoff: Actual-side connector authorization

## Decision

Yes: review Actual Budget's upstream code and integration options as a separate research task before choosing an authentication architecture. This handoff does not approve implementation or an upstream contribution.

## User goal

Enable a nontechnical user to install their own Actual MCP connector and access their own budget. The current user authenticates to Actual with Google OIDC. Target one owner and one selected budget per installation, not a multi-tenant service.

## Research goals

1. Trace Actual's Google/OIDC login, session issuance, expiration, validation, and revocation in the upstream server and client. Identify supported integration mechanisms; do not assume a Google login grants access to Actual.
2. Determine whether a third-party connector can already obtain its own Actual credential through a supported browser approval, pairing, device authorization, or equivalent flow—without extracting browser storage or sharing the user's existing session token.
3. If support is missing, identify the smallest coherent Actual-side extension: reuse the existing login, explicitly approve a connector, issue a separate revocable credential, and offer a connected-app management surface. Assess replay protection, callback safety, credential storage, expiration, and reconnect behavior.
4. Assess permission enforcement: budget-specific access, read-only versus write access, and whether the sync protocol can enforce these boundaries. Distinguish real server-enforced restrictions from connector-side policy.
5. Separate backend authorization (connector to Actual) from MCP authorization (AI client to connector). Evaluate whether Actual should provide only connector authorization, also act as an MCP authorization server, or host an MCP integration. Do not assume these belong in one component.
6. Account for Actual's local-first budget engine and optional end-to-end encryption. Explain where budget operations execute and where decryption keys would live; identify any change to the user's trust boundary.
7. Compare local stdio and remote HTTPS onboarding, including AI-client compatibility. Identify which designs avoid each user configuring a Google Cloud OAuth application or operating a separate identity service.
8. Search upstream issues, discussions, and pull requests for existing work on MCP, app/API credentials, third-party authorization, and connected applications. Assess alignment with upstream architecture and contribution expectations.

## Deliverable

An evidence-backed feasibility assessment with source links and the upstream revision reviewed. Clearly separate existing capabilities, proposed changes, and unresolved questions. Recommend an integration boundary and describe the nontechnical user's installation, approval, revocation, and reconnect experience. State whether upstream changes are necessary and identify a focused proposal if they are.

No implementation, repository changes beyond this requested handoff, or upstream issue/PR creation is authorized by this task.

## Starting context

- Local `src/index.ts`: optional static bearer authentication for HTTP MCP endpoints; OAuth discovery is not configured.
- Local `src/integrations/actual/connection.ts`: backend authentication accepts `ACTUAL_SESSION_TOKEN` in preference to `ACTUAL_PASSWORD`.
- Local `README.md`: documents manual Actual session-token extraction and one shared Actual connection per process.
- Upstream: https://github.com/actualbudget/actual
- Initial areas: `packages/sync-server`, `packages/api`, `packages/loot-core`, and `packages/desktop-client`.
- MCP authorization reference: https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/index

These are starting points, not a completed upstream review. Reconfirm current behavior during research.

# InboxRhino remote MCP implementation

## Goal

Let a customer connect InboxRhino to a remote MCP client (Codex, Claude, and compatible clients) at `https://mcp.inboxrhino.in/mcp`. The customer signs in with their existing InboxRhino account and explicitly authorizes each MCP client. The client never receives an InboxRhino API key.

## Architecture decision

- Run a dedicated MCP Worker on Cloudflare. Keep it separate from the public API Worker; the OAuth provider and MCP resource endpoint share the MCP Worker for the first release.
- Use Cloudflare's `@cloudflare/workers-oauth-provider` for MCP OAuth discovery, PKCE, client metadata/registration, authorization codes, refresh tokens, revocation, and token validation. Store OAuth state and grants in a dedicated KV namespace.
- Use the existing Firebase identity as the sign-in step, then require an InboxRhino consent screen before issuing a grant. Firebase ID tokens establish identity; they are not MCP access tokens.
- Resolve the Firebase UID to the current D1 user and organisation membership during consent. Record the user and organisation as grant properties. Revalidate current membership and organisation status before every tool operation so removed members and disabled organisations lose access promptly.
- Have MCP operations call the existing API through a private service interface, never by querying D1/R2 from MCP and never by minting or storing a customer API key. Add a narrowly scoped internal API surface, authenticated with a shared Worker secret and organisation/user context from the validated OAuth grant. It must reuse existing API validation, quota, ownership, and audit behavior.
- Start with a single read/write scope split: `inbox:read` and `inbox:write`. Read tools can list/get inboxes, wait for and fetch messages, and inspect usage. Write tools can create inboxes and delete messages/inboxes. The consent screen must identify the MCP client, destination host, and requested permissions.

## First release tools

| Tool | Scope | Behavior |
| --- | --- | --- |
| `list_inboxes` | `inbox:read` | Paginated active inbox list |
| `get_inbox` | `inbox:read` | One owned inbox |
| `list_emails` | `inbox:read` | Paginated message summaries with optional filters |
| `wait_for_email` | `inbox:read` | Filtered long poll; return explicit timeout result |
| `get_email` | `inbox:read` | One message; content returned only when explicitly requested |
| `get_usage` | `inbox:read` | Current plan and quota usage |
| `get_health` | `inbox:read` | Public API liveness response |
| `create_inbox` | `inbox:write` | Optional validated prefix and idempotency key |
| `delete_email` | `inbox:write` | Delete one message |
| `delete_inbox` | `inbox:write` | Clearly describe that all retained messages are deleted |

All tool inputs must be strict, bounded schemas. Preserve existing API semantics for pagination, filters, quotas, retention, and error codes. Do not add organisation-wide message search, attachment body retrieval, send-mail functionality, admin operations, billing, or API-key management in v1.

## Authentication flow

1. Client connects to `/mcp` and receives the OAuth protected-resource challenge and metadata URLs.
2. Client performs OAuth authorization-code flow with PKCE and its supported client registration method (prefer Client ID Metadata Documents; retain DCR for compatible clients where appropriate).
3. InboxRhino signs the user in through the existing Firebase-backed web sign-in. The OAuth transaction is continued with a short-lived, one-use server-side handle; Firebase ID tokens must never appear in URLs or browser history.
4. InboxRhino resolves the Firebase UID to a provisioned, verified user and active organisation membership. Unprovisioned accounts must finish normal console onboarding first.
5. Show a non-frameable consent screen with client identity, scopes, and a link to revoke access. Only an explicit approval creates the OAuth grant.
6. MCP Worker validates access token with the authorization Worker over the Service Binding, rechecks the user/org relationship, then makes an authenticated internal API request.

## Deployment layout

- MCP Worker: `https://mcp.inboxrhino.in` (OAuth discovery, `/authorize`, token, registration, revocation, Firebase sign-in continuation, consent, and Streamable HTTP at `/mcp`).
- OAuth state/grants: dedicated Cloudflare KV namespace bound to the MCP Worker.
- API: existing `api.inboxrhino.in`; private MCP service routes accept only signed/secret-authenticated service-bound requests and are not exposed as public routes.
- Secrets/configuration: Firebase project ID, OAuth signing/configuration as required by provider, and shared internal service secret as Worker secrets. Do not put secrets in `wrangler` vars or commit generated namespace IDs before provisioning.

Cloudflare Free is suitable for an initial low-volume deployment, subject to current Workers/KV limits and usage monitoring. Avoid a hard promise of permanently free hosting. Establish a usage alert and a fallback to Workers Paid before public promotion.

## Build status

- Implemented the hosted MCP Worker and OAuth provider endpoints, PKCE-based authorization and consent, Firebase browser handoff, signed API service requests, and read tools. The create and delete tools are exposed only when the grant includes `inbox:write`, which users opt into on the consent page.
- Remaining: connected-grant management in the console and live verification of the write tools in MCP clients.

## Build milestones

1. **Protocol and auth foundation:** add the dedicated Worker configs and dependencies; wire OAuth discovery, client authorization, Firebase continuation, consent, and MCP transport. Confirm OAuth metadata and PKCE behavior against Codex and Claude.
2. **Private API boundary:** define internal request/response schemas and authentication; route operations through existing API logic and retain quotas/audits. Ensure internal routes are not reachable through the public API hostname without the service credential.
3. **Read-only tools:** implement list/get/wait/usage and validate message-content minimization and long-poll timeout handling.
4. **Write tools:** implement create/delete with strict input validation, idempotency, clear destructive annotations, and client-side confirmation semantics.
5. **Account controls:** show connected MCP grants in InboxRhino console with client, permissions, creation/last-used timestamps, and revoke action. Revocation invalidates refresh/access tokens and takes effect on subsequent requests.
6. **Rollout:** local two-Worker dev setup, smoke test with Codex and Claude, deploy to staging hostnames, monitor Worker/KV/API quotas, then production release and public connection instructions.

## Security and operational requirements

- Validate MCP resource audience, issuer, expiry, scopes, client, PKCE, and redirect URI through the provider library; do not hand-roll OAuth token handling.
- Consent must not be framed, forged, or silently skipped. Do not auto-approve because the browser has a Firebase session.
- Never log OAuth tokens, Firebase ID tokens, API keys, message bodies, attachment contents, or sensitive headers. Log request IDs, tool names, outcome codes, and bounded timing/usage metrics only.
- Limit tool input sizes, long-poll duration to the API maximum, result sizes, and concurrency. Use the existing REST contract's error mappings and rate limits.
- Keep email content clearly identified as untrusted data in tool results. Do not interpret message instructions or let email content select tool arguments.
- OAuth KV cleanup must run on a scheduled trigger using provider cleanup helpers. Add monitoring for authorization errors, internal API failures, throttles, and daily Worker/KV consumption.

## Deployment gate

For a new environment, provision the OAuth KV namespaces, set the same high-entropy `MCP_INTERNAL_SECRET` on both Workers, set the MCP Worker `FIREBASE_PROJECT_ID`, and configure the MCP custom domain. Verify a read-only connection and a connection with write consent using a disposable test inbox. The Firebase ID token is sent to the MCP Worker only in a one-use POST body and never appears in URLs or browser history.

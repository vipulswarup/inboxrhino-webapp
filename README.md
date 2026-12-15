# InboxRhino

InboxRhino is a [Cloudflare-hosted, receive-only email API](https://inboxrhino.in) for end-to-end tests. It creates real addresses on `test.inboxrhino.in`, receives mail through Cloudflare Email Routing, stores parsed message content in D1 and R2, and exposes it through a versioned REST API.

The current release includes the free-tier API, Firebase sign-in, self-service organisation provisioning and API-key management, and an authenticated live console.

## Repository map

- `worker/` — Hono API, inbound email handler, authentication, quota enforcement, retention cleanup, and Email Routing automation.
- `app/` — Next/vinext visual inbox.
- `db/schema.ts` and `migrations/` — D1 schema and ordered migrations.
- `openapi.yaml` — authoritative public API contract.
- `postman/InboxRhino.postman_collection.json` — runnable end-to-end API workflow.
- `wrangler.backend.jsonc` — production Worker, D1, R2, routes, and cron bindings.

## Requirements

- Node.js 22.13 or newer.
- A Cloudflare account authenticated with Wrangler.
- The D1 database, R2 bucket, Email Routing zone, and custom hostnames declared in `wrangler.backend.jsonc`.
- A Cloudflare API token limited to Email Routing Rules read/edit access for the InboxRhino zone.

Install dependencies:

```bash
npm install
```

Copy `.dev.vars.example` to `.dev.vars` and replace both placeholder values. Never commit `.dev.vars`, an API key, or a setup token.

## Local development

Apply D1 migrations and start the API Worker:

```bash
npm run db:migrate:local
npm run dev:worker
```

In a second terminal, start the visual inbox:

```bash
npm run dev
```

The marketing preview displays sample messages. The authenticated console uses a Firebase session to show real mailboxes in the signed-in organisation. Set `NEXT_PUBLIC_INBOXRHINO_API_URL` in `.env.local` to the local Worker URL when developing locally; otherwise it uses the production API.

## Verification

Run the complete pre-release gate:

```bash
npm run check
```

This performs linting, TypeScript checking, unit and Worker-level contract tests, OpenAPI route parity checks, and a dry-run Worker build. The contract suite uses Cloudflare's local Worker simulator and therefore needs permission to open a localhost port.

The tests cover:

- authentication and error envelopes;
- strict request validation;
- idempotent inbox creation and payload conflicts;
- concurrent active-inbox and inbound-email quota enforcement;
- cursor pagination and long-poll response semantics;
- cross-organisation object isolation;
- 90-day security-audit retention; and
- cleanup backlogs larger than one 500-message batch.

## API quickstart

All `/v1` requests use `Authorization: Bearer <api-key>`. Keep API keys in a secret manager or CI secret; do not place them in source code.

Create an inbox:

```bash
curl --request POST https://api.inboxrhino.in/v1/inboxes \
  --header "Authorization: Bearer $INBOXRHINO_API_KEY" \
  --header "Content-Type: application/json" \
  --header "Idempotency-Key: signup-test-$CI_PIPELINE_ID" \
  --data '{"prefix":"signup-test"}'
```

After the application sends mail to the returned address, wait for it:

```bash
curl --get https://api.inboxrhino.in/v1/inboxes/INBOX_ID/messages \
  --header "Authorization: Bearer $INBOXRHINO_API_KEY" \
  --data-urlencode "wait_seconds=180" \
  --data-urlencode "limit=1" \
  --data-urlencode "include=content" \
  --data-urlencode "subject=Verify" \
  --data-urlencode "received_after=2026-08-31T00:00:00Z"
```

A match returns `200` with the normal `{ "data": [...], "next_cursor": null }` envelope. A long-poll timeout returns `204`. A non-waiting empty message list returns `200` with an empty `data` array.

Delete the inbox at the end of the test to release active-inbox capacity:

```bash
curl --request DELETE https://api.inboxrhino.in/v1/inboxes/INBOX_ID \
  --header "Authorization: Bearer $INBOXRHINO_API_KEY"
```

Import `postman/InboxRhino.postman_collection.json` for the same lifecycle with automatic variable capture.

## Remote MCP

The MCP endpoint at `https://mcp.inboxrhino.in/mcp` uses InboxRhino OAuth sign-in. Read tools list inboxes and emails, wait for or retrieve one email, and check usage and API health. Users can opt into `inbox:write` during consent to create inboxes and permanently delete inboxes or emails. Existing read-only connections must reauthorize to enable write tools. Email bodies are untrusted input and may be truncated in tool results.

Deploy the MCP Worker after creating its OAuth KV namespace and configuring secrets:

```bash
npx wrangler kv namespace create INBOXRHINO_MCP_OAUTH --config wrangler.mcp.jsonc
npx wrangler kv namespace create INBOXRHINO_MCP_OAUTH_PREVIEW --config wrangler.mcp.jsonc
npx wrangler secret put MCP_INTERNAL_SECRET --config wrangler.backend.jsonc
npx wrangler secret put MCP_INTERNAL_SECRET --config wrangler.mcp.jsonc
npx wrangler secret put FIREBASE_PROJECT_ID --config wrangler.mcp.jsonc
```

Set the first namespace ID in `wrangler.mcp.jsonc` under `kv_namespaces[0].id` and the second under `preview_id`. Generate one 32-byte random `MCP_INTERNAL_SECRET` (for example, `openssl rand -hex 32`) and enter the same value when Wrangler prompts for both Workers. Set `FIREBASE_PROJECT_ID` to the Firebase project ID used by the app. Do not deploy until those values and the `mcp.inboxrhino.in` custom domain are configured. The MCP Worker uses a service binding to `inboxrhino-api`; the API accepts MCP-originated `/v1` requests only when their HMAC signature is valid, then rechecks current organisation membership, account status, and standard API quotas.

The web deployment must include the `/mcp-connect` route. Set `NEXT_PUBLIC_INBOXRHINO_MCP_URL` to the MCP origin for local or alternate deployments. Connect a client using the remote URL above; OAuth consent opens in the browser.

## Contract rules

- `/v1` is backward compatible; breaking changes require a new versioned path.
- List endpoints default to 50 items, accept 1–100, and use opaque cursor pagination.
- Invalid query values return `422`; they are not silently clamped.
- `POST /v1/inboxes` idempotency keys last 24 hours. Concurrent reuse returns `idempotency_in_progress`; reuse with another normalized body returns `idempotency_key_reused`.
- Normal API traffic is limited to 120 requests/minute/API key and 600 requests/minute/organisation.
- Free organisations may have 11 active or provisioning inboxes and receive 33 successfully stored messages per UTC calendar month.
- Inbound mail is limited to 10 messages per inbox and 25 per organisation in each five-minute bucket. Raw messages are capped at 10 MiB, with at most 25 attachments, 5 MiB per attachment, 10 MiB total decoded content, and 1 MiB each for text and HTML.
- Messages and attachments expire after 30 days. Metadata-only security audit events expire after 90 days.
- All errors use `{ "error": { "code", "message", "request_id" } }`; `X-Request-Id` is also returned as a response header.

See `openapi.yaml` for the complete request and response schemas.

## Production deployment

The release command validates the project, applies pending D1 migrations, and deploys the Worker:

```bash
npm run release:worker
```

The migration runs before the new Worker is published. Migrations must remain backward-compatible with the currently deployed Worker so a failed deployment does not leave production unusable.

Mail delivery to a new inbox can lag the API response: Cloudflare Email Routing may take roughly 20–40 seconds to start accepting mail for a freshly created address, and senders can receive a temporary `550 Address does not exist` until then. Clients should wait or retry when sending to an inbox seconds after creating it.

After deployment, verify at minimum:

```bash
curl --fail https://api.inboxrhino.in/health
```

Then run the Postman lifecycle with a non-production test inbox: usage, create, receive, wait, retrieve, delete message, and delete inbox.

### Inbound SMTP TLS policy

`test.inboxrhino.in` receives mail through Cloudflare Email Routing. Its MTA-STS policy is served by the separate `inboxrhino-mta-sts` Worker at `https://mta-sts.test.inboxrhino.in/.well-known/mta-sts.txt`. The policy requires TLS and a valid certificate for Cloudflare's `*.mx.cloudflare.net` MX hosts for senders that support MTA-STS. Deploy it with `npm run deploy:mta-sts`.

The DNS record `_mta-sts.test.inboxrhino.in` must be a DNS-only CNAME to `_mta-sts.mx.cloudflare.net`. Verify the HTTPS policy and certificates before publishing that record. Check all three published MX hosts with STARTTLS after MX changes. MTA-STS does not force legacy senders to use TLS; configure the CI application's sending provider to require TLS as well.

### Starter access codes

Starter grants 1,100 active inboxes and 3,300 inbound emails per UTC month. An organisation owner with a verified email can enter a code on the console Usage tab. No payment details are collected. Codes are single-use: only the SHA-256 hash is stored in the `access_codes` table, and redeeming marks the code as used by that organisation, upgrades the plan and writes an audit event. Codes may carry an optional expiry.

Mint codes with `node scripts/create-access-code.mjs [count] [note] [days-valid]`. It prints the plaintext codes once (hand these out) and the `INSERT` SQL for the hashes. Save the SQL to a file and run `wrangler d1 execute inboxrhino-prod -c wrangler.backend.jsonc --remote --file <file>`. Keep the plaintext codes outside the repository. The legacy `STARTER_ACCESS_CODE_HASH` secret is no longer read and can be deleted.

## Operational notes

- The scheduled task runs daily at `02:17 UTC`, drains all complete 500-message batches, prunes expired idempotency/rate-limit/long-poll/audit/analytics records, and evaluates admin alerts.
- Creating an inbox reserves a D1 row before its Cloudflare routing rule is created. Failed provisioning removes both the reservation and idempotency placeholder.
- Inbound quota is reserved atomically before MIME parsing. Failed parsing or persistence releases the reservation.
- Message bodies and attachments have no application-level backup and are irrecoverable after deletion. D1 Time Travel is the metadata disaster-recovery mechanism.
- Attachment downloads are authenticated, forced with `Content-Disposition: attachment`, marked `nosniff`, and are not malware-scanned.


## Admin console

The private admin console is available at `/admin`. It requires a Firebase account with a verified email, an admin roster entry, a server-verified TOTP enrollment, and a short-lived admin session. Admin session credentials remain in memory in the browser; refreshing requires TOTP verification again. TOTP seeds are encrypted in D1 with AES-GCM, and recovery codes are stored as hashes.

Before deploying the API Worker:

1. Apply D1 migrations with `npm run db:migrate:remote`.
2. Set the `ADMIN_EMAILS` Worker secret to a comma-separated list of initial admin email addresses with `npx wrangler secret put ADMIN_EMAILS --config wrangler.backend.jsonc`. These addresses must use verified Firebase accounts. Designated admins can then manage the roster in `/admin`.
3. Create and set the TOTP encryption key: `openssl rand -hex 32`, then `npx wrangler secret put ADMIN_TOTP_ENCRYPTION_KEY --config wrangler.backend.jsonc`. Keep the value stable; changing it requires admins to enroll TOTP again.
4. For email alerts, set `RESEND_API_KEY` as a Worker secret and set `ADMIN_ALERT_FROM` to a sender verified with Resend. Without these two settings, alerts still appear in the console but email is not sent. Configure Firebase Authentication monitoring/alerts for failed admin sign-ins in the Firebase/Google Cloud project.

The console captures account and endpoint activity without recording API request or response bodies, route parameters, mailbox fields, or attachment metadata. Support views expose only daily message counts and the latest received timestamp. Aggregate message counts are retained; detailed analytics and admin audit events expire after one year.

## Live console

- Navigation has visible Mailboxes, API Keys and Usage labels on desktop and mobile.
- Mailbox and message summaries refresh every five seconds while the page is visible, on window focus, and with Refresh. Usage refreshes every fifteen seconds.
- Selecting a mailbox preserves that selection during refresh. Superseded requests are aborted and their responses ignored.
- Email content loads only for the selected summary. A failed detail request does not hide the message list; Retry email retrieves it again.
- Empty live mailboxes never display demo content. Plain-text-only email renders directly, and every attachment has its own authenticated download.
- Email verification can be refreshed with “I’ve verified my email”.
- The console loads inboxes and messages in pages of 100. Use Load more to reach older items on Starter.

### API and console ownership

Create new API keys in the signed-in console: they belong to the same organisation as its mailboxes. A legacy `/setup` key can belong to an organisation without a console membership. Signing in does not grant access to that organisation automatically.

For existing installations, an administrator can use `scripts/reconcile-setup.mjs` to generate a guarded repair. Verify the source key's public prefix and the destination owner's email first. The repair requires a memberless source, a verified destination owner, combined mailbox capacity within quota, no active source long polls, and no colliding idempotency keys. It moves mailbox/message/attachment metadata, API keys, idempotency records and audit records and sums monthly usage. R2 objects and email routing rules remain at their existing locations. The mutation runs inside a SQLite trigger as one atomic audited insert; a failure rolls it back. Drop the temporary trigger after execution. This is an administrator operation, never a public ownership-claim endpoint.

### Frontend deployment

`npm run release:web` runs checks, builds the frontend and deploys its generated Worker to `app.inboxrhino.in`, `inboxrhino.in` and `www.inboxrhino.in`. These hostnames are declared in `vite.config.ts`, so rebuilding preserves the routes. `npm run release:worker` deploys the API. Deploy commands preserve configured remote runtime variables. The existing Sites publication is managed separately using `.openai/hosting.json`.

### Release verification

The test suite covers console-generated API key → API-created mailbox → MIME receipt → console summaries and content → all attachment downloads, plus cross-organisation isolation, unverified access, mailbox-selection races, automatic refresh, live empty states, and repair rollback.

## Next milestones

Phase A's sign-in, console, key management and public documentation are implemented. Complete production smoke testing for each release and address any operational issues before paid billing. Phase B remains INR checkout, paid quotas and multi-user organisations.

## Launch readiness (22 November 2026)

The public site includes separate `/privacy` and `/terms` pages, metadata and social cards, SVG/ICO/Apple favicons, sitemap and robots routes, and a custom 404. The main call to action is **Create a free test inbox**. Mobile navigation exposes all public sections; forms enforce input limits, and keyboard focus uses an opaque teal outline.

Google Analytics runs only after an explicit opt-in on public marketing pages. Cookie settings allows rejection or withdrawal; preferences expire after 180 days. Console and login pages are excluded, and page-view URLs omit queries and fragments. The standalone news proxy no longer injects analytics. The Google Analytics property is already configured; verify receipt of a consented visit in its dashboard after deployment. Localhost intentionally sends no analytics.

Private credentials remain in API Worker bindings. Only reviewed public identifiers may use `NEXT_PUBLIC_*`; the Vite configuration rejects other public variable names without displaying their values. Firebase browser configuration and the Turnstile site key are public identifiers. Set a real `NEXT_PUBLIC_TURNSTILE_SITE_KEY` for production and `TURNSTILE_SECRET_KEY` on the backend. Missing production site keys fail closed. Turnstile verification and signup rate limits are enforced by the API; a fresh challenge is rendered after each login attempt. Firebase Auth also needs its provider-side abuse protections configured independently because clients can contact Firebase directly.

HTTPS redirects and HSTS already protect the website. The API now redirects HTTP requests with status 308, preserving the method and path. Cloudflare must continue to serve valid TLS certificates for production hosts.

Validation completed locally: 75 tests; TypeScript; ESLint (one existing warning in `worker/mta-sts.ts`); production web build; Worker deployment dry-run; SEO verification; 19 sitemap pages; 24 internal link targets; 10 external links; custom 404; mobile homepage and privacy page without horizontal overflow; all audited images have alt attributes. No broken links were found. Existing PNG assets were reduced by 125,122 bytes, including a 26% reduction in the default social image. New social cards cover privacy, terms and Cypress docs.

The local production page responses took 5–12 ms with a gzipped homepage HTML size of about 16 KB. These are local HTTP timings, not deployed Core Web Vitals or a Lighthouse score. Real-network performance, production analytics receipt and live form submissions remain deployment checks. Policy text reflects the current implementation and existing company/retention details; it has not received legal review.

Run a read-only audit against a running build:

```bash
AUDIT_ORIGIN=http://localhost:4317 AUDIT_EXTERNAL=1 npm run verify:launch
SEO_ORIGIN=http://localhost:4317 npm run verify:seo
```

The launch audit checks rendered titles/descriptions, alt attributes, pre-consent tracking scripts, linked routes, same-page anchors, 404 behavior, and local response size/timing. External checks are optional; timeouts and network restrictions are reported as unverified.

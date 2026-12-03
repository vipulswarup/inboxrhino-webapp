# InboxRhino Admin Console Requirements

**Status:** Discovery draft — user decisions captured; implementation details pending review  
**Date:** 3 December 2026  
**Purpose:** Define a private operational and product analytics console for InboxRhino administrators.

## 1. Product goal

Provide a secure admin console for understanding who uses InboxRhino, how accounts consume the service, which parts of the product they use, and for handling account support and operations. Admins must be able to do this without access to email message bodies or attachments.

The console serves two purposes equally:

- Product analytics: account growth, engagement, adoption, and usage trends.
- Operations and support: inspect account state and take controlled account actions.

## 2. Decisions captured

| Topic | Requirement |
|---|---|
| Audience | The product owner and other explicitly designated admins only. Any designated admin can manage the admin roster. |
| Admin authentication | TOTP-based MFA is required for every admin session. |
| Admin tasks | Analytics and account operations/support are equally important. |
| Account identity | Show email, display name, organisation, plan, signup country, and account timestamps. |
| Usage/activity | Per-account metrics, including API request volume and endpoint usage. |
| Account controls | Suspend/reactivate, change plan/quotas, disable accounts, and correct identity/verification fields. Permanent deletion is handled separately. |
| Mailbox boundary | Permit message counts and timestamps only. Never expose message bodies, headers, sender/recipient, subjects, or attachments. |
| Activity instrumentation | Record signed-in console page views, key product actions, and API endpoint usage. Do not include public marketing/docs page views. |
| Retention | Keep aggregate metrics indefinitely; retain event-level data for one year. |
| Reporting | Date range, filters, and CSV export; all designated admins may export. |

## 3. Existing system context

The current application already has account and organisation records, plan and signup-country fields, account creation and last-login timestamps, API key creation and last-used timestamps, monthly received-email counters, inbox counts, and expiring audit events. The signed-in customer console has a usage endpoint. The public web application has consent-managed Google Analytics page-view tracking.

There is not currently a dedicated admin analytics console, durable per-account API endpoint usage history, or a product-event history sufficient to answer all requirements. Existing customer-facing analytics and counters should not be assumed to provide the admin reporting model. Detailed message data is stored by the product; the admin interface must avoid querying or rendering message content and attachment storage.

## 4. Functional requirements

### 4.1 Admin access and roles

- The admin console must be separate from customer-facing organisation features.
- Only the owner and explicitly designated administrators may access it.
- Admin identity and role assignment must be explicit and revocable. Any designated admin may add or remove designated admins; roster changes must themselves be audited. Never allow admins to impersonate customer accounts.
- Every administrative read and mutation must be attributable to an admin identity and recorded in the audit log.
- Admin access must be checked server-side for every page data request and mutation; hiding navigation is not authorization.
- Require TOTP-based MFA for every admin session; do not permit access to admin functionality until MFA is completed. Use the authentication provider’s built-in alerts for failed admin sign-ins.
- Provide single-use recovery codes during TOTP setup. Any designated admin may reset another admin’s TOTP enrollment after identity verification; record the reset in the audit log.

### 4.2 Overview dashboard

Provide a date-range dashboard with a combined growth and usage overview. Include an alert area for security events, accounts nearing quotas (at 90% utilization), and unusual usage compared with each account’s recent baseline. Deliver informational alerts in the console and by email to every designated admin. Alerts do not require acknowledgment. Email once per issue; send another email only after the issue clears and recurs. Include:

- Total users and organisations, new signups, and active accounts.
- Usage consumed and quota utilization, including received email volume and active inbox counts.
- API request volume and endpoint usage, with trends over time.
- Page views and key product action counts, with trends over time.
- Filters and drill-down into the accounts contributing to each metric.

Define an active account as one with at least one meaningful key action or successful API request in the selected period. Passive page views do not qualify. Apply this definition consistently across summaries and exports.

### 4.3 Accounts directory and detail

- Search and filter accounts by date range, plan, signup country, and relevant account status.
- Show email, display name, organisation, plan, signup country, account creation time, last login, and last activity.
- Show usage totals and trends, quota limits/utilization, active inbox count, API request totals, endpoint breakdown, page views, and key actions.
- Show API key metadata suitable for support (name/prefix, created time, last-used time, revoked state). Never display API key secrets or hashes.
- Support metadata is limited to daily message counts and the most recent received timestamp. Do not provide any route to view sender/recipient, subject, body, headers, attachments, attachment storage keys, or rendered email HTML/text.

### 4.4 Activity and API analytics

- Record signed-in console page views only, using stable route identifiers, not arbitrary URL query strings or user-entered values. Public marketing and documentation page views are out of scope for this console.
- Record all meaningful console actions, including settings and support-related actions. Maintain an explicit event taxonomy that distinguishes passive page views, reads/views, and mutations; avoid recording user-entered values or sensitive payloads.
- Record authenticated API endpoint usage with method/route template, timestamp, account/organisation, API key identifier where applicable, response status class, and latency if available. Record failed authentication attempts separately as security signals, without associating them to a customer account unless identity was safely established.
- Do not record request/response bodies, authorization headers, API secrets, email addresses embedded in paths, query values, or message/inbox payloads.
- Aggregate endpoint metrics by route template, account, time window, and status class. Support error-rate and volume trends.
- Define bot/internal traffic treatment. Keep failed authentication attempts separate from authenticated customer usage.

### 4.5 Account controls

Authorized admins can suspend/reactivate accounts, change plans and quotas, disable accounts, and correct identity or verification fields. Quota overrides may be temporary with a chosen expiry or remain until changed. Plan changes may take effect immediately or at the next billing cycle, as selected by the admin. Account disablement must be distinct from permanent data deletion; disabled accounts retain their data until permanent deletion is handled separately from the admin console. Require explicit confirmation and a reason for high-impact actions.

- Require a deliberate confirmation for high-impact changes.
- Record actor, target account, action, before/after values, timestamp, and reason for every mutation.
- Ensure changes are reversible where the underlying product supports it.
- Do not expose mailbox content as a shortcut for support actions.

### 4.6 Filters and exports

- Default reports to the last 7 days and allow a custom date range; support filters including plan and signup country.
- Support CSV export for dashboard and account-level reports for all designated admins. Let admins choose summary totals or daily detail.
- Exports must honor the same authorization, filters, and privacy rules as the UI.
- Exclude message content, attachments, credentials, and unnecessary personal data from exports.
- Apply reasonable row limits or asynchronous export handling for large datasets; record export events in the admin audit log.

### 4.7 Retention

- Keep aggregate analytics indefinitely.
- Retain event-level analytics for one year, then delete or irreversibly aggregate them.
- Retain admin audit records for one year, separate from analytics event retention.

## 5. Privacy and security requirements

- Enforce least privilege and server-side admin authorization.
- Treat mailbox content as out of bounds: no body text, HTML, headers, attachments, attachment contents, or storage object keys in admin UI/API/export/logging.
- Message metadata is limited to daily message counts and the most recent received timestamp. Do not expose message identity or content fields.
- Collect only analytics attributes needed for the stated reports. Avoid IP addresses and user-agent fingerprints unless a concrete operational need is approved and retention is defined.
- Keep analytics identifiers pseudonymous where possible while retaining controlled account-level drill-down for admins.
- Prevent analytics instrumentation from capturing secrets or personally identifying data in routes and query strings.
- Log all admin reads and changes, including report/account-detail access, exports, roster changes, and all mutations.

## 6. Non-functional requirements

- Dashboard and account detail queries should remain usable as event volume grows; use indexed event tables and scheduled rollups rather than unbounded scans.
- Analytics collection must not materially delay or break user-facing API requests. Use bounded, asynchronous recording where appropriate, while ensuring durable counters/rollups are accurate enough for the product's operational needs.
- Store event timestamps in UTC; use Asia/Kolkata for reporting date filters and daily buckets.
- Make metric definitions and data freshness visible to admins.
- Ensure CSV output is safe against spreadsheet formula injection.

## 7. Initial delivery proposal

### Phase 1: Admin foundation and account operations

- Admin identity/allowlist and protected admin routes/API.
- Account directory and account detail using existing account, organisation, usage, inbox, and API-key metadata.
- Audited plan/quota/account actions with confirmation and reason.
- Strict mailbox-content exclusion.

### Phase 2: First-party analytics

- Durable page-view, key-action, and API endpoint event capture.
- Dashboard charts, account-level activity timelines, filters, and CSV export.
- Daily/hourly aggregate rollups and one-year event expiry.

### Phase 3: Operational refinement

- Support metadata allowlist and access audit.
- Additional error, latency, retention, and data-quality reporting.
- Admin-role management UX and account action refinements.

Phasing is a proposal to validate; the user has not yet approved a delivery sequence.

## 8. Open decisions



## 9. Acceptance criteria

- A non-admin customer cannot access admin pages or admin data APIs, even by direct request.
- An authorized admin can find an account and review its identity, plan, account timestamps, usage, API endpoint activity, page views, and key actions for a selected date range.
- Admin controls can adjust the approved account settings, require confirmation, and produce an immutable attributable audit record with before/after values and reason.
- The UI, its APIs, exports, and logs do not expose message bodies, headers, attachments, or attachment storage details.
- Analytics event capture excludes request/response bodies, secrets, and user-controlled route/query data.
- Reports can be filtered and exported to CSV within the same access and privacy constraints.
- Event-level records expire after one year while aggregate metrics remain available indefinitely.

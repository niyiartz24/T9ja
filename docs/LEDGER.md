# Ticket9ja implementation ledger
## Phase 1 - Foundation: scaffolded, NOT yet verified (run: npm run typecheck && npm test && npm run build)
Done: Next.js/TS/Tailwind/shadcn, env validation, integer money utils, security headers, Vitest, homepage shell.
Pending: Phase 2 (Prisma schema + auth). /events route does not exist yet.
External still required: Postgres URL, Resend key, payment provider credentials.

## Phase 2 - Database and auth: scaffolded, NOT yet verified
Done: full Prisma schema (users, sessions, invitations, events, ticket types with sold/reserved counters,
orders, items, tickets with unique (orderItem, sequence), payments, payment events keyed for webhook
idempotency, scans, audit log, email outbox with dedupeKey), DB-backed sessions with hashed tokens,
argon2 passwords, requireRole guards, login/logout, guarded /admin and /organizer, env-based Super Admin seed.
To verify: npx prisma migrate dev --name init && npm run db:seed && npm test && npm run typecheck
Pending: login rate limiting, password reset and email verification flows (tables exist), middleware cookie check.

## Phase 3 - Super Admin and invitations: scaffolded, NOT yet verified
Done: email provider abstraction (Resend over fetch, console fallback in dev only), hashed single-use 7-day
invitation tokens, create/resend(rotates token)/revoke, transactional atomic accept, DB partial unique index
(one pending invite per email), admin layout, /admin/invitations, /admin/organizers (suspend kills sessions),
/invite/[token] accept page, audit logging on every step.
To verify:
  npx prisma migrate dev            # applies the partial-index migration
  npm test                          # unit tests
  TEST_DATABASE_URL=<throwaway db, migrated with prisma migrate deploy> npm test   # integration tests
Pending: login/accept rate limiting, admin overview stats (Phase 10), real email delivery check with Resend key.
Note: the integration test cleanup wipes AuditLog - run it only against a throwaway database.

## Phase 4 - Organizer dashboard and events: scaffolded, NOT yet verified
Done: organizer layout + overview (real counts), event list/create/edit, draft save, publish/unpublish/cancel,
timezone-correct date handling (wall time in event tz <-> UTC), immutable slugs with collision retry,
publish readiness rules (description, venue or https link, future end, >=1 active ticket type),
published events stay complete on edit, cancel keeps all records, every service function scoped by organizerId
(foreign ids behave as "not found"), cover upload with magic-byte sniffing and 2 MB cap.
To verify: npm test; TEST_DATABASE_URL=<throwaway migrated db> npm test; npm run typecheck; manual create/publish flow.
Known limitations:
- Publishing needs a ticket type, and the ticket type UI arrives in Phase 5, so publish cannot succeed in the UI until then.
- Cover storage is a local-disk driver (dev only). Production needs an object-storage driver in src/lib/storage.ts.
- COMPLETED status is not yet assigned automatically (to be done with the scheduled job in Phase 8/10).
- Rate limiting still pending. No RHF used: forms are server-validated native forms.

## Phase 5 - Ticket types and inventory: scaffolded, NOT yet verified
Done: ticket type create/edit/activate/deactivate/delete (ownership-scoped, string-parsed prices in kobo),
sales windows (event and ticket windows both apply), per-order min/max, createReservedOrder (server-side pricing,
atomic conditional UPDATE so reserved+sold never exceeds total, all-or-nothing across lines, stable lock order),
confirmOrderSale and releaseOrder (idempotent, tx-composable), stale reservation expiry (15 min) that self-heals on
the next checkout and via /api/cron/expire-reservations (Bearer CRON_SECRET), quantity cannot drop below committed stock.
To verify: npm run typecheck; npm test; TEST_DATABASE_URL=<throwaway migrated db> npm test
(key tests: 25 concurrent buyers for 5 tickets, multi-line rollback, double confirm, expiry self-heal).
Known limitations / decisions for Phase 7:
- A payment that succeeds after its order expired needs a policy (re-reserve if stock remains, else refund). Not implemented yet.
- Free orders are created PENDING and must be finalized with confirmOrderSale by the checkout flow (Phase 6).
- Cron: Vercel Hobby only allows daily crons; use Render cron or an external pinger every ~5 min. Not required for correctness.
- Currency is NGN only for now.

## Phase 6 - Public website and checkout: scaffolded, NOT yet verified
Done: (public) layout, homepage with live upcoming events, /events discovery (search, date, price, format filters,
pagination, URL-driven, input whitelisted), event detail page (SEO metadata, cancelled/ended states, per-type
availability messages), ticket picker with name/email, server action checkout (prices and availability never taken
from the client), free checkout finalized atomically (confirm sale + issue tickets in one transaction),
paid checkout creates a PENDING reserved order, order page with masked email, order lookup (reference + email),
idempotent ticket issuance core (unique code + opaque QR token, only for PAID orders),
DB-backed rate limiting (new migration) applied to checkout, order lookup, login and invitation accept.
To verify: npx prisma migrate dev; npm run typecheck; npm test; TEST_DATABASE_URL=<throwaway migrated db> npm test.
Known limitations:
- Paid orders cannot be paid yet (Phase 7). Pending paid orders just expire after 15 minutes.
- Free tickets are issued but NOT emailed and have no QR image or ticket page yet (Phase 8).
  Phase 8 must backfill emails for any PAID order issued before email existed.
- Rate limiter keys on the first X-Forwarded-For entry; confirm your host sets it correctly. Old buckets are not yet pruned.
- A determined attacker with many IPs could still hold stock via pending paid orders for 15 minutes each; per-email caps are future work.

## Phase 7 - Payments, Super Admin dashboard, image storage, performance: written, NOT yet verified
Payments: provider interface (initialize, verify, validateWebhook, parseWebhook, refund), mock gateway (dev only, refused in
production), Payment attempts, authenticated idempotent webhooks (/api/webhooks/payments/[provider]), authoritative finalizePayment
(gateway verify + reference/amount/currency match, then confirm sale + issue tickets in ONE transaction), REVIEW status for
mismatches, late payment on expired order (re-reserve if stock remains, else refundRequired), duplicate successful payment
flagged refundRequired, Super Admin refunds, customer order page with Pay button and server-side verification.
Super Admin: real dashboard (platform, payments split into successful/pending/refunded, top events, recent orders, attention
alert), all events with search, create events for any organizer or for Ticket9ja, manage any organizer's event and ticket types,
orders with filters and refund, ticket search by ID/order/email, audit log. Organizer isolation unchanged (scope rule in event-service).
Images: S3-compatible driver (Cloudflare R2, AWS S3, Supabase Storage), client-side resize to WebP before upload, production
refuses local disk.
Performance: one auth lookup per request (React cache), cached public discovery (30 s, purged on event changes), loading skeletons,
turbopack dev, parallel queries, indexed lookups, pagination everywhere, vercel.json region near Supabase EU West.
To verify: npm install; npm run db:migrate -- --name phase7_payments; npm run typecheck; npm test; then the DB tests with TEST_DATABASE_URL.
Known limitations:
- No real payment gateway adapter yet: add src/lib/payments/<name>.ts implementing PaymentProvider and register it in registry.ts.
- Ticket emails, QR images, ticket page and the scanner are still to come (Phase 8 and 9). Paid tickets are issued but not emailed yet.
- Bulk refunds when an event is cancelled are not automated; refund orders individually in /admin/orders.
- Replaced cover images are not deleted from storage.

## Restructure - unlisted events, emailed QR tickets, scanner: written, NOT yet verified
Public site: no event discovery. Homepage is a plain landing page; events live only at /events/<slug> (noindex), shared by link.
Tickets: retryable email outbox (queued in the same transaction that issues tickets, deduped per order, lease + backoff,
max 6 attempts, cron /api/cron/send-emails, resend button for Super Admin), QR image route and /t/<token> ticket page.
QR content is only the opaque ticket token. A failed email never reverses a payment or issues extra tickets.
Scanner PWA (/scanner): camera scan (qr-scanner) plus manual ID entry, server-authoritative atomic admission (conditional UPDATE),
scan history, door-staff logins scoped to assigned events (organizer or admin creates them), shown-once passwords, offline
shows "validation unavailable" and never a success. Installable via /scanner.webmanifest and a service worker that never caches scans.
Admin and organizer event pages: share link with copy button, scanner link, attendees list, authorized CSV export.
Super Admin: new Scans page. Organizer isolation unchanged.
To verify: npm install; npm run db:migrate -- --name phase7_payments (if not applied yet); npm run typecheck; npm test; DB tests with TEST_DATABASE_URL.
Known limitations:
- Camera access needs HTTPS in production (localhost is fine). iOS Safari installs the scanner via Share > Add to Home Screen.
- Real payment gateway adapter still missing (mock gateway works outside production only).
- Ticket emails need a verified sending domain in Resend; in development they print to the terminal.
- Organizers cannot yet browse an orders list (they see attendees and revenue per event).

## Manual bank transfer (replaces PayOnUs) and referral codes: written, NOT yet verified
Payments: PAYMENT_PROVIDER="manual". The customer sees the Ticket9ja account (VFD MFB 1048926078, account name Ticket9ja, editable via
MANUAL_BANK_* in .env), the exact amount and their order reference to use as the transfer description, then taps "I have made the transfer".
That holds the stock for 24 hours and emails PAYMENT_ALERT_EMAIL. The Super Admin checks the bank statement in /admin/payments, types the amount
received and confirms. The shared finalize step checks that amount against the order: exact match issues tickets and queues the email, a mismatch
goes to review. "Not received" fails the attempt so the customer can start again. A customer's claim can never confirm anything.
Refunds are recorded in /admin/orders AFTER the admin sends the money back from the bank.
Referral codes: every organizer (and the Super Admin) gets one permanent code, REF-XXXXXX, created on first use. The share link on each event page is
/events/<slug>?ref=<owner's code>. The order stores the code from the link when it belongs to a real active organizer, otherwise the event owner's code.
It is printed on the receipt email, ticket page, order page, attendee list and CSV, and the admin can search orders by it.
Database: one new migration (see prisma/migrations in the update zip): Payment.meta, Payment.claimedAt, User.referralCode, Order.referralCode, plus the
earlier payment-review columns, all written with IF NOT EXISTS so it is safe to run even if some were already applied.
Known limitations: a shared account cannot tell transfers apart except by amount, sender name and the order reference in the description, so the
admin must check each one. No card payments, no automatic refunds, no proof-of-payment upload.

## Organizers added to events: written, NOT yet verified
An event has one owner (the creator) plus any number of added organizers (table EventOrganizer). The Super Admin, the owner and any organizer already on
the event can add another ACTIVE organizer by email (the Super Admin also gets a picker). Added organizers get the same access as the owner: edit, ticket types,
publish, share link (carrying their OWN referral code), attendees and CSV, scanner and door staff. Only the owner or Super Admin can cancel the event or
remove others; anyone can leave. Added organizers get an email. Organizers still cannot see events they neither own nor were added to.
Migration: prisma/migrations/20261102000000_event_organizers (idempotent). Apply with: npx prisma migrate deploy
Admin: Payments link is in the top menu, with extra shortcuts on the overview and orders pages.

## PayOnUs alongside manual transfer, and organizer buyer data: written, NOT yet verified
Payments: PAYMENT_PROVIDERS="payonus,manual" lists the methods customers can choose, in that order (the old single PAYMENT_PROVIDER still works).
A method is only offered if configured (PayOnUs needs PAYONUS_CLIENT_ID, PAYONUS_CLIENT_SECRET, PAYONUS_BUSINESS_ID). The order page shows a button per method;
once one is chosen it shows that method's instructions and lets the customer switch. PayOnUs confirms automatically (webhook plus polling on the order page,
always verified against the PayOnUs API); manual transfer waits for the Super Admin in /admin/payments. Refunds for both are recorded in /admin/orders after the
money has been sent back (PayOnUs dashboard or the bank). Sandbox helper: npm run payonus:simulate.
Organizers: new Orders and Tickets pages (menu), overview totals (paid orders, revenue, tickets), and an Orders link on each event. They show buyer name and email,
order status, payment method and status, referral code, only for events the organizer owns or was added to. Read-only: no confirming or refunding.

## Korapay replaces PayOnUs: written, NOT yet verified against Korapay
Adapter src/lib/payments/korapay.ts (Checkout Redirect). PAYMENT_PROVIDERS="korapay,manual". Needs only KORAPAY_SECRET_KEY (sk_test_... or sk_live_..., the
key decides test vs live). Customer is redirected to Korapay, returns to the order page, and tickets are issued only after the server asks Korapay for the charge
by our reference and the amount actually paid matches. Webhook: /api/webhooks/payments/korapay, header x-korapay-signature = HMAC-SHA256 of JSON.stringify(data)
with the secret key. A failed attempt is deliberately NOT final (customers can retry inside the same checkout). Refunds are recorded after refunding in the
Korapay dashboard. PayOnUs code, tests and sandbox script were removed.
Invitations: Resend and Revoke now show their result, including the reason an email could not be sent.

## Back to PayOnUs (Korapay kept, switched off): written, NOT yet verified
Providers are switched with PAYMENT_PROVIDERS only. PayOnUs, Korapay and manual transfer are all in the code; a method is offered only if it is listed
AND configured. Current plan: PAYMENT_PROVIDERS="payonus,manual". Korapay stays available (add "korapay" and KORAPAY_SECRET_KEY) but is unused.
PayOnUs 401 on login means PayOnUs rejected the credentials: the error now says which environment was used and what PayOnUs replied.
Keys must belong to the same environment as PAYONUS_ENV. Sandbox helper: npm run payonus:simulate.

## Scanner reachable from the menus, and sign-in returns to the scanner: written, NOT yet verified
Cause of "the scanner shows the overview": opening /scanner with no session sent people to /login and, after signing in, always to their dashboard overview
(organizers and admins have no scanner as home). Now the scanner redirects to /login?next=/scanner and login returns there (only to known areas the role may use).
Admin and organizer menus have a Scanner link (Scans is renamed Scan history).

## Wallets: written, NOT yet verified
A wallet is a ledger (WalletEntry rows), not stored money: payments stay in the PayOnUs/bank account. Balance = sum of a user's entries.
Credit: when a paid order is confirmed (PayOnUs verified, or manual transfer confirmed) its total is credited, in the same transaction as the tickets, to the
organizer whose referral link was used IF they are the event owner or on the event; otherwise to the event owner (so nobody earns from events that are not
theirs by crafting a link). Admin-owned events with no organizer link credit the Super Admin wallet. Free orders credit nothing. Refund reverses the credit.
Withdrawals: organizer saves a payout account once (10-digit account number), requests an amount (minimum 1,000 naira, from available balance). The full amount is
debited at once (the hold; the user row is locked so simultaneous requests cannot overdraw). Ticket9ja keeps a 2.5% fee (WITHDRAWAL_FEE_BPS), the organizer is paid the
rest. The Super Admin approves (or rejects with a reason: the full amount returns to the wallet), sends the money himself, then marks it paid. Organizer gets emails.
Pages: organizer Wallet; admin Wallets (overall wallet, every organizer, per-organizer statement, "Credit past paid orders" for sales before wallets) and Withdrawals.
Migration: prisma/migrations/20261203000000_wallets (idempotent). Apply: npx prisma migrate deploy, then npx prisma generate.
After deploying, click "Credit past paid orders" once on the admin Wallets page.

## Reliability and self-diagnosis: written, NOT yet verified
Symptom: intermittent "Application error: a server-side exception" that clears after a few minutes while Vercel logs show nothing.
Likely cause: database connections (Supabase session pooler allows 15 in total; every serverless instance opens its own) or a briefly unreachable database.
Changes: pool defaults (3 connections per instance, 20 s timeouts) added to DATABASE_URL in code; reads retried twice on transient database errors (never writes);
8 s time limit on email and payment-gateway calls; login and checkout turn database failures into a message with a ref code (DB_UNREACHABLE, DB_BUSY, DB_MISSING_TABLE...);
error pages retry automatically once; instrumentation.ts logs one JSON line per failed request with the digest; /api/health (add ?token=HEALTH_TOKEN for details, no secrets);
the shared event page is cached 20 s (cleared on edits); requests may run 30 s instead of 10.
Recommended next step if DB_BUSY persists: switch Vercel's DATABASE_URL to the Supabase TRANSACTION pooler (port 6543, pgbouncer=true) using a dedicated role whose search_path is ticket9ja.

## Gateway payments stuck on pending: fix written, NOT yet verified
Verification code was checked against documentation.payonus.com (single verify: GET /api/v1/payment-requests/businesses/{businessId}?onusReference=, fields paymentStatus,
amountPaid, merchantReference, currency): it matches. The likely cause is that no webhook reached the app (URL not set in the PayOnUs dashboard, or PAYONUS_WEBHOOK_KEY missing/wrong)
and the customer's page stopped checking after 2 minutes.
Fix: reconcileOpenPayments() re-checks every open gateway payment by asking the gateway (also late payments on expired orders); runs when the admin Payments page opens,
from /api/cron/reconcile-payments (Bearer CRON_SECRET, call it every 2-5 minutes from any free cron service), and from the Check now / Check all buttons, which show the gateway's own error text.
The admin Payments page shows the last webhook received and the last rejected one (and why). The customer's page keeps checking for 10 minutes.

## Expired PayOnUs accounts: fix written, NOT yet verified
Cause of 'pending' and of money debited but not credited: PayOnUs dynamic accounts expire after a set period (the docs give no length and no way to set it) and the dashboard
showed those payments as EXPIRED. The app treated EXPIRED as pending forever and never told customers the account is short-lived, so people paid dead accounts.
Fix: verify() reports expired; the payment stays open (a late payment is still matched for 3 days) but is flagged, the customer page states the deadline
(PAYONUS_ACCOUNT_VALID_MINUTES, default 15), hides the account once it has expired and offers new account details; admin Payments shows 'expired at the gateway'.
The merchant refund API only refunds COMPLETED payins, so money sent to an expired account must be recovered through PayOnUs support.

## Three gateways plus switches: written, NOT yet verified
Methods: PayOnUs, Korapay, BudPay and manual transfer, offered in the order of PAYMENT_PROVIDERS (a method needs its keys too). BudPay adapter (Standard redirect): initialize,
verify by our reference (uses requested_amount, the price before fees), webhook accepted unsigned because BudPay documents no signature, so it only triggers a check with the BudPay API.
Webhooks about payments that are not ours are now ignored and stored nowhere; the webhook route has a rate limit.
Admin 'Payment methods' page: switch any method off with a message. Customers still see it greyed out with that message and cannot start a payment with it (enforced in startPayment, not just hidden).
Payments already in progress continue. Stored in one setting row (payment-methods), no migration. If the setting cannot be read everything stays available.
BudPay request fields (reference, callback, amount as text) and its status values come from developer.budpay.com and are untested against BudPay.

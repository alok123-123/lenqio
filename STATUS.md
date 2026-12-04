# Stage log

## Stage 1 — Repository, architecture, multilingual foundation

- Inspected the local directory: no existing app, scripts or tests. The requested GitHub repository has no advertised refs.
- Added the modular React/Express/Expo structure, typed contracts, exact paise conversion and Indian phone validation.
- Added i18next resources for eight languages, persisted-language design and English fallback. Seven non-English dictionaries are currently partial and unreviewed; the strict completeness check exposes the gaps.
- Selected a private Sites/D1 deployment for the hosted core and an Express/PostgreSQL adapter for the requested self-hosted stack. Android uses the Express API with verified Supabase phone sessions.
- Dependencies installed. Framework versions are constrained in package.json and pinned in package-lock.json.
- Next: merchant UI and Android navigation; database and ledger tests; customer portal; configuration gates; deployment.

This file is updated with actual validation results at subsequent stages.

## Stage 2 — Merchant interface and Android client

- Built the responsive merchant dashboard, customers, transactions, statements, reports and settings.
- Add Udhaar now accepts a new customer's name and mobile number inside the same flow; saved customers are selectable with their due amount.
- Financial actions have a separate confirmation and preserve the ledger history.
- Added the native Expo Android source with language selection, provider-backed OTP entry, shop/customer creation, dues, udhaar, manual repayments, reports and SecureStore sessions.
- Browser QA on a local in-memory database: shop creation, customer creation, ₹1,250.50 udhaar and ₹250.50 repayment produced ₹1,000 due. A 360px viewport had no horizontal page overflow.
- Web TypeScript and production build passed. Android TypeScript passed; Expo compatibility alignment and bundle verification follow.
- No Android emulator/device is connected; an installed Android app or APK has not yet been verified.

## Stage 3 — Backend, database and isolation

- Added Express/Supabase identity adapter, PostgreSQL migrations with forced RLS, private Sites/D1 adapter and persistent API rate limits.
- Fourteen tests passed, including real PostgreSQL execution in PGlite: RLS blocks another owner, immutable ledger triggers reject edits/deletes, and overpayments fail.
- Android dependency compatibility was aligned with Expo SDK 55. TypeScript passed; Metro produced the Android Hermes bundle. No device execution or APK claim.
- PostgreSQL hosting, SMS provider configuration and real-device QA remain external setup tasks.


## Stages 4–6 — Saved customers, dues, portal and payments

- New-customer name/mobile and udhaar are one guided flow; existing customers show saved numbers and balances. Statements support reversals and CSV export.
- Added independent-language customer portal, Supabase phone verification, expiring/revocable account links, disputes, due amount and payment history.
- Added Razorpay payment-link preparation, exact raw-body webhook HMAC verification, provider-side captured-payment lookup, one-open-payment constraints, idempotent settlement and reconciliation holds. Provider requests are mocked in tests; no real payment was performed.
- Customer and merchant views refresh server balances periodically. A verified settlement adds one repayment to the shared ledger.
- Eighteen automated tests passed, including PostgreSQL portal phone scope, revoked links, duplicate webhook prevention and overpayment reconciliation.
- Private Sites deployment deliberately leaves external customer links and payment collection disabled. Activate these on the Express/PostgreSQL stack only after provider setup and end-to-end tests.


## Stage 7 — WhatsApp infrastructure

- Added official-template sender, consent checks, durable notification outbox, one-time queue claims, uncertain-send holds and signed delivery webhook handling.
- Added queue/consent and provider-payload tests using test transport. No real message was sent.
- WhatsApp stays off until an official account, approved templates, secrets, an operator-managed worker and end-to-end tests are configured. Full notification-management UI and inbound opt-out automation remain release work.


## Stage 8 — Verification and release preparation

- All eight language files now have complete key coverage; English fallback and locale-aware amounts/dates are retained. Independent native-speaker review is still required.
- Updated native toolchain to current Expo SDK 58, aligned all dependencies, and applied a compatible minimatch patch override for the fingerprint toolchain.
- Web production build, 21 automated tests, strict translation coverage, Android TypeScript, Expo compatibility and Android Hermes export passed. Both root and Android npm audits report zero vulnerabilities.
- Browser verified customer selection by saved name/number/due, new name and mobile fields before the udhaar amount, Hindi switching, and the earlier 360px balance/ledger flow.
- Added setup, restricted database-role grants, provider activation, release-build, API and verification documentation.
- No native-device execution, signed APK/AAB, real SMS/payment/message, refund workflow or public release is claimed. See docs/OPERATIONS.md for exact remaining work.


## Update — Udhaar deadlines and overdue foundation

- Added immutable nullable due dates through additive D1 and PostgreSQL migrations; existing entries keep their unknown deadline.
- New client flows suggest 30 days, with editable deadlines and an explicit undated option.
- Added exact oldest-entry-first repayment allocation, partial-overdue amounts, India-calendar rollover, reversal-aware history and due-date validation/idempotency checks.
- Foundation verification passed 34 automated tests, including date boundaries and PostgreSQL preservation of old balances.
- Shared network score and customer-facing warnings are being completed in the next checkpoint.


## Update — Shared network repayment score and explicit warning

- Added customer-approved, server-calculated 300–900 network score with five descriptive bands, minimum history and contributor counts. Allocations stay separate for each shop before aggregation.
- Added verified-phone portal permissions for contribution/viewing, protected PostgreSQL functions, server-only matching secret and default-off activation. No existing customer data is automatically shared.
- Web and Android fetch only server summaries, show unavailable/consent/insufficient-history states and warn before more udhaar for local overdue amounts or available scores below 600. The shopkeeper must acknowledge and decides manually.
- Added customer/profile/portal due dates, overdue dashboard/filter, statements/CSV deadlines, eight-language text and scoring/activation documentation.
- 49 automated tests passed. Web production/TypeScript, Android TypeScript/Hermes export and 283-key language coverage passed. Synthetic browser QA verified a 300/900 score across two fixture shops, explicit warnings, disabled confirmation before acknowledgment, and correct saving with a 30-day deadline after acknowledgment.
- Shared scoring is not live in the private Sites/D1 deployment. It requires the canonical Express/PostgreSQL deployment, real phone verification, approved customer permissions and operational review before activation. No official bureau integration or real cross-shop sharing is claimed.

## Update — Direct customer payment links

- Web and Android customer profiles now offer Send payment link, with amount confirmation, provider URL and expiry, copying/selectable text and user-initiated sharing. Customer statement sharing remains separate.
- Added authenticated merchant payment-link creation on Express/PostgreSQL, additive migration 006 and narrow API-role grants. The server derives the full due, reserves and claims once before provider HTTP, persists the provider mapping and reuses only an eligible pending link. Timeout/attachment failures retain an ambiguous attempt for review; stale/expired links cannot silently create another collection.
- Portal links now record expiry and reject stale, expired or completed checkout reuse. Verified capture and duplicate-safe ledger settlement remain the only authority for online repayments.
- 61 automated tests passed, including merchant isolation, restricted-role grants, input validation, one provider call across concurrent retries, exact server-derived amounts, zero due, changed balances, expiry, unknown outcomes and reconciliation. Web production build, Android TypeScript/Hermes export and 296-key strict translation coverage passed. Browser QA with disposable data verified amount confirmation, returned URL, expiry and disabled sharing after a balance change; the running preview shows the setup gate correctly.
- Pushed this stage to GitHub. Gateway tests use mocked transport; no real link, payment or customer message was created. The private Sites/D1 and local QA versions keep payment creation disabled. Live collection still requires the canonical Express/PostgreSQL deployment, migration/grants, Razorpay credentials, verified HTTPS webhooks and provider end-to-end tests. Expired/stale/ambiguous attempts require operator reconciliation; automatic replacement and a reconciliation UI remain release work.

## Update — Lenqio app name

- Renamed current product branding to Lenqio across merchant/customer web screens, browser metadata, CSV exports, sharing titles, payment-link descriptions, all eight locales and current documentation. Updated the hosted Site display title and npm package metadata.
- Android now uses display name Lenqio, Expo slug `lenqio-khata` and first-release package `com.lenqio.khata`. Legacy storage keys, database/migration identifiers and score formula versions remain stable; the GitHub repository and hosted URL retain their existing addresses. No database migration or ledger rewrite is part of the rename.
- 61 automated tests, web production build, strict 296-key translation coverage, Android TypeScript and Hermes export passed. Browser QA confirmed the Lenqio title/wordmark and that it fits the 195px sidebar. No installed Android device or signed release was tested.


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


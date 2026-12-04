# Lenqio

Business ka hisaab, ab aasaan.

An Android-first digital khata for Indian local merchants. Lenqio was originally developed as JODO from the supplied product brief. See `STATUS.md` for verified capabilities and remaining release requirements.

## Architecture

- `web/`: responsive React + TypeScript merchant dashboard and customer portal UI.
- `mobile/`: React Native + Expo Android client.
- `shared/`: money/phone validation, data contracts, i18next resources.
- `backend/api.ts`: server-authorized ledger API shared by hosting adapters.
- `backend/worker.ts`: Sites private identity + Cloudflare D1 deployment.
- `backend/server.ts`: Express + PostgreSQL + Supabase phone identity deployment.
- `drizzle/`: immutable D1 schema migrations. `backend/migrations/`: PostgreSQL migrations with RLS.
- `tests/`: monetary, database and API isolation checks.

All amounts are integer paise. Ledger entries are append-only; corrections add a linked opposite entry. Server authorization scopes every merchant operation to the authenticated owner's shop. Customer statement access requires a scoped, expiring link **and** verified phone identity. Merchant-created payment links open the provider's checkout directly; verified webhooks alone credit the ledger. No real financial records or credentials are seeded.

## Development

Node 24 LTS is used in this workspace. Run `npm ci`, `npm test`, `npm run build`, and `npm run check:translations`. See `docs/OPERATIONS.md` for local preview, PostgreSQL, mobile and release setup.

All eight language resources have complete key coverage with explicit English fallback. `npm run check:translations -- --strict` rejects incomplete language resources. Independent native-speaker review is still required before a multilingual public release.

## Services

Online payments, WhatsApp and customer OTP sharing are deliberately unavailable until their provider credentials and end-to-end verification are configured. A manually recorded repayment is not an online payment. No Play Store publication, signed APK or live payment integration is claimed.

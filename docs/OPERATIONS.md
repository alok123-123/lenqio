# Run and release Lenqio

## Brand rename compatibility

Lenqio is the new app name for the existing JODO installation. Browser and Android storage keys retain their `jodo.*` prefix so existing language preferences, backend settings and sessions remain readable. Existing database role names (`jodo_api`, `jodo_webhook`, `jodo_notification`), migration filenames and score formula identifiers (`jodo-v1`, `jodo-network-v1`) remain stable. The rename changes branding and does not require a database migration.

The first-release Android identifier is now `com.lenqio.khata`, with Expo slug `lenqio-khata`. An earlier development install using `com.jodo.khata` is a separate app and has separate SecureStore data; retaining the key names does not migrate settings between package IDs. No signed release or installed-device migration has been performed.

The current GitHub repository remains [alok123-123/jodo](https://github.com/alok123-123/jodo), and the existing private Sites address remains [jodo-khata-alok.vibrantboard1.chatgpt.site](https://jodo-khata-alok.vibrantboard1.chatgpt.site). These technical addresses continue serving Lenqio.

## What is working

The private Sites web app has real server persistence in Cloudflare D1, using Sites account identity. It supports shop setup, saved names/mobile numbers, customer dues, append-only udhaar/manual repayments, confirmation, reversals, statements, CSV reports and multilingual UI. It starts empty; there is no production seed data.

The Expo Android app and the independently verified customer portal use the Express/PostgreSQL deployment. These two clients share that PostgreSQL ledger: a verified customer payment posts one repayment and appears to the merchant after refresh/polling. **The private Sites/D1 installation and a separately deployed PostgreSQL installation are separate databases.** Do not enter the same financial records in both. Use the Express deployment as the canonical system when enabling Android/customer payments. Data migration between installations is not automatic.

Online payments, external customer sharing, SMS login and WhatsApp are not live in the private Sites version. The customer portal available there is an explicitly labelled owner-only preview. This access policy is intentional; do not make the private Site public to bypass it.

## Local preview

Install Node 24 LTS, then `npm ci` in the repository root. In two terminals:

```powershell
node --experimental-strip-types scripts/preview-api.ts
npm run dev
```

Open the printed Vite URL. This preview uses an **in-memory QA database and explicit QA identity**, has no provider access, and loses its test records on restart. It is never included in the deployed Worker. Do not use it for real shop records.

## PostgreSQL and Express

1. Create a PostgreSQL database. As a migration administrator with rights to create security-definer functions and bypass forced RLS, apply `backend/migrations/001_initial.sql` through `006_merchant_payment_links.sql` in order. Never reapply or silently edit applied SQL. Existing installations append only the new migrations.
2. Create separate restricted login roles: `jodo_api`, `jodo_webhook`, `jodo_notification`. Supply unique passwords through your secret manager. None may have `SUPERUSER`, `BYPASSRLS`, schema creation, or ownership of application tables/functions. Do not connect the API as the migration administrator.
3. Grant only the following access (the role passwords are deliberately not part of these examples):

```sql
GRANT USAGE ON SCHEMA public TO jodo_api, jodo_webhook, jodo_notification;
GRANT SELECT,INSERT,UPDATE ON shops,customers,portal_links,disputes,request_limits TO jodo_api;
GRANT SELECT,INSERT ON ledger_entries,audit_logs,notifications TO jodo_api;
GRANT SELECT ON payments TO jodo_api;
GRANT EXECUTE ON FUNCTION portal_snapshot(TEXT,TEXT),
 portal_dispute(TEXT,TEXT,TEXT,TEXT),
 portal_reserve_payment(TEXT,TEXT,TEXT,TEXT),
 portal_claim_payment(TEXT,TEXT,TEXT),
 portal_attach_payment(TEXT,TEXT,TEXT,TEXT,TEXT) TO jodo_api;
GRANT EXECUTE ON FUNCTION
 merchant_reserve_payment(TEXT,TEXT,TEXT,TEXT),
 merchant_claim_payment(TEXT,TEXT),
 merchant_attach_payment(TEXT,TEXT,TEXT,TEXT,TIMESTAMPTZ),
 portal_attach_payment(TEXT,TEXT,TEXT,TEXT,TEXT,TIMESTAMPTZ) TO jodo_api;
GRANT EXECUTE ON FUNCTION settle_provider_payment(TEXT,TEXT,TEXT,TEXT,INTEGER) TO jodo_webhook;
GRANT EXECUTE ON FUNCTION claim_notification(),finish_notification(TEXT,TEXT,TEXT),
 notification_delivery(TEXT,TEXT) TO jodo_notification;
```

4. Copy `.env.example` to `.env` and configure real values through deployment secrets. `DATABASE_URL` uses `jodo_api`; `WEBHOOK_DATABASE_URL` uses `jodo_webhook`; `NOTIFICATION_DATABASE_URL` uses `jodo_notification`. Use TLS PostgreSQL connections in production. Do not disable certificate validation.
5. Configure Supabase Phone Auth with an approved SMS provider. Set `SUPABASE_URL` and the public anon key on the server. The server verifies every bearer session through Supabase `/auth/v1/user`; it does not trust phone/user IDs supplied by clients. Test OTP, invalid codes, expiry, refresh and sign-out with your actual provider before launch.
6. Build the self-hosted frontend with `VITE_AUTH_MODE=supabase` in the build environment. Other `VITE_*` values are public; never put service-role keys or provider secrets there. Run `npm run build`.
7. Start the API with environment loading: `node --env-file=.env --import tsx backend/server.ts`. It binds to loopback. Put an HTTPS reverse proxy in front of it and use that origin for `PUBLIC_ORIGIN`. Serve the app and API on the same origin. Configure trusted proxy settings carefully if deploying behind more proxy layers; do not trust arbitrary forwarded IP headers.

The API sets a transaction-local identity before ordinary database access; forced RLS and server checks isolate shops. Financial mutation is an integer-paise insert protected by immutable history, linked reversal validation and balance triggers. Security-definer portal functions are narrow entry points that require both a hashed limited link and a server-verified phone. Keep their ownership and execute grants as shown; no application role gets generic elevated table access.

## Customer links and payments

New udhaar suggests an editable 30-day due date. A deadline lasts through the end of that India calendar day; it becomes overdue the next day. Repayments clear oldest recorded udhaar first, and linked reversals recalculate remaining overdue amounts. Older entries keep a null deadline and are not retrospectively labelled overdue. Shared network scores have separate customer permissions and configuration; see [NETWORK-SCORE.md](NETWORK-SCORE.md).

- A merchant opens a customer and chooses Share customer account. Links last 24 hours; issuing a new link revokes older ones. Customers verify their saved mobile number independently of the merchant and select their own language. The fragment token is removed from the URL after opening and retained only in that browser session. Bearer sessions use session storage on web and SecureStore on Android.
- Configure a Razorpay account, Test Mode keys and a webhook secret. Subscribe the HTTPS `/api/webhooks/razorpay` route to `payment_link.paid` (the code also tolerates `payment.captured` events without treating unmatched events as credits). `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` and the separate webhook database role are required.
- Pay now creates a provider-hosted payment link for the current due. It uses the provider's available payment methods; UPI availability depends on the account/provider/device. No unofficial UPI QR parsing or screenshot verification exists.
- On web or Android, the merchant can open a saved customer and choose **Send payment link**, confirm the due, then copy/share the gateway URL. The customer can open that URL and pay directly without a Lenqio portal login. This is separate from **Share customer account**, which shares a statement and requires verified-phone access. Payment links expire after one hour; no provider message is sent automatically.
- Direct payment links require migration 006 and the API-role execute grants shown below. The route commits its reservation and one-time creation claim before contacting Razorpay. It derives the amount from the ledger, checks ownership at every database step, and shares only a provider URL successfully attached to the payment record. A matching pending link can be reused. A changed balance, expired link or unknown older expiry requires operator review; the app does not create a replacement while another collection may still be live.
- The server reserves one open payment per customer, claims link creation once, validates the raw-body webhook signature, fetches the provider's captured INR payment and settles atomically. Repeated events cannot add another ledger credit. Frontend success never credits the ledger.
- A provider timeout during creation leaves a `creating` record. An overpayment or amount mismatch is held in `reconciliation`. Do not blindly retry ambiguous provider operations or mark them paid. Use the gateway dashboard and provider reference to establish the actual state, cancel any live link before releasing a stuck attempt, and record an audited administrative reconciliation. A full operator UI for reconciliation is not yet provided.
- Refund creation is not enabled. Refunds require a provider-supported workflow and a linked ledger adjustment after verified refund confirmation; do not modify or delete the original repayment.
- Run a real Test Mode payment, duplicate and delayed webhook delivery, failed payment, stale link, wrong phone, amount mismatch and concurrent manual payment test before switching to Live Mode. Then test an approved small live transaction and settlement reconciliation. No real transaction has been run in this workspace.

Provider references: [Razorpay Standard Checkout](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/) and [webhook validation](https://razorpay.com/docs/webhooks/validate-test/). The app uses Payment Links rather than a frontend payment-success signal as authority.

## WhatsApp

Use the official WhatsApp Business Platform only. Create and approve language-specific templates with two body parameters: shop name and formatted INR amount. The approved text must distinguish new udhaar, repayment and reminders.

Set `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, a supported `WHATSAPP_GRAPH_VERSION`, and `WHATSAPP_TEMPLATES_JSON`, for example a mapping of `reminder.hi`, `udhaar.hi`, `payment.hi` to approved template names. Add mappings for every customer language you will support. Keep `WHATSAPP_ENABLED=false` until provider tests pass.

The API can enqueue reminders with `POST /api/reminders` using a customer ID and a unique idempotency key. New debt/repayment alerts are queued when WhatsApp is enabled and the customer has explicitly consented. Run `node --env-file=.env --import tsx backend/notification-worker.ts` as an operator-managed queue worker. It claims up to 25 messages per run and rechecks current consent. Configure your own process supervisor/scheduler; this task has not created a recurring automation.

Configure `/api/webhooks/whatsapp` with `WHATSAPP_APP_SECRET` and `WHATSAPP_WEBHOOK_VERIFY_TOKEN` for signed delivery updates. Accepted, delivered and read are distinct states; an API-accepted message is not claimed delivered. Unknown sends are held for operator review rather than blindly retried. The merchant notification history API is `/api/notifications`. The full notification-management UI and inbound opt-out keyword processing remain release tasks; edit a customer's consent to stop queued sends immediately. Respect provider template rules and customer opt-outs.

## Android

The client uses the current Expo SDK 58 with dependency versions aligned by `expo install --fix`. [Expo's SDK reference](https://docs.expo.dev/versions/latest/) documents the supported toolchain.

```powershell
cd mobile
npm ci
npm run check
npx expo install --check
npm run export:android
npm start
```

Use Expo Go/development tooling compatible with the chosen SDK, or create a development build. In the app enter the HTTPS Express origin, choose a language, and verify your mobile using the configured Supabase SMS provider. The private Sites URL is not an Android API endpoint.

For a debug APK, install Android Studio, its SDK, and the JDK version required by this React Native/Gradle release, then configure `ANDROID_HOME` and a device/emulator:

```powershell
npx expo prebuild --platform android
npx expo run:android --variant debug
```

Alternatively use your Expo account with EAS: `npx eas-cli build:configure` and `npx eas-cli build --platform android --profile preview` for an internal APK, or `--profile production` for a signed AAB. Choose your real application identifier and configure signing under your own account. Keep signing keys outside Git. No EAS build was submitted and no APK/AAB has been generated here: Android SDK, an emulator/device, and release signing are not configured on this machine.

Before release test Android navigation/back, font scaling, TalkBack, all eight scripts at small sizes, OTP expiry/logout, customer creation, exact balances, reversals, offline errors and verified payment updates on a real device. The native bundle check does not substitute for these tests.

## Verification and operations

`npm test` runs exact-money, API, D1-compatible SQLite, PostgreSQL/PGlite RLS/ledger, portal/payment and WhatsApp tests. `npm run check:translations -- --strict` rejects missing keys. All eight languages have key coverage; translations remain unreviewed and need independent native-speaker review, particularly financial/consent text.

Use regular PostgreSQL backups with tested restores, least-privilege roles, provider dashboard reconciliation and protected logs. Logs omit raw credentials, request bodies and customer phone numbers. Configure infrastructure-level error monitoring and SMS abuse controls. Do not expose diagnostic SQL or migration credentials to clients.

Remaining public-release work: real provider integration tests, production hosting/secrets for Express/PostgreSQL, independent financial/security/localization review, native-device QA, signed APK/AAB, complete reconciliation/refund and notification-management UI, privacy policy/support contacts and Play Console disclosures. No Play Store publication is claimed.

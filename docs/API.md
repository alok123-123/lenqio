# API outline

Merchant requests require an authenticated Sites visitor (private hosting) or server-verified Supabase bearer token (Express). JSON bodies are limited to 16KB. Monetary input uses decimal rupee strings; stored/output monetary values are integer paise. Errors return `{ "error": "localizationKey" }` with an appropriate HTTP status.

| Route | Purpose |
|---|---|
| `GET /api/state` | Current shop, customers with dues, entries and capability flags |
| `GET /api/network-score?customer_id=...` | Customer-authorised cross-shop summary; never raw other-shop entries |
| `POST /api/shop` | Create/update own shop: name, phone, language |
| `POST /api/customers` | Save name, phone, preferred language and message consent |
| `PUT /api/customers` | Update own customer details by ID |
| `POST /api/entries` | Append udhaar/payment/reversal with customer ID and idempotency key |
| `POST /api/portal-links` | Issue a 24-hour link; `revoke:true` revokes existing links |
| `POST /api/payment-links` | Merchant creates/reuses a direct provider payment link for a customer's full current due |
| `GET /api/disputes` | Shop-scoped customer disputes |
| `GET /api/notifications` | Shop-scoped message status history |
| `POST /api/reminders` | Queue consenting customer's reminder when enabled |
| `POST /auth/otp` | Send provider-backed OTP to +91 mobile |
| `POST /auth/verify` | Exchange SMS code for provider session |
| `POST /auth/refresh` | Refresh provider session |
| `GET /api/portal` | Customer account via bearer verified phone + X-Portal-Token |
| `POST /api/portal/disputes` | Submit a scoped dispute |
| `POST /api/portal/payments` | Reserve/create payment link; body request_id is stable across retries |
| `GET/POST /api/portal/network` | Verified customer reads/updates contribution and viewing permissions |
| `POST /api/webhooks/razorpay` | Signed payment callback; no browser success credit |
| `GET/POST /api/webhooks/whatsapp` | Verification challenge / signed delivery update |

Financial entry example:

```json
{"customer_id":"server-returned-id","kind":"udhaar","amount":"1250.50","note":"Groceries","due_date":"2027-01-03","idempotency":"fresh-stable-request-uuid"}
```

Repayment changes `kind` to `payment`. A reversal uses `kind:reversal`, `customer_id`, `reverses` (original entry ID), a note and a new idempotency key. The server derives reversal amount/sign. Never invent client balances or silently overwrite an entry.

`due_date` is an actual YYYY-MM-DD India calendar date for udhaar. New dates cannot precede today; true idempotent retries retain their original deadline. Omitted/null dates remain unknown for legacy clients. Payments and reversals cannot set a deadline. See NETWORK-SCORE.md for permissions and the transparent, versioned score formula.

Merchant payment-link example (Express/PostgreSQL with a configured gateway):

```json
{"customer_id":"server-returned-id","request_id":"fresh-stable-request-uuid"}
```

The server derives the amount from its ledger and verifies customer ownership. The successful response contains `url`, `payment_id`, integer-paise `amount`, `status` and `expires_at`. Share the returned provider URL with the customer; the payment page does not require a Lenqio portal account. Keep the same request ID when retrying an uncertain request. Opening a link or returning from checkout does not change the ledger; only a verified captured-payment webhook can post the repayment.

One open payment per customer prevents duplicate collections. A pending link is reusable only while its amount still matches the due and its recorded expiry is in the future. Stale/expired links and ambiguous creation attempts need provider reconciliation before another attempt can be released. This API returns `503 providerNotConfigured` in the private Sites/D1 and local QA installations. No provider secret or arbitrary client-supplied amount is accepted by the endpoint.

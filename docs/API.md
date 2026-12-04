# API outline

Merchant requests require an authenticated Sites visitor (private hosting) or server-verified Supabase bearer token (Express). JSON bodies are limited to 16KB. Monetary input uses decimal rupee strings; stored/output monetary values are integer paise. Errors return `{ "error": "localizationKey" }` with an appropriate HTTP status.

| Route | Purpose |
|---|---|
| `GET /api/state` | Current shop, customers with dues, entries and capability flags |
| `POST /api/shop` | Create/update own shop: name, phone, language |
| `POST /api/customers` | Save name, phone, preferred language and message consent |
| `PUT /api/customers` | Update own customer details by ID |
| `POST /api/entries` | Append udhaar/payment/reversal with customer ID and idempotency key |
| `POST /api/portal-links` | Issue a 24-hour link; `revoke:true` revokes existing links |
| `GET /api/disputes` | Shop-scoped customer disputes |
| `GET /api/notifications` | Shop-scoped message status history |
| `POST /api/reminders` | Queue consenting customer's reminder when enabled |
| `POST /auth/otp` | Send provider-backed OTP to +91 mobile |
| `POST /auth/verify` | Exchange SMS code for provider session |
| `POST /auth/refresh` | Refresh provider session |
| `GET /api/portal` | Customer account via bearer verified phone + X-Portal-Token |
| `POST /api/portal/disputes` | Submit a scoped dispute |
| `POST /api/portal/payments` | Reserve/create payment link; body request_id is stable across retries |
| `POST /api/webhooks/razorpay` | Signed payment callback; no browser success credit |
| `GET/POST /api/webhooks/whatsapp` | Verification challenge / signed delivery update |

Financial entry example:

```json
{"customer_id":"server-returned-id","kind":"udhaar","amount":"1250.50","note":"Groceries","idempotency":"fresh-stable-request-uuid"}
```

Repayment changes `kind` to `payment`. A reversal uses `kind:reversal`, `customer_id`, `reverses` (original entry ID), a note and a new idempotency key. The server derives reversal amount/sign. Never invent client balances or silently overwrite an entry.

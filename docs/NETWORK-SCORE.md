# Shared repayment history

Lenqio Network Repayment Score describes approved records across shops using the same Lenqio Express/PostgreSQL installation. It is not an official CIBIL score or a prediction of repayment, and does not automatically approve or refuse udhaar. The merchant makes the decision. The private Sites/D1 app shows the score as unconfigured; it does not invent a number from one shop's records.

## What the customer authorises

An authenticated customer verifies the saved phone through Supabase and opens their scoped portal. Two separate permissions are off initially:

- Include this shop's account in shared repayment history.
- Allow this shop to view the shared score.

Permission applies to that customer/shop relationship. It is not inferred from merchant-created customer records, WhatsApp consent, or merely knowing a phone number. The merchant cannot opt a customer in. Turning contribution off excludes the account on the next score request. Turning viewing off removes that shop's access. A changed customer phone stops that account from contributing or viewing until the current number is verified and permissions are renewed.

The server uses an HMAC of the verified normalized mobile and a server-only secret for cross-shop matching. Other-shop individual entries, names, phones and notes are not sent to the merchant app. The score response contains only status, score, descriptive band, contributing-shop/assessed-entry counts, date and formula version. Permissions tables have no ordinary API-role table grants; narrow server functions enforce scope.

## Formula version jodo-network-v1

1. Exclude reversed originals. Apply each shop's repayments to its own oldest surviving udhaar first. A payment at Shop A never clears Shop B's debt.
2. Assess dated udhaar only after it is fully settled or its deadline has passed. Undated legacy entries and future unpaid dues do not acquire fabricated history.
3. Each assessed paise has timeliness `max(0,1-daysLate/60)`. A paid portion uses its effective repayment date; an unpaid overdue portion uses today's India calendar date provisionally. Effective repayment cannot precede the debt after a correction.
4. Combine timeliness and settlement ratios across approved shops, weighted by assessed amount. Calculate `round(300 + 600 × (0.70 × timeliness + 0.30 × settledRatio))`, bounded to 300–900.
5. Show no number until at least three eligible dated debts across at least two contributing shops exist. A new customer has no default score.

The five descriptive bands are 300–499 Very low, 500–599 Low, 600–699 Moderate, 700–799 High and 800–900 Very high. These are Lenqio's own categories, not CIBIL classifications. They describe the formula output rather than a safe borrowing amount. Unpaid local overdue amounts or an available shared score below 600 trigger a review warning; confirmation requires the merchant's acknowledgment. No customer is automatically refused credit.

This is an initial, unvalidated product metric over merchant-entered records. Review merchant verification, dispute resolution, data correction, manipulation resistance, privacy/consent wording and applicable obligations before real-customer activation. It cannot see records from shops that do not use this installation or have not received the customer's contribution permission.

## Activation on Express/PostgreSQL

Apply `004_due_dates.sql`, then `005_network_score.sql` after the earlier migrations. Retain privileged migration ownership and restricted API roles as documented in OPERATIONS.md. Grant:

```sql
GRANT EXECUTE ON FUNCTION network_permissions_for_portal(TEXT,TEXT),
 set_network_permissions(TEXT,TEXT,TEXT,BOOLEAN,BOOLEAN),
 network_record_bundle(TEXT) TO jodo_api;
```

Set a strong, server-only `NETWORK_IDENTITY_SECRET` of at least 32 characters and keep it consistent for the canonical installation. Do not put it in Expo, Vite, Git or browser configuration. Keep `NETWORK_SCORE_ENABLED=false` until identity/consent, access-isolation and operational tests pass. Existing accounts contribute nothing by default.

The customer portal reads/updates their own permissions at `GET/POST /api/portal/network`; verified phone and limited portal token are required. Merchant clients call `GET /api/network-score?customer_id=...` with their authenticated shop session. The server first checks the customer belongs to the requesting shop and then separately checks customer-granted view permission. Never expose `network_record_bundle` as a browser endpoint.

Test with two consenting shops, no consent, view-only, contribution withdrawal, view withdrawal, changed phones, expired/revoked links, other owners, insufficient history, repayment reversals and partial/late settlement. Configure a customer support route for disputes and permission renewal after portal-link expiry. No real cross-shop customer records have been enabled or shared during development.

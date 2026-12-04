ALTER TABLE payments ADD COLUMN expires_at TIMESTAMPTZ;

-- The owner comes only from the server-verified Supabase identity. These narrow
-- functions run as separate committed statements, never across provider HTTP.
CREATE FUNCTION merchant_reserve_payment(owner_id TEXT,request_customer TEXT,new_id TEXT,request_key TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE customer customers; payment payments; due BIGINT;
BEGIN
 SELECT c.* INTO customer FROM customers c JOIN shops s ON s.id=c.shop_id WHERE c.id=request_customer AND s.owner=owner_id FOR UPDATE OF c;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','notFound');END IF;
 IF request_key IS NULL OR request_key !~ '^[-A-Za-z0-9_]{16,80}$' THEN RETURN jsonb_build_object('error','invalidRequest');END IF;
 SELECT COALESCE(SUM(delta),0) INTO due FROM ledger_entries WHERE customer_id=customer.id AND shop_id=customer.shop_id;
 SELECT * INTO payment FROM payments WHERE customer_id=customer.id AND request_id=request_key;
 IF NOT FOUND THEN
  SELECT * INTO payment FROM payments WHERE customer_id=customer.id AND status IN ('reserved','creating','pending');
 END IF;
 IF payment.id IS NOT NULL THEN
  IF payment.status NOT IN ('reserved','pending') THEN RETURN jsonb_build_object('error','paymentPending');END IF;
  IF payment.amount<>due THEN RETURN jsonb_build_object('error','paymentLinkStale');END IF;
  IF payment.status='pending' AND (payment.expires_at IS NULL OR payment.expires_at<=clock_timestamp()) THEN RETURN jsonb_build_object('error','paymentLinkExpired');END IF;
  IF payment.status='pending' AND (payment.provider_link IS NULL OR payment.checkout_url IS NULL) THEN RETURN jsonb_build_object('error','paymentPending');END IF;
 ELSE
  IF due<=0 THEN RETURN jsonb_build_object('error','noOutstandingBalance');END IF;
  -- Settlement inserts one ledger entry, whose existing maximum is 100000000 paise.
  IF due>100000000 THEN RETURN jsonb_build_object('error','amountInvalid');END IF;
  INSERT INTO payments(id,shop_id,customer_id,amount,request_id,created_at) VALUES(new_id,customer.shop_id,customer.id,due,request_key,to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) RETURNING * INTO payment;
 END IF;
 RETURN jsonb_build_object('payment',to_jsonb(payment),'customer',jsonb_build_object('name',customer.name,'phone',customer.phone));
END $$;

CREATE FUNCTION merchant_claim_payment(owner_id TEXT,request_payment TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE customer customers; payment payments; due BIGINT;
BEGIN
 -- Match settlement's payment-then-customer lock order.
 SELECT p.* INTO payment FROM payments p JOIN shops s ON s.id=p.shop_id WHERE p.id=request_payment AND s.owner=owner_id FOR UPDATE OF p;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','notFound');END IF;
 IF payment.status<>'reserved' THEN RETURN jsonb_build_object('error','paymentPending');END IF;
 SELECT * INTO customer FROM customers WHERE id=payment.customer_id AND shop_id=payment.shop_id FOR UPDATE;
 SELECT COALESCE(SUM(delta),0) INTO due FROM ledger_entries WHERE customer_id=customer.id AND shop_id=customer.shop_id;
 IF payment.amount<>due THEN RETURN jsonb_build_object('error','paymentLinkStale');END IF;
 UPDATE payments SET status='creating' WHERE id=payment.id RETURNING * INTO payment;
 RETURN jsonb_build_object('payment',to_jsonb(payment),'customer',jsonb_build_object('name',customer.name,'phone',customer.phone));
END $$;

CREATE FUNCTION merchant_attach_payment(owner_id TEXT,request_payment TEXT,link_id TEXT,checkout TEXT,expires TIMESTAMPTZ) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE payment payments; due BIGINT;
BEGIN
 SELECT p.* INTO payment FROM payments p JOIN shops s ON s.id=p.shop_id WHERE p.id=request_payment AND s.owner=owner_id FOR UPDATE OF p;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','notFound');END IF;
 IF payment.status<>'creating' THEN RETURN jsonb_build_object('error','paymentPending');END IF;
 IF link_id IS NULL OR link_id !~ '^plink_[A-Za-z0-9]+$' OR checkout IS NULL OR length(checkout)>2048 OR checkout !~ '^https://rzp[.]io/' OR expires IS NULL THEN RETURN jsonb_build_object('error','invalidRequest');END IF;
 PERFORM 1 FROM customers WHERE id=payment.customer_id AND shop_id=payment.shop_id FOR UPDATE;
 -- Persist the provider mapping even if the balance changed while HTTP was in
 -- flight, so a later verified webhook can still enter reconciliation.
 UPDATE payments SET provider_link=link_id,checkout_url=checkout,expires_at=expires,status='pending' WHERE id=payment.id RETURNING * INTO payment;
 SELECT COALESCE(SUM(delta),0) INTO due FROM ledger_entries WHERE customer_id=payment.customer_id AND shop_id=payment.shop_id;
 IF payment.amount<>due THEN RETURN jsonb_build_object('error','paymentLinkStale');END IF;
 IF payment.expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('error','paymentLinkExpired');END IF;
 RETURN jsonb_build_object('payment',to_jsonb(payment));
END $$;

-- New portal links record their actual provider expiry. Retain the five-arg
-- legacy function for compatibility, but never reuse a URL of unknown expiry.
CREATE FUNCTION portal_attach_payment(hash TEXT,mobile TEXT,payment_id TEXT,link_id TEXT,checkout TEXT,expires TIMESTAMPTZ) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE account JSONB; payment payments; due BIGINT;
BEGIN
 account:=portal_snapshot(hash,mobile);IF account IS NULL THEN RETURN jsonb_build_object('error','notFound');END IF;
 SELECT * INTO payment FROM payments WHERE id=payment_id AND customer_id=account->'customer'->>'id' FOR UPDATE;
 IF NOT FOUND OR payment.status<>'creating' THEN RETURN jsonb_build_object('error','paymentPending');END IF;
 IF link_id IS NULL OR link_id !~ '^plink_[A-Za-z0-9]+$' OR checkout IS NULL OR length(checkout)>2048 OR checkout !~ '^https://rzp[.]io/' OR expires IS NULL THEN RETURN jsonb_build_object('error','invalidRequest');END IF;
 PERFORM 1 FROM customers WHERE id=payment.customer_id AND shop_id=payment.shop_id FOR UPDATE;
 UPDATE payments SET provider_link=link_id,checkout_url=checkout,expires_at=expires,status='pending' WHERE id=payment.id RETURNING * INTO payment;
 SELECT COALESCE(SUM(delta),0) INTO due FROM ledger_entries WHERE customer_id=payment.customer_id AND shop_id=payment.shop_id;
 IF payment.amount<>due THEN RETURN jsonb_build_object('error','paymentLinkStale');END IF;
 IF expires<=clock_timestamp() THEN RETURN jsonb_build_object('error','paymentLinkExpired');END IF;
 RETURN jsonb_build_object('payment',to_jsonb(payment));
END $$;

REVOKE ALL ON FUNCTION merchant_reserve_payment(TEXT,TEXT,TEXT,TEXT),merchant_claim_payment(TEXT,TEXT),merchant_attach_payment(TEXT,TEXT,TEXT,TEXT,TIMESTAMPTZ),portal_attach_payment(TEXT,TEXT,TEXT,TEXT,TEXT,TIMESTAMPTZ) FROM PUBLIC;
-- Grant only these functions to jodo_api in operations setup; never grant them
-- to customers directly or grant the API role BYPASSRLS.

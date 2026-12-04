CREATE TABLE payments (id TEXT PRIMARY KEY,shop_id TEXT NOT NULL,customer_id TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>0),request_id TEXT NOT NULL,provider_link TEXT UNIQUE,checkout_url TEXT,provider_payment TEXT UNIQUE,status TEXT NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','creating','pending','successful','failed','reconciliation','refunded')),created_at TEXT NOT NULL,UNIQUE(customer_id,request_id),FOREIGN KEY(customer_id,shop_id) REFERENCES customers(id,shop_id));
CREATE UNIQUE INDEX one_open_customer_payment ON payments(customer_id) WHERE status IN ('reserved','creating','pending');
CREATE TABLE payment_events (id TEXT PRIMARY KEY,provider_payment TEXT NOT NULL,created_at TEXT NOT NULL);
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments FORCE ROW LEVEL SECURITY;
CREATE POLICY shop_scope ON payments USING(EXISTS(SELECT 1 FROM shops WHERE shops.id=payments.shop_id AND shops.owner=current_setting('app.user_id',true))) WITH CHECK(EXISTS(SELECT 1 FROM shops WHERE shops.id=payments.shop_id AND shops.owner=current_setting('app.user_id',true)));
ALTER TABLE payment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_events FORCE ROW LEVEL SECURITY;

-- Narrow privileged functions: migration owner must retain bypass rights; API role must not.
-- Verified phone is supplied only by server-validated Supabase identity, never request JSON.
CREATE FUNCTION portal_snapshot(hash TEXT,mobile TEXT) RETURNS JSONB LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('shop',jsonb_build_object('name',s.name),'customer',jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,'language',c.language,'balance',COALESCE((SELECT SUM(delta) FROM ledger_entries WHERE customer_id=c.id),0)),'entries',COALESCE((SELECT jsonb_agg(to_jsonb(e) ORDER BY created_at DESC,id DESC) FROM ledger_entries e WHERE e.customer_id=c.id AND e.shop_id=c.shop_id),'[]'::jsonb),'payments',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',p.id,'amount',p.amount,'status',p.status,'created_at',p.created_at)) FROM payments p WHERE p.customer_id=c.id),'[]'::jsonb))
 FROM portal_links l JOIN customers c ON c.id=l.customer_id AND c.shop_id=l.shop_id JOIN shops s ON s.id=l.shop_id
 WHERE l.token_hash=hash AND c.phone=mobile AND l.revoked=0 AND l.expires_at>to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
$$;
CREATE FUNCTION portal_dispute(hash TEXT,mobile TEXT,new_id TEXT,details TEXT) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE account JSONB; customer TEXT;
BEGIN account:=portal_snapshot(hash,mobile); IF account IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF; customer:=account->'customer'->>'id'; INSERT INTO disputes(id,shop_id,customer_id,message,created_at) SELECT new_id,c.shop_id,c.id,details,to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') FROM customers c WHERE c.id=customer; END $$;
CREATE FUNCTION portal_reserve_payment(hash TEXT,mobile TEXT,new_id TEXT,request_key TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE account JSONB; cust TEXT; existing payments; due INTEGER;
BEGIN account:=portal_snapshot(hash,mobile);IF account IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF;cust:=account->'customer'->>'id'; PERFORM 1 FROM customers WHERE id=cust FOR UPDATE;
 SELECT * INTO existing FROM payments WHERE customer_id=cust AND request_id=request_key;IF FOUND THEN RETURN to_jsonb(existing);END IF;
 IF EXISTS(SELECT 1 FROM payments WHERE customer_id=cust AND status IN ('reserved','creating','pending')) THEN RETURN NULL; END IF;
 SELECT COALESCE(SUM(delta),0) INTO due FROM ledger_entries WHERE customer_id=cust;IF due<=0 THEN RETURN NULL; END IF;
 INSERT INTO payments(id,shop_id,customer_id,amount,request_id,created_at) SELECT new_id,shop_id,id,due,request_key,to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') FROM customers WHERE id=cust RETURNING * INTO existing;RETURN to_jsonb(existing);
END $$;
CREATE FUNCTION portal_attach_payment(hash TEXT,mobile TEXT,payment_id TEXT,link_id TEXT,checkout TEXT) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE account JSONB;
BEGIN account:=portal_snapshot(hash,mobile);IF account IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF;UPDATE payments SET provider_link=link_id,checkout_url=checkout,status='pending' WHERE id=payment_id AND customer_id=account->'customer'->>'id' AND status='creating';END $$;
CREATE FUNCTION settle_provider_payment(event_id TEXT,payment_id TEXT,link_id TEXT,order_id TEXT,paid INTEGER) RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE payment payments; due BIGINT; timestamp TEXT;
BEGIN
 timestamp:=to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
 SELECT * INTO payment FROM payments WHERE provider_link=link_id FOR UPDATE;
 IF NOT FOUND THEN RETURN 'unmatched';END IF;
 IF EXISTS(SELECT 1 FROM payment_events WHERE id=event_id) OR payment.status='successful' THEN RETURN 'duplicate';END IF;
 INSERT INTO payment_events(id,provider_payment,created_at) VALUES(event_id,payment_id,timestamp);
 IF payment.amount<>paid THEN UPDATE payments SET status='reconciliation' WHERE id=payment.id;RETURN 'amount_mismatch';END IF;
 PERFORM 1 FROM customers WHERE id=payment.customer_id FOR UPDATE;
 SELECT COALESCE(SUM(delta),0) INTO due FROM ledger_entries WHERE customer_id=payment.customer_id;
 IF due<paid THEN UPDATE payments SET status='reconciliation',provider_payment=payment_id WHERE id=payment.id;RETURN 'reconciliation';END IF;
 INSERT INTO ledger_entries(id,shop_id,customer_id,kind,amount,delta,note,created_at,idempotency) VALUES('online-'||payment_id,payment.shop_id,payment.customer_id,'payment',paid,-paid,'Online payment · '||payment_id,timestamp,'provider-'||payment_id);
 UPDATE payments SET status='successful',provider_payment=payment_id WHERE id=payment.id;RETURN 'successful';
END $$;
REVOKE ALL ON FUNCTION portal_snapshot(TEXT,TEXT),portal_dispute(TEXT,TEXT,TEXT,TEXT),portal_reserve_payment(TEXT,TEXT,TEXT,TEXT),portal_attach_payment(TEXT,TEXT,TEXT,TEXT,TEXT),settle_provider_payment(TEXT,TEXT,TEXT,TEXT,INTEGER) FROM PUBLIC;
-- Grant execution of portal functions to jodo_api and settlement only to jodo_webhook in operations setup.
CREATE FUNCTION portal_claim_payment(hash TEXT,mobile TEXT,payment_id TEXT) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE account JSONB; count INTEGER;
BEGIN account:=portal_snapshot(hash,mobile); IF account IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF; UPDATE payments SET status='creating' WHERE id=payment_id AND customer_id=account->'customer'->>'id' AND status='reserved'; GET DIAGNOSTICS count=ROW_COUNT; RETURN count=1; END $$;
REVOKE ALL ON FUNCTION portal_claim_payment(TEXT,TEXT,TEXT) FROM PUBLIC;

CREATE TABLE notifications (id TEXT PRIMARY KEY,shop_id TEXT NOT NULL,customer_id TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('reminder','udhaar','payment')),amount INTEGER NOT NULL CHECK(amount>0),status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','accepted','delivered','read','failed','unknown','cancelled')),provider_id TEXT UNIQUE,idempotency TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(shop_id,idempotency),FOREIGN KEY(customer_id,shop_id) REFERENCES customers(id,shop_id));
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications FORCE ROW LEVEL SECURITY;
CREATE POLICY shop_scope ON notifications USING(EXISTS(SELECT 1 FROM shops WHERE shops.id=notifications.shop_id AND shops.owner=current_setting('app.user_id',true))) WITH CHECK(EXISTS(SELECT 1 FROM shops WHERE shops.id=notifications.shop_id AND shops.owner=current_setting('app.user_id',true)));
CREATE FUNCTION claim_notification() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE record notifications; customer customers; shop shops;
BEGIN SELECT * INTO record FROM notifications WHERE status='pending' ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1; IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO customer FROM customers WHERE id=record.customer_id; IF customer.consent<>1 THEN UPDATE notifications SET status='cancelled' WHERE id=record.id; RETURN NULL; END IF;
 SELECT * INTO shop FROM shops WHERE id=record.shop_id;UPDATE notifications SET status='sending' WHERE id=record.id;
 RETURN jsonb_build_object('id',record.id,'kind',record.kind,'amount',record.amount,'customer',to_jsonb(customer),'shop_name',shop.name);END $$;
CREATE FUNCTION finish_notification(message_id TEXT,state TEXT,provider TEXT) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN IF state NOT IN ('accepted','failed','unknown') THEN RAISE EXCEPTION 'invalid_status';END IF;UPDATE notifications SET status=state,provider_id=provider WHERE id=message_id AND status='sending';END $$;
REVOKE ALL ON FUNCTION claim_notification(),finish_notification(TEXT,TEXT,TEXT) FROM PUBLIC;
CREATE FUNCTION notification_delivery(provider TEXT,state TEXT) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN IF state NOT IN ('delivered','read','failed') THEN RETURN;END IF;
UPDATE notifications SET status=state WHERE provider_id=provider AND ((state='read' AND status IN ('accepted','delivered')) OR (state='delivered' AND status='accepted') OR (state='failed' AND status IN ('accepted','sending')));
END $$;
REVOKE ALL ON FUNCTION notification_delivery(TEXT,TEXT) FROM PUBLIC;

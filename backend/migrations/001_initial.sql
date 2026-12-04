CREATE TABLE shops (id TEXT PRIMARY KEY, owner TEXT NOT NULL UNIQUE, name TEXT NOT NULL, phone TEXT NOT NULL, language TEXT NOT NULL DEFAULT 'en', created_at TEXT NOT NULL);

CREATE TABLE customers (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL REFERENCES shops(id), name TEXT NOT NULL, phone TEXT NOT NULL, language TEXT NOT NULL DEFAULT 'en', consent INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, UNIQUE(shop_id,phone), UNIQUE(id,shop_id));

CREATE TABLE ledger_entries (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL REFERENCES shops(id), customer_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('udhaar','payment','reversal')), amount INTEGER NOT NULL CHECK(amount>0 AND amount<=100000000), delta INTEGER NOT NULL CHECK(delta<>0 AND abs(delta)=amount), note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, idempotency TEXT NOT NULL, reverses TEXT UNIQUE REFERENCES ledger_entries(id), FOREIGN KEY(customer_id,shop_id) REFERENCES customers(id,shop_id), UNIQUE(shop_id,idempotency), CHECK((kind='udhaar' AND delta>0 AND reverses IS NULL) OR (kind='payment' AND delta<0 AND reverses IS NULL) OR (kind='reversal' AND reverses IS NOT NULL)));

CREATE INDEX ledger_customer ON ledger_entries(shop_id,customer_id,created_at);

CREATE TABLE portal_links (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, customer_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, FOREIGN KEY(customer_id,shop_id) REFERENCES customers(id,shop_id));

CREATE TABLE disputes (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, customer_id TEXT NOT NULL, message TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')), created_at TEXT NOT NULL, FOREIGN KEY(customer_id,shop_id) REFERENCES customers(id,shop_id));

CREATE TABLE audit_logs (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, action TEXT NOT NULL, resource_id TEXT NOT NULL, created_at TEXT NOT NULL);

CREATE TABLE request_limits (bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL, window_start INTEGER NOT NULL);

CREATE FUNCTION protect_ledger() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE balance BIGINT;
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'append_only'; END IF;
 -- Serialize all inserts for one customer, including manual and reversed entries.
 PERFORM 1 FROM customers WHERE id=NEW.customer_id AND shop_id=NEW.shop_id FOR UPDATE;
 SELECT COALESCE(SUM(delta),0) INTO balance FROM ledger_entries WHERE customer_id=NEW.customer_id;
 IF balance+NEW.delta<0 THEN RAISE EXCEPTION 'overpayment'; END IF;
 IF NEW.kind='reversal' AND NOT EXISTS(SELECT 1 FROM ledger_entries WHERE id=NEW.reverses AND shop_id=NEW.shop_id AND customer_id=NEW.customer_id AND kind<>'reversal' AND delta=-NEW.delta) THEN RAISE EXCEPTION 'invalid_reversal'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ledger_guard BEFORE INSERT OR UPDATE OR DELETE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION protect_ledger();
CREATE FUNCTION audit_ledger() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO audit_logs(id,shop_id,action,resource_id,created_at) VALUES(NEW.id,NEW.shop_id,NEW.kind,NEW.id,NEW.created_at); RETURN NEW; END $$;
CREATE TRIGGER ledger_audit AFTER INSERT ON ledger_entries FOR EACH ROW EXECUTE FUNCTION audit_ledger();
ALTER TABLE shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE shops FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_shop ON shops USING(owner=current_setting('app.user_id',true)) WITH CHECK(owner=current_setting('app.user_id',true));
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers FORCE ROW LEVEL SECURITY;
CREATE POLICY shop_scope ON customers USING (EXISTS(SELECT 1 FROM shops WHERE shops.id=customers.shop_id AND shops.owner=current_setting('app.user_id',true))) WITH CHECK (EXISTS(SELECT 1 FROM shops WHERE shops.id=customers.shop_id AND shops.owner=current_setting('app.user_id',true)));
ALTER TABLE ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY shop_scope ON ledger_entries USING (EXISTS(SELECT 1 FROM shops WHERE shops.id=ledger_entries.shop_id AND shops.owner=current_setting('app.user_id',true))) WITH CHECK (EXISTS(SELECT 1 FROM shops WHERE shops.id=ledger_entries.shop_id AND shops.owner=current_setting('app.user_id',true)));
ALTER TABLE portal_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_links FORCE ROW LEVEL SECURITY;
CREATE POLICY shop_scope ON portal_links USING (EXISTS(SELECT 1 FROM shops WHERE shops.id=portal_links.shop_id AND shops.owner=current_setting('app.user_id',true))) WITH CHECK (EXISTS(SELECT 1 FROM shops WHERE shops.id=portal_links.shop_id AND shops.owner=current_setting('app.user_id',true)));
ALTER TABLE disputes ENABLE ROW LEVEL SECURITY;
ALTER TABLE disputes FORCE ROW LEVEL SECURITY;
CREATE POLICY shop_scope ON disputes USING (EXISTS(SELECT 1 FROM shops WHERE shops.id=disputes.shop_id AND shops.owner=current_setting('app.user_id',true))) WITH CHECK (EXISTS(SELECT 1 FROM shops WHERE shops.id=disputes.shop_id AND shops.owner=current_setting('app.user_id',true)));
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
CREATE POLICY shop_scope ON audit_logs USING (EXISTS(SELECT 1 FROM shops WHERE shops.id=audit_logs.shop_id AND shops.owner=current_setting('app.user_id',true))) WITH CHECK (EXISTS(SELECT 1 FROM shops WHERE shops.id=audit_logs.shop_id AND shops.owner=current_setting('app.user_id',true)));
ALTER TABLE request_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE request_limits FORCE ROW LEVEL SECURITY;
CREATE POLICY own_limits ON request_limits USING(bucket='api:'||current_setting('app.user_id',true)) WITH CHECK(bucket='api:'||current_setting('app.user_id',true));
-- Customer portal policies are intentionally not enabled until phone verification and scoped-link issuance are reviewed.
-- Never use a superuser or a role with BYPASSRLS for the API.

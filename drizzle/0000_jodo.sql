CREATE TABLE shops (id TEXT PRIMARY KEY, owner TEXT NOT NULL UNIQUE, name TEXT NOT NULL, phone TEXT NOT NULL, language TEXT NOT NULL DEFAULT 'en', created_at TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE customers (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL REFERENCES shops(id), name TEXT NOT NULL, phone TEXT NOT NULL, language TEXT NOT NULL DEFAULT 'en', consent INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, UNIQUE(shop_id,phone), UNIQUE(id,shop_id));
--> statement-breakpoint
CREATE TABLE ledger_entries (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL REFERENCES shops(id), customer_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('udhaar','payment','reversal')), amount INTEGER NOT NULL CHECK(amount>0 AND amount<=100000000), delta INTEGER NOT NULL CHECK(delta<>0 AND abs(delta)=amount), note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, idempotency TEXT NOT NULL, reverses TEXT UNIQUE REFERENCES ledger_entries(id), FOREIGN KEY(customer_id,shop_id) REFERENCES customers(id,shop_id), UNIQUE(shop_id,idempotency), CHECK((kind='udhaar' AND delta>0 AND reverses IS NULL) OR (kind='payment' AND delta<0 AND reverses IS NULL) OR (kind='reversal' AND reverses IS NOT NULL)));
--> statement-breakpoint
CREATE INDEX ledger_customer ON ledger_entries(shop_id,customer_id,created_at);
--> statement-breakpoint
CREATE TRIGGER ledger_immutable_update BEFORE UPDATE ON ledger_entries BEGIN SELECT RAISE(ABORT,'append_only'); END;
--> statement-breakpoint
CREATE TRIGGER ledger_immutable_delete BEFORE DELETE ON ledger_entries BEGIN SELECT RAISE(ABORT,'append_only'); END;
--> statement-breakpoint
CREATE TRIGGER ledger_balance BEFORE INSERT ON ledger_entries WHEN COALESCE((SELECT SUM(delta) FROM ledger_entries WHERE customer_id=NEW.customer_id),0)+NEW.delta<0 BEGIN SELECT RAISE(ABORT,'overpayment'); END;
--> statement-breakpoint
CREATE TRIGGER ledger_reversal BEFORE INSERT ON ledger_entries WHEN NEW.kind='reversal' AND NOT EXISTS(SELECT 1 FROM ledger_entries WHERE id=NEW.reverses AND customer_id=NEW.customer_id AND shop_id=NEW.shop_id AND kind<>'reversal' AND delta=-NEW.delta) BEGIN SELECT RAISE(ABORT,'invalid_reversal'); END;
--> statement-breakpoint
CREATE TABLE portal_links (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, customer_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, FOREIGN KEY(customer_id,shop_id) REFERENCES customers(id,shop_id));
--> statement-breakpoint
CREATE TABLE disputes (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, customer_id TEXT NOT NULL, message TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')), created_at TEXT NOT NULL, FOREIGN KEY(customer_id,shop_id) REFERENCES customers(id,shop_id));
--> statement-breakpoint
CREATE TABLE audit_logs (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, action TEXT NOT NULL, resource_id TEXT NOT NULL, created_at TEXT NOT NULL);
--> statement-breakpoint
CREATE TRIGGER ledger_audit AFTER INSERT ON ledger_entries BEGIN INSERT INTO audit_logs(id,shop_id,action,resource_id,created_at) VALUES(NEW.id,NEW.shop_id,NEW.kind,NEW.id,NEW.created_at); END;
--> statement-breakpoint
CREATE TABLE request_limits (bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL, window_start INTEGER NOT NULL);

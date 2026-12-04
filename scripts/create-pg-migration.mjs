import {readFile,mkdir,writeFile} from 'node:fs/promises';
const sqlite=await readFile('drizzle/0000_jodo.sql','utf8');
const statements=sqlite.split('--> statement-breakpoint').map(s=>s.trim()).filter(s=>s&&!s.startsWith('CREATE TRIGGER'));
let sql=statements.join('\n\n')+`\n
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
`;
for(const table of ['customers','ledger_entries','portal_links','disputes','audit_logs']){sql+=`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;\nALTER TABLE ${table} FORCE ROW LEVEL SECURITY;\nCREATE POLICY shop_scope ON ${table} USING (EXISTS(SELECT 1 FROM shops WHERE shops.id=${table}.shop_id AND shops.owner=current_setting('app.user_id',true))) WITH CHECK (EXISTS(SELECT 1 FROM shops WHERE shops.id=${table}.shop_id AND shops.owner=current_setting('app.user_id',true)));\n`;}
sql+=`ALTER TABLE request_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE request_limits FORCE ROW LEVEL SECURITY;
CREATE POLICY own_limits ON request_limits USING(bucket='api:'||current_setting('app.user_id',true)) WITH CHECK(bucket='api:'||current_setting('app.user_id',true));
-- Customer portal policies are intentionally not enabled until phone verification and scoped-link issuance are reviewed.
-- Never use a superuser or a role with BYPASSRLS for the API.
`;
await mkdir('backend/migrations',{recursive:true});await writeFile('backend/migrations/001_initial.sql',sql);console.log('PostgreSQL migration generated.');

-- Shared history is opt-in per verified customer/shop relationship. Existing
-- customers have no permission rows and contribute nothing to the network.
CREATE TABLE network_permissions (
 customer_id TEXT PRIMARY KEY,
 shop_id TEXT NOT NULL,
 subject_hash TEXT NOT NULL,
 verified_phone TEXT NOT NULL,
 contribute INTEGER NOT NULL DEFAULT 0 CHECK(contribute IN (0,1)),
 can_view INTEGER NOT NULL DEFAULT 0 CHECK(can_view IN (0,1)),
 updated_at TEXT NOT NULL,
 FOREIGN KEY(customer_id,shop_id) REFERENCES customers(id,shop_id)
);
CREATE INDEX network_subject ON network_permissions(subject_hash);
ALTER TABLE network_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE network_permissions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON network_permissions FROM PUBLIC;

CREATE FUNCTION network_permissions_for_portal(hash TEXT,mobile TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE account JSONB; permission network_permissions;
BEGIN
 account:=portal_snapshot(hash,mobile);IF account IS NULL THEN RAISE EXCEPTION 'forbidden';END IF;
 SELECT * INTO permission FROM network_permissions WHERE customer_id=account->'customer'->>'id' AND verified_phone=mobile;
 RETURN jsonb_build_object('contribute',COALESCE(permission.contribute,0)=1,'can_view',COALESCE(permission.can_view,0)=1);
END $$;

CREATE FUNCTION set_network_permissions(hash TEXT,mobile TEXT,subject TEXT,contribute_value BOOLEAN,view_value BOOLEAN) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE account JSONB; customer customers;
BEGIN
 account:=portal_snapshot(hash,mobile);IF account IS NULL OR subject !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'forbidden';END IF;
 SELECT * INTO customer FROM customers WHERE id=account->'customer'->>'id' AND phone=mobile;
 IF NOT FOUND THEN RAISE EXCEPTION 'forbidden';END IF;
 INSERT INTO network_permissions(customer_id,shop_id,subject_hash,verified_phone,contribute,can_view,updated_at)
 VALUES(customer.id,customer.shop_id,subject,mobile,CASE WHEN contribute_value THEN 1 ELSE 0 END,CASE WHEN view_value THEN 1 ELSE 0 END,to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
 ON CONFLICT(customer_id) DO UPDATE SET subject_hash=excluded.subject_hash,verified_phone=excluded.verified_phone,contribute=excluded.contribute,can_view=excluded.can_view,updated_at=excluded.updated_at;
END $$;

-- The application receives minimal numeric records for server-side calculation.
-- This bundle must never be returned to a merchant/browser. Other-shop names,
-- phones and free-text transaction descriptions are deliberately absent.
CREATE FUNCTION network_record_bundle(request_customer TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE customer customers; permission network_permissions; bundles JSONB;
BEGIN
 SELECT c.* INTO customer FROM customers c JOIN shops s ON s.id=c.shop_id WHERE c.id=request_customer AND s.owner=current_setting('app.user_id',true);
 IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO permission FROM network_permissions WHERE customer_id=customer.id AND shop_id=customer.shop_id AND verified_phone=customer.phone AND can_view=1;
 IF NOT FOUND THEN RETURN jsonb_build_object('consent',false,'shops','[]'::jsonb);END IF;
 SELECT COALESCE(jsonb_agg(item),'[]'::jsonb) INTO bundles FROM (
  SELECT jsonb_build_object('shop_id',p.shop_id,'entries',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',e.id,'shop_id',e.shop_id,'customer_id',e.customer_id,'kind',e.kind,'amount',e.amount,'delta',e.delta,'created_at',e.created_at,'reverses',e.reverses,'due_date',e.due_date) ORDER BY e.created_at,e.id) FROM ledger_entries e WHERE e.customer_id=p.customer_id AND e.shop_id=p.shop_id),'[]'::jsonb)) AS item
  FROM network_permissions p JOIN customers c ON c.id=p.customer_id AND c.shop_id=p.shop_id
  WHERE p.subject_hash=permission.subject_hash AND p.contribute=1 AND p.verified_phone=c.phone
 ) contributions;
 RETURN jsonb_build_object('consent',true,'shops',bundles);
END $$;
REVOKE ALL ON FUNCTION network_permissions_for_portal(TEXT,TEXT),set_network_permissions(TEXT,TEXT,TEXT,BOOLEAN,BOOLEAN),network_record_bundle(TEXT) FROM PUBLIC;
-- Grant only these three functions to jodo_api. Do not grant table access.

import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {PGlite} from '@electric-sql/pglite';
test('PostgreSQL migration enforces RLS and append-only financial records',async()=>{
 const pg=new PGlite();try{await pg.exec(readFileSync('backend/migrations/001_initial.sql','utf8'));
 await pg.exec("CREATE ROLE jodo_test; GRANT USAGE ON SCHEMA public TO jodo_test; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO jodo_test; SET ROLE jodo_test;");
 await pg.query("SELECT set_config('app.user_id','alice',false)");
 await pg.query("INSERT INTO shops(id,owner,name,phone,created_at) VALUES('a','alice','A','9000000000','2026-12-04')");
 await pg.query("INSERT INTO customers(id,shop_id,name,phone,created_at) VALUES('c','a','Customer','9000000001','2026-12-04')");
 await pg.query("INSERT INTO ledger_entries(id,shop_id,customer_id,kind,amount,delta,created_at,idempotency) VALUES('l','a','c','udhaar',10000,10000,'2026-12-04','entry-1')");
 await assert.rejects(pg.query("UPDATE ledger_entries SET amount=20000 WHERE id='l'"),/append_only/);
 await assert.rejects(pg.query("DELETE FROM ledger_entries WHERE id='l'"),/append_only/);
 await assert.rejects(pg.query("INSERT INTO ledger_entries(id,shop_id,customer_id,kind,amount,delta,created_at,idempotency) VALUES('p','a','c','payment',10001,-10001,'2026-12-04','entry-2')"),/overpayment/);
 await pg.query("SELECT set_config('app.user_id','bob',false)");
 assert.equal((await pg.query('SELECT * FROM customers')).rows.length,0);assert.equal((await pg.query('SELECT * FROM ledger_entries')).rows.length,0);
 await assert.rejects(pg.query("INSERT INTO customers(id,shop_id,name,phone,created_at) VALUES('stolen','a','X','9000000002','2026-12-04')"),/row-level security/);
 await pg.query("SELECT set_config('app.user_id','alice',false)");assert.equal((await pg.query('SELECT * FROM ledger_entries')).rows.length,1);
 }finally{await pg.close()}
});

import {test} from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFileSync} from 'node:fs';import {hmac,validSignature,verifiedCapturedPayment} from '../backend/payments.ts';
const config={keyId:'test-key',keySecret:'test-secret',webhookSecret:'webhook-test-only'};
const raw=JSON.stringify({event:'payment_link.paid',payload:{payment:{entity:{id:'pay_test123'}},payment_link:{entity:{id:'plink_test123'}}}});
test('webhook HMAC requires exact raw payload and correct key',async()=>{const signature=await hmac(config.webhookSecret,raw);assert.equal(await validSignature(config.webhookSecret,raw,signature),true);assert.equal(await validSignature(config.webhookSecret,raw+' ',signature),false);assert.equal(await validSignature('wrong-secret',raw,signature),false);assert.equal(await validSignature(config.webhookSecret,raw,'garbage'),false)});
test('only server-fetched captured INR payment is accepted',async()=>{const signature=await hmac(config.webhookSecret,raw);const transport=(async()=>new Response(JSON.stringify({id:'pay_test123',amount:10000,status:'captured',currency:'INR'}))) as typeof fetch;assert.equal((await verifiedCapturedPayment(config,raw,signature,transport))!.amount,10000);await assert.rejects(verifiedCapturedPayment(config,raw,'0'.repeat(64),transport),/invalidSignature/);const pending=(async()=>new Response(JSON.stringify({id:'pay_test123',amount:10000,status:'authorized',currency:'INR'}))) as typeof fetch;await assert.rejects(verifiedCapturedPayment(config,raw,signature,pending),/paymentPending/)});
test('customer phone scope, payment settlement and webhook duplicates in PostgreSQL',async()=>{
 const pg=new PGlite();try{
 await pg.exec(readFileSync('backend/migrations/001_initial.sql','utf8'));await pg.exec(readFileSync('backend/migrations/002_portal_payments.sql','utf8'));
 await pg.exec("INSERT INTO shops(id,owner,name,phone,created_at) VALUES('s','alice','Test','9000000000','2026-12-04'); INSERT INTO customers(id,shop_id,name,phone,created_at) VALUES('c','s','Customer','9000000001','2026-12-04'); INSERT INTO ledger_entries(id,shop_id,customer_id,kind,amount,delta,created_at,idempotency) VALUES('d','s','c','udhaar',10000,10000,'2026-12-04','test-debt'); INSERT INTO portal_links(id,shop_id,customer_id,token_hash,expires_at) VALUES('l','s','c','hash','2099-01-01T00:00:00.000Z');");
 const snapshot=async(mobile:string)=>(await pg.query<{data:any}>('SELECT portal_snapshot($1,$2) AS data',['hash',mobile])).rows[0].data;
 assert.equal(await snapshot('9000000002'),null);assert.equal((await snapshot('9000000001')).customer.balance,10000);
 const reserve=async(key:string,id:string)=>(await pg.query<{data:any}>('SELECT portal_reserve_payment($1,$2,$3,$4) AS data',['hash','9000000001',id,key])).rows[0].data;
 assert.equal((await reserve('request-key','p')).amount,10000);assert.equal(await reserve('another-key','p2'),null);
 assert.equal((await pg.query<{ok:boolean}>('SELECT portal_claim_payment($1,$2,$3) AS ok',['hash','9000000001','p'])).rows[0].ok,true);
 assert.equal((await pg.query<{ok:boolean}>('SELECT portal_claim_payment($1,$2,$3) AS ok',['hash','9000000001','p'])).rows[0].ok,false);
 await pg.query('SELECT portal_attach_payment($1,$2,$3,$4,$5)',['hash','9000000001','p','plink_test123','https://rzp.io/test']);
 const settle=async(event:string)=>(await pg.query<{data:string}>('SELECT settle_provider_payment($1,$2,$3,$4,$5) AS data',[event,'pay_test123','plink_test123',null,10000])).rows[0].data;
 assert.equal(await settle('event1'),'successful');assert.equal(await settle('event1'),'duplicate');assert.equal(await settle('event2'),'duplicate');assert.equal((await snapshot('9000000001')).customer.balance,0);
 assert.equal((await pg.query<{n:number}>('SELECT COUNT(*)::INTEGER AS n FROM ledger_entries')).rows[0].n,2);
 await pg.exec("UPDATE portal_links SET revoked=1 WHERE id='l'");assert.equal(await snapshot('9000000001'),null);
 }finally{await pg.close()}
});
test('received online amount exceeding remaining debt is held for reconciliation',async()=>{const pg=new PGlite();try{
 await pg.exec(readFileSync('backend/migrations/001_initial.sql','utf8'));await pg.exec(readFileSync('backend/migrations/002_portal_payments.sql','utf8'));
 await pg.exec("INSERT INTO shops(id,owner,name,phone,created_at) VALUES('s','alice','Test','9000000000','2026-12-04'); INSERT INTO customers(id,shop_id,name,phone,created_at) VALUES('c','s','C','9000000001','2026-12-04'); INSERT INTO ledger_entries(id,shop_id,customer_id,kind,amount,delta,created_at,idempotency) VALUES('d','s','c','udhaar',5000,5000,'2026-12-04','debt'); INSERT INTO payments(id,shop_id,customer_id,amount,request_id,provider_link,status,created_at) VALUES('p','s','c',10000,'request','plink_x','pending','2026-12-04');");
 const result=await pg.query<{result:string}>("SELECT settle_provider_payment('event','pay_x','plink_x',NULL,10000) AS result");assert.equal(result.rows[0].result,'reconciliation');assert.equal((await pg.query<{n:number}>('SELECT COUNT(*)::INTEGER AS n FROM ledger_entries')).rows[0].n,1);
 }finally{await pg.close()}});

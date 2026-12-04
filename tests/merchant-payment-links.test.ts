import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import type {PoolClient} from 'pg';
import {merchantPaymentLinkRequest,portalRequest} from '../backend/payments.ts';
import {digest,handleApi,type Database} from '../backend/api.ts';

const config={keyId:'test-key',keySecret:'test-secret',webhookSecret:'test-webhook'};
const key='request-merchant-0001';
function request(values:Record<string,unknown>={customer_id:'c',request_id:key}){return new Request('http://localhost/api/payment-links',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer verified-test'},body:JSON.stringify(values)})}
function provider(onCall?:(payload:any)=>Promise<void>){return (async(_url:any,options:any)=>{const payload=JSON.parse(options.body);await onCall?.(payload);return new Response(JSON.stringify({...payload,id:'plink_merchant123',short_url:'https://rzp.io/i/merchant123'}))}) as typeof fetch}
async function fixture(){
 const pg=new PGlite();
 for(const name of ['001_initial','002_portal_payments','006_merchant_payment_links'])await pg.exec(readFileSync('backend/migrations/'+name+'.sql','utf8'));
 await pg.exec("INSERT INTO shops(id,owner,name,phone,created_at) VALUES('s','alice','Alice shop','9000000000','2026-12-04'),('other','bob','Bob shop','9000000002','2026-12-04'); INSERT INTO customers(id,shop_id,name,phone,created_at) VALUES('c','s','Alice customer','9000000001','2026-12-04'),('empty','s','No due','9000000003','2026-12-04'),('foreign','other','Bob customer','9000000004','2026-12-04'); INSERT INTO ledger_entries(id,shop_id,customer_id,kind,amount,delta,created_at,idempotency) VALUES('debt','s','c','udhaar',10000,10000,'2026-12-04','debt-1'),('foreign-debt','other','foreign','udhaar',5000,5000,'2026-12-04','debt-2');");
 return {pg,client:pg as unknown as PoolClient};
}
async function repay(pg:PGlite){await pg.exec("INSERT INTO ledger_entries(id,shop_id,customer_id,kind,amount,delta,created_at,idempotency) VALUES('manual','s','c','payment',1000,-1000,'2026-12-04','manual-payment')")}

test('merchant input rejects invalid JSON, excessive bodies, and cross-origin cookie-only requests before database access',async()=>{
 const client={query(){throw new Error('invalid input reached database')}} as unknown as PoolClient;
 for(const [body,status] of [['null',400],['{',400],[JSON.stringify({customer_id:'c',request_id:'short'}),400],[' '.repeat(16385),413]] as const){
  const response=await merchantPaymentLinkRequest(new Request('http://localhost/api/payment-links',{method:'POST',headers:{'content-type':'application/json'},body}),client,'alice',config);assert.equal(response.status,status);assert.deepEqual(await response.json(),{error:'invalidRequest'});
 }
 const cross=await merchantPaymentLinkRequest(new Request('http://localhost/api/payment-links',{method:'POST',headers:{'content-type':'application/json',origin:'https://other.example'},body:JSON.stringify({customer_id:'c',request_id:key})}),client,'alice',config);assert.equal(cross.status,403);assert.deepEqual(await cross.json(),{error:'forbidden'});
});

test('merchant links use server balance and one persisted link across repeated and new request IDs',async()=>{
 const {pg,client}=await fixture();try{
  let calls=0;const transport=provider(async payload=>{calls++;assert.equal(payload.amount,10000);assert.equal(payload.currency,'INR');assert.equal(payload.accept_partial,false);assert.deepEqual(payload.customer,{name:'Alice customer',contact:'+919000000001'});assert.deepEqual(payload.notify,{sms:false,email:false});assert.equal(payload.reminder_enable,false);assert.ok(payload.expire_by>=Math.floor(Date.now()/1000)+3590)});
  const first=await merchantPaymentLinkRequest(request({customer_id:'c',request_id:key,amount:1,shop_id:'other'}),client,'alice',config,transport);assert.equal(first.status,200);const result=await first.json();
  assert.equal(result.amount,10000);assert.equal(result.status,'pending');assert.equal(result.url,'https://rzp.io/i/merchant123');assert.ok(Date.parse(result.expires_at)>Date.now());
  for(const request_id of [key,'request-merchant-0002']){const retry=await merchantPaymentLinkRequest(request({customer_id:'c',request_id}),client,'alice',config,transport);assert.equal(retry.status,200);assert.deepEqual(await retry.json(),result)}
  assert.equal(calls,1);assert.equal((await pg.query<{n:number}>('SELECT COUNT(*)::INTEGER AS n FROM payments')).rows[0].n,1);
 }finally{await pg.close()}
});

test('merchant owner checks cover reserve, claim, and attach without leaking another shop customer',async()=>{
 const {pg,client}=await fixture();try{
  let calls=0;const transport=provider(async()=>{calls++});
  const foreign=await merchantPaymentLinkRequest(request({customer_id:'foreign',request_id:key}),client,'alice',config,transport);assert.equal(foreign.status,404);assert.deepEqual(await foreign.json(),{error:'notFound'});assert.equal(calls,0);
  await pg.query('SELECT merchant_reserve_payment($1,$2,$3,$4)',['alice','c','reserved-owner',key]);
  const claim=await pg.query<{data:any}>('SELECT merchant_claim_payment($1,$2) AS data',['bob','reserved-owner']);assert.equal(claim.rows[0].data.error,'notFound');
  const attach=await pg.query<{data:any}>('SELECT merchant_attach_payment($1,$2,$3,$4,$5) AS data',['bob','reserved-owner','plink_bad','https://rzp.io/i/bad',new Date(Date.now()+3600000).toISOString()]);assert.equal(attach.rows[0].data.error,'notFound');
  assert.equal((await pg.query<{status:string}>("SELECT status FROM payments WHERE id='reserved-owner'")).rows[0].status,'reserved');
 }finally{await pg.close()}
});

test('zero due creates no payment and disabled providers do not touch the database',async()=>{
 const {pg,client}=await fixture();try{
  const response=await merchantPaymentLinkRequest(request({customer_id:'empty',request_id:key}),client,'alice',config,provider());assert.equal(response.status,409);assert.deepEqual(await response.json(),{error:'noOutstandingBalance'});assert.equal((await pg.query<{n:number}>('SELECT COUNT(*)::INTEGER AS n FROM payments')).rows[0].n,0);
  const unavailable={query(){throw new Error('database must not be called')}} as unknown as PoolClient;
  const disabled=await merchantPaymentLinkRequest(request(),unavailable,'alice',null);assert.equal(disabled.status,503);assert.deepEqual(await disabled.json(),{error:'providerNotConfigured'});
  const unsigned=await merchantPaymentLinkRequest(request(),unavailable,null,config);assert.equal(unsigned.status,401);
  const previewDb={async run(){},async one(sql:string){return sql.includes('request_limits')?{hits:1}:sql.includes('shops')?{id:'s'}:{id:'c'}}} as unknown as Database;
  const preview=await handleApi(request(),previewDb,'alice');assert.equal(preview.status,503);assert.deepEqual(await preview.json(),{error:'providerNotConfigured'});
 }finally{await pg.close()}
});

test('concurrent requests and retries after provider timeout never create a second provider link',async()=>{
 const {pg,client}=await fixture();try{
  let calls=0,started!:()=>void,release!:()=>void;const entered=new Promise<void>(resolve=>{started=resolve});const blocked=new Promise<void>(resolve=>{release=resolve});
  const timeout=(async()=>{calls++;started();await blocked;throw new DOMException('Provider outcome unknown','TimeoutError')}) as typeof fetch;
  const first=merchantPaymentLinkRequest(request(),client,'alice',config,timeout);await entered;
  const concurrent=await merchantPaymentLinkRequest(request({customer_id:'c',request_id:'request-merchant-0002'}),client,'alice',config,timeout);assert.equal(concurrent.status,409);assert.deepEqual(await concurrent.json(),{error:'paymentPending'});
  release();assert.equal((await first).status,502);
  const retry=await merchantPaymentLinkRequest(request(),client,'alice',config,timeout);assert.equal(retry.status,409);assert.equal(calls,1);
  assert.equal((await pg.query<{status:string}>('SELECT status FROM payments')).rows[0].status,'creating');
 }finally{await pg.close()}
});

test('stale and expired pending links are not shared or silently replaced',async()=>{
 const {pg,client}=await fixture();try{
  let calls=0;const transport=provider(async()=>{calls++});assert.equal((await merchantPaymentLinkRequest(request(),client,'alice',config,transport)).status,200);
  await pg.exec("UPDATE payments SET expires_at=now()-interval '1 second'");
  const expired=await merchantPaymentLinkRequest(request(),client,'alice',config,transport);assert.equal(expired.status,409);assert.deepEqual(await expired.json(),{error:'paymentLinkExpired'});
  await pg.exec("UPDATE payments SET expires_at=now()+interval '1 hour'");await repay(pg);
  const stale=await merchantPaymentLinkRequest(request({customer_id:'c',request_id:'request-merchant-0002'}),client,'alice',config,transport);assert.equal(stale.status,409);assert.deepEqual(await stale.json(),{error:'paymentLinkStale'});assert.equal(calls,1);
 }finally{await pg.close()}
});

test('claim rechecks balance and attachment retains provider correlation when balance changes during HTTP',async()=>{
 const {pg,client}=await fixture();try{
  await pg.query('SELECT merchant_reserve_payment($1,$2,$3,$4)',['alice','c','p-before-claim',key]);await repay(pg);
  const changed=await pg.query<{data:any}>('SELECT merchant_claim_payment($1,$2) AS data',['alice','p-before-claim']);assert.equal(changed.rows[0].data.error,'paymentLinkStale');
  assert.equal((await pg.query<{status:string}>("SELECT status FROM payments WHERE id='p-before-claim'")).rows[0].status,'reserved');
 }finally{await pg.close()}
 const next=await fixture();try{
  const response=await merchantPaymentLinkRequest(request(),next.client,'alice',config,provider(async()=>repay(next.pg)));assert.equal(response.status,409);assert.deepEqual(await response.json(),{error:'paymentLinkStale'});
  const payment=(await next.pg.query<{provider_link:string;status:string}>('SELECT provider_link,status FROM payments')).rows[0];assert.deepEqual(payment,{provider_link:'plink_merchant123',status:'pending'});
  const settled=await next.pg.query<{result:string}>("SELECT settle_provider_payment('late-event','pay_late','plink_merchant123',NULL,10000) AS result");assert.equal(settled.rows[0].result,'reconciliation');
  assert.equal((await next.pg.query<{due:number}>('SELECT SUM(delta)::INTEGER AS due FROM ledger_entries WHERE customer_id=$1',['c'])).rows[0].due,9000);
 }finally{await next.pg.close()}
});

test('successful links are not reused and portal reuse observes merchant expiry and balance',async()=>{
 const {pg,client}=await fixture();try{
  const result=await merchantPaymentLinkRequest(request(),client,'alice',config,provider());assert.equal(result.status,200);
  const token='a'.repeat(64);await pg.query("INSERT INTO portal_links(id,shop_id,customer_id,token_hash,expires_at) VALUES('portal','s','c',$1,'2099-01-01T00:00:00.000Z')",[await digest(token)]);
  const portal=()=>portalRequest(new Request('http://localhost/api/portal/payments',{method:'POST',headers:{'content-type':'application/json','x-portal-token':token},body:JSON.stringify({request_id:key})}),client,'9000000001',config);
  const eligible=await portal();assert.equal(eligible.status,200);assert.deepEqual(await eligible.json(),{url:'https://rzp.io/i/merchant123'});
  await pg.exec("UPDATE payments SET expires_at=NULL");const unknown=await portal();assert.equal(unknown.status,409);assert.deepEqual(await unknown.json(),{error:'paymentLinkExpired'});
  await pg.exec("UPDATE payments SET expires_at=now()+interval '1 hour'");await pg.query("SELECT settle_provider_payment('paid','pay_done','plink_merchant123',NULL,10000)");
  const complete=await merchantPaymentLinkRequest(request(),client,'alice',config,provider());assert.equal(complete.status,409);assert.deepEqual(await complete.json(),{error:'paymentPending'});
  const portalComplete=await portal();assert.equal(portalComplete.status,409);assert.deepEqual(await portalComplete.json(),{error:'paymentPending'});
 }finally{await pg.close()}
});

test('invalid provider URLs and attachment failures preserve a single ambiguous attempt',async()=>{
 const {pg,client}=await fixture();try{
  let calls=0;const unsafe=(async(_url:any,options:any)=>{calls++;return new Response(JSON.stringify({...JSON.parse(options.body),id:'plink_unsafe',short_url:'https://rzp.io.evil.example/pay'}))}) as typeof fetch;
  const first=await merchantPaymentLinkRequest(request(),client,'alice',config,unsafe);assert.equal(first.status,502);assert.deepEqual(await first.json(),{error:'paymentProviderError'});
  assert.equal((await merchantPaymentLinkRequest(request(),client,'alice',config,unsafe)).status,409);assert.equal(calls,1);
 }finally{await pg.close()}
 const next=await fixture();try{
  let calls=0;const failure={async query(sql:string,args:any[]){if(sql.includes('merchant_attach_payment'))throw new Error('database disconnected');return next.pg.query(sql,args)}} as unknown as PoolClient;
  assert.equal((await merchantPaymentLinkRequest(request(),failure,'alice',config,provider(async()=>{calls++}))).status,500);
  assert.equal((await merchantPaymentLinkRequest(request(),next.client,'alice',config,provider(async()=>{calls++}))).status,409);assert.equal(calls,1);
 }finally{await next.pg.close()}
});

test('restricted API role can execute narrow owner-checked functions but has no table or PUBLIC function access',async()=>{
 const {pg}=await fixture();try{
  await pg.exec('CREATE ROLE merchant_api_test;GRANT USAGE ON SCHEMA public TO merchant_api_test');
  for(const signature of ['merchant_reserve_payment(text,text,text,text)','merchant_claim_payment(text,text)','merchant_attach_payment(text,text,text,text,timestamp with time zone)','portal_attach_payment(text,text,text,text,text,timestamp with time zone)']){
   const result=await pg.query<{allowed:boolean}>('SELECT has_function_privilege($1,$2,$3) AS allowed',['merchant_api_test',signature,'EXECUTE']);assert.equal(result.rows[0].allowed,false);
  }
  await pg.exec('GRANT EXECUTE ON FUNCTION merchant_reserve_payment(TEXT,TEXT,TEXT,TEXT),merchant_claim_payment(TEXT,TEXT),merchant_attach_payment(TEXT,TEXT,TEXT,TEXT,TIMESTAMPTZ) TO merchant_api_test;SET ROLE merchant_api_test');
  const reserve=await pg.query<{data:any}>('SELECT merchant_reserve_payment($1,$2,$3,$4) AS data',['alice','c','narrow-payment',key]);assert.equal(reserve.rows[0].data.payment.amount,10000);
  const foreign=await pg.query<{data:any}>('SELECT merchant_reserve_payment($1,$2,$3,$4) AS data',['bob','c','forbidden-payment',key]);assert.equal(foreign.rows[0].data.error,'notFound');
  const claim=await pg.query<{data:any}>('SELECT merchant_claim_payment($1,$2) AS data',['alice','narrow-payment']);assert.equal(claim.rows[0].data.payment.status,'creating');
  const attach=await pg.query<{data:any}>('SELECT merchant_attach_payment($1,$2,$3,$4,$5) AS data',['alice','narrow-payment','plink_narrow','https://rzp.io/i/narrow',new Date(Date.now()+3600000).toISOString()]);assert.equal(attach.rows[0].data.payment.status,'pending');
  await assert.rejects(pg.query('SELECT * FROM payments'),/permission denied/);
 }finally{await pg.close()}
});

test('portal-created links store provider expiry and cannot be reused after a balance change',async()=>{
 const {pg,client}=await fixture();try{
  const token='b'.repeat(64);await pg.query("INSERT INTO portal_links(id,shop_id,customer_id,token_hash,expires_at) VALUES('portal','s','c',$1,'2099-01-01T00:00:00.000Z')",[await digest(token)]);
  let calls=0;const transport=provider(async()=>{calls++});
  const portal=()=>portalRequest(new Request('http://localhost/api/portal/payments',{method:'POST',headers:{'content-type':'application/json','x-portal-token':token},body:JSON.stringify({request_id:key})}),client,'9000000001',config,null,transport);
  const first=await portal();assert.equal(first.status,200);assert.deepEqual(await first.json(),{url:'https://rzp.io/i/merchant123'});
  const payment=(await pg.query<{expires_at:Date;status:string}>('SELECT expires_at,status FROM payments')).rows[0];assert.equal(payment.status,'pending');assert.ok(new Date(payment.expires_at).getTime()>Date.now());
  assert.equal((await portal()).status,200);assert.equal(calls,1);await repay(pg);
  const stale=await portal();assert.equal(stale.status,409);assert.deepEqual(await stale.json(),{error:'paymentLinkStale'});assert.equal(calls,1);
 }finally{await pg.close()}
});

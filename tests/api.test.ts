import {test} from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {readFileSync} from 'node:fs';
import {handleApi,type Database} from '../backend/api.ts';import {dueDateAfter} from '../shared/dues.ts';
function fixture(){const sqlite=new DatabaseSync(':memory:');sqlite.exec('PRAGMA foreign_keys=ON;');sqlite.exec(readFileSync('drizzle/0000_jodo.sql','utf8').replaceAll('--> statement-breakpoint',''));sqlite.exec(readFileSync('drizzle/0002_due_dates.sql','utf8'));const db:Database={async all(sql,args=[]){return sqlite.prepare(sql).all(...args as any[]) as any},async one(sql,args=[]){return sqlite.prepare(sql).get(...args as any[]) as any||null},async run(sql,args=[]){sqlite.prepare(sql).run(...args as any[])}};const call=async(path:string,body?:any,owner:string|null='alice',method='POST',extra:Record<string,string>={})=>{const response=await handleApi(new Request('https://jodo.test/api/'+path,{method:body===undefined?'GET':method,headers:{'Content-Type':'application/json',...extra},body:body===undefined?undefined:JSON.stringify(body)}),db,owner);return {status:response.status,body:await response.json() as any}};return {db,sqlite,call}}
async function shop(call:any,owner='alice'){assert.equal((await call('shop',{name:'Test shop',phone:'9000000000',language:'en'},owner)).status,200)}
async function customer(call:any,owner='alice'){const c=await call('customers',{name:'Test Customer',phone:'9000000001',language:'hi'},owner);assert.equal(c.status,201);return c.body.id}
test('unauthenticated requests cannot access shop data',async()=>{const {call}=fixture();assert.equal((await call('state',undefined,null)).status,401)});
test('shop creation, customer details and due persist in database',async()=>{const {call}=fixture();await shop(call);const id=await customer(call);await call('entries',{kind:'udhaar',amount:'1250.50',customer_id:id,idempotency:'test-debt-00000001',note:'Groceries'});await call('entries',{kind:'payment',amount:'250.50',customer_id:id,idempotency:'test-paid-00000001'});const s=await call('state');assert.equal(s.body.customers[0].name,'Test Customer');assert.equal(s.body.customers[0].phone,'9000000001');assert.equal(s.body.customers[0].balance,100000);assert.equal(s.body.entries.length,2)});
test('same request is idempotent; changed payload cannot reuse its key',async()=>{const {call}=fixture();await shop(call);const id=await customer(call);const entry={kind:'udhaar',amount:'100',customer_id:id,idempotency:'test-debt-00000002',note:'Test'};assert.equal((await call('entries',entry)).status,201);assert.equal((await call('entries',entry)).status,200);assert.equal((await call('entries',{...entry,amount:'200'})).status,409);assert.equal((await call('state')).body.entries.length,1)});
test('financial entries cannot be overwritten or deleted, including directly',async()=>{const {call,sqlite}=fixture();await shop(call);const id=await customer(call);await call('entries',{kind:'udhaar',amount:'100',customer_id:id,idempotency:'test-debt-00000003'});assert.throws(()=>sqlite.exec('UPDATE ledger_entries SET amount=200'),/append_only/);assert.throws(()=>sqlite.exec('DELETE FROM ledger_entries'),/append_only/);assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM audit_logs').get()!.n,1)});
test('overpayment rejected; reversal appends a linked opposite entry',async()=>{const {call}=fixture();await shop(call);const id=await customer(call);const debt=await call('entries',{kind:'udhaar',amount:'100',customer_id:id,idempotency:'test-debt-00000004'});assert.equal((await call('entries',{kind:'payment',amount:'101',customer_id:id,idempotency:'test-paid-00000004'})).body.error,'overpayment');assert.equal((await call('entries',{kind:'reversal',customer_id:id,reverses:debt.body.id,idempotency:'test-reverse-00004'})).status,201);assert.equal((await call('state')).body.customers[0].balance,0);assert.equal((await call('state')).body.entries.length,2);assert.equal((await call('entries',{kind:'reversal',customer_id:id,reverses:debt.body.id,idempotency:'test-reverse-00005'})).status,400)});
test('two shopkeepers cannot see or write each other’s records',async()=>{const {call}=fixture();await shop(call);const id=await customer(call);await shop(call,'bob');assert.equal((await call('state',undefined,'bob')).body.customers.length,0);assert.equal((await call('entries',{kind:'udhaar',amount:'100',customer_id:id,idempotency:'test-cross-shop-01'},'bob')).status,404);assert.equal((await call('customers',{id,name:'Stolen',phone:'9000000002'},'bob','PUT')).status,404)});
test('cross-shop database foreign key prevents forged direct ledger writes',async()=>{const {call,sqlite}=fixture();await shop(call);const id=await customer(call);await shop(call,'bob');const bob=sqlite.prepare("SELECT id FROM shops WHERE owner='bob'").get()!;assert.throws(()=>sqlite.prepare("INSERT INTO ledger_entries(id,shop_id,customer_id,kind,amount,delta,note,created_at,idempotency) VALUES('x',?,?,'udhaar',100,100,'','now','test-cross-shop-02')").run(bob.id,id),/FOREIGN KEY/)});
test('unsupported providers and unconfigured customer sharing fail closed',async()=>{const {call}=fixture();await shop(call);const id=await customer(call);assert.equal((await call('payments',{})).status,503);assert.equal((await call('reminders',{})).status,503);assert.equal((await call('portal-links',{customer_id:id})).body.error,'portalNotConfigured');assert.equal((await call('portal',undefined,null,'GET',{'x-portal-token':'x'.repeat(64)})).body.error,'verifyPhone')});

test('direct payment links stay disabled in D1/QA and do not expose another shop customer',async()=>{
 const {call,sqlite}=fixture();try{
 await shop(call);const id=await customer(call);await shop(call,'bob');
 const body={customer_id:id,request_id:'payment-link-qa-0001'};
 assert.equal((await call('payment-links',body,null)).status,401);
 assert.equal((await call('payment-links',body,'bob')).status,404);
 const disabled=await call('payment-links',body);assert.equal(disabled.status,503);assert.equal(disabled.body.error,'providerNotConfigured');
 assert.equal((await call('state')).body.integrations.payments,false);
 assert.equal((await call('state')).body.entries.length,0);
 }finally{sqlite.close()}
});
test('cross-origin cookie-only writes rejected',async()=>{const {call}=fixture();assert.equal((await call('shop',{name:'Test',phone:'9000000000'},'alice','POST',{origin:'https://evil.test'})).status,403)});
test('customer names and mobile numbers are validated on the server',async()=>{const {call}=fixture();await shop(call);assert.equal((await call('customers',{name:'',phone:'9000000001'})).status,400);assert.equal((await call('customers',{name:'Someone',phone:'123'})).body.error,'phoneInvalid');await customer(call);assert.equal((await call('customers',{name:'Again',phone:'9000000001'})).body.error,'duplicate')});
test('udhaar deadlines persist, remain immutable and participate in request idempotency',async()=>{
 const {call,sqlite}=fixture();await shop(call);const id=await customer(call);const due=dueDateAfter(30);
 const body={kind:'udhaar',amount:'100',customer_id:id,idempotency:'test-deadline-0001',due_date:due};
 assert.equal((await call('entries',body)).status,201);assert.equal((await call('entries',body)).status,200);
 const state=await call('state');assert.equal(state.body.entries[0].due_date,due);assert.equal(state.body.customers[0].balance,10000);
 assert.equal((await call('entries',{...body,due_date:dueDateAfter(31)})).status,409);
 assert.equal((await call('entries',{...body,due_date:null})).status,409);
 assert.throws(()=>sqlite.exec("UPDATE ledger_entries SET due_date='2099-12-31'"),/append_only/);
});
test('legacy omitted deadline stays null; invalid and past dates are rejected',async()=>{
 const {call}=fixture();await shop(call);const id=await customer(call);
 assert.equal((await call('entries',{kind:'udhaar',amount:'100',customer_id:id,idempotency:'test-undated-00001'})).status,201);
 assert.equal((await call('state')).body.entries[0].due_date,null);
 for(const due_date of ['2099-02-30','2099-13-01','2099-2-01','',123])assert.equal((await call('entries',{kind:'udhaar',amount:'100',customer_id:id,idempotency:'test-bad-date-0001',due_date})).body.error,'dueDateInvalid');
 assert.equal((await call('entries',{kind:'udhaar',amount:'100',customer_id:id,idempotency:'test-past-date-001',due_date:'2000-01-01'})).body.error,'dueDatePast');
 const debt=(await call('state')).body.entries[0];
 assert.equal((await call('entries',{kind:'payment',amount:'1',customer_id:id,idempotency:'test-pay-date-0001',due_date:dueDateAfter(30)})).status,400);
 assert.equal((await call('entries',{kind:'reversal',customer_id:id,reverses:debt.id,idempotency:'test-rev-date-0001',due_date:dueDateAfter(30)})).status,400);
});
test('retry of a dated original succeeds even after its deadline has passed',async()=>{
 const {call,sqlite}=fixture();await shop(call);const id=await customer(call);const shopId=(await call('state')).body.shop.id;
 sqlite.prepare('INSERT INTO ledger_entries(id,shop_id,customer_id,kind,amount,delta,note,created_at,idempotency,due_date) VALUES(?,?,?,?,?,?,?,?,?,?)').run('historical',shopId,id,'udhaar',10000,10000,'','1999-12-01T00:00:00.000Z','test-old-request-001','2000-01-01');
 const response=await call('entries',{kind:'udhaar',amount:'100',customer_id:id,idempotency:'test-old-request-001',due_date:'2000-01-01'});
 assert.equal(response.status,200);assert.equal(response.body.id,'historical');assert.equal((await call('state')).body.entries.length,1);
});

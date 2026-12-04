import {test} from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFileSync} from 'node:fs';
import {networkSubjectHash,networkScoreForCustomer,aggregateNetworkScore} from '../backend/network-score.ts';
const secret='test-only-network-identity-secret-32characters';
test('network identity normalizes phones and requires a server secret',async()=>{assert.equal(await networkSubjectHash('+91 90000 00001',secret),await networkSubjectHash('9000000001',secret));assert.notEqual(await networkSubjectHash('9000000001',secret),await networkSubjectHash('9000000002',secret));await assert.rejects(networkSubjectHash('9000000001','short'))});
test('shared score requires approved contributions across shops; opt-out and phone edits remove contributions',async()=>{
 const pg=new PGlite();try{
  for(const migration of ['001_initial','002_portal_payments','004_due_dates','005_network_score'])await pg.exec(readFileSync('backend/migrations/'+migration+'.sql','utf8'));
  await pg.exec(`INSERT INTO shops(id,owner,name,phone,created_at) VALUES('s1','alice','Shop One','9000000000','2026-01-01'),('s2','bob','Secret Other Shop','9000000000','2026-01-01');
   INSERT INTO customers(id,shop_id,name,phone,created_at) VALUES('c1','s1','Customer','9000000001','2026-01-01'),('c2','s2','Secret Other Name','9000000001','2026-01-01');
   INSERT INTO portal_links(id,shop_id,customer_id,token_hash,expires_at) VALUES('l1','s1','c1','token1','2099-01-01T00:00:00.000Z'),('l2','s2','c2','token2','2099-01-01T00:00:00.000Z');
   INSERT INTO ledger_entries(id,shop_id,customer_id,kind,amount,delta,note,created_at,idempotency,due_date) VALUES('d1','s1','c1','udhaar',10000,10000,'private item1','2026-01-01T00:00:00.000Z','one','2026-02-01'),('d2','s1','c1','udhaar',10000,10000,'private item2','2026-01-02T00:00:00.000Z','two','2026-02-01'),('p1','s1','c1','payment',20000,-20000,'private payment','2026-01-20T00:00:00.000Z','paid',NULL),('d3','s2','c2','udhaar',10000,10000,'secret purchased items','2026-01-01T00:00:00.000Z','three','2026-02-01');`);
  const client={query:async(sql:string,args:any[]=[])=>pg.query(sql,args)};
  const permission=async(token:string,contribute:boolean,view:boolean)=>pg.query('SELECT set_network_permissions($1,$2,$3,$4,$5)',[token,'9000000001',await networkSubjectHash('9000000001',secret),contribute,view]);
  await pg.query("SELECT set_config('app.user_id','alice',false)");
  assert.equal((await networkScoreForCustomer(client,'c1',null)).status,'not_configured');
  const config={enabled:true,identitySecret:secret};
  assert.equal((await networkScoreForCustomer(client,'c1',config)).status,'consent_required');
  await permission('token1',true,true);assert.equal((await networkScoreForCustomer(client,'c1',config)).status,'insufficient_history');
  await assert.rejects(pg.query("SELECT set_network_permissions('token2','9000000002',$1,true,true)",[await networkSubjectHash('9000000002',secret)]),/forbidden/);
  await permission('token2',true,false);const score=await networkScoreForCustomer(client,'c1',config);
  assert.equal(score.status,'available');assert.equal(score.contributingShops,2);assert.equal(score.assessedEntries,3);assert.equal(score.score,700);
  assert.deepEqual(Object.keys(score).sort(),['asOf','assessedEntries','band','contributingShops','score','source','status'].sort());
  const bundle=(await pg.query<{data:any}>("SELECT network_record_bundle('c1') AS data")).rows[0].data;assert(!JSON.stringify(bundle).includes('secret purchased'));assert(!JSON.stringify(bundle).includes('Secret Other Name'));assert(!JSON.stringify(bundle).includes('9000000001'));
  await pg.query("SELECT set_config('app.user_id','bob',false)");assert.equal((await networkScoreForCustomer(client,'c1',config)).status,'consent_required');assert.equal((await networkScoreForCustomer(client,'c2',config)).status,'consent_required');
  await pg.query("SELECT set_config('app.user_id','alice',false)");await permission('token2',false,false);assert.equal((await networkScoreForCustomer(client,'c1',config)).status,'insufficient_history');
  await permission('token2',true,false);await pg.exec("UPDATE customers SET phone='9000000002' WHERE id='c2'");assert.equal((await networkScoreForCustomer(client,'c1',config)).status,'insufficient_history');
  await pg.exec("CREATE ROLE jodo_network_test;SET ROLE jodo_network_test;");await assert.rejects(pg.query('SELECT * FROM network_permissions'),/permission denied/);await assert.rejects(pg.query("SELECT network_record_bundle('c1')"),/permission denied/);
 }finally{await pg.close()}
});
test('network aggregation never pays another shop’s overdue balance',()=>{
 const base={customer_id:'c',note:'',idempotency:'test',reverses:null};
 const shops=[{shop_id:'one',entries:[{...base,id:'a',shop_id:'one',kind:'udhaar' as const,amount:10000,delta:10000,created_at:'2026-01-01T00:00:00Z',due_date:'2026-01-10'},{...base,id:'b',shop_id:'one',kind:'udhaar' as const,amount:10000,delta:10000,created_at:'2026-01-02T00:00:00Z',due_date:'2026-01-10'},{...base,id:'p',shop_id:'one',kind:'payment' as const,amount:20000,delta:-20000,created_at:'2026-01-05T00:00:00Z'}]},{shop_id:'two',entries:[{...base,id:'c',shop_id:'two',kind:'udhaar' as const,amount:10000,delta:10000,created_at:'2026-01-01T00:00:00Z',due_date:'2026-01-10'}]}];
 const result=aggregateNetworkScore(shops,'2026-12-04');assert.equal(result.score,700);assert.equal(result.contributingShops,2);assert.equal(result.status,'available');
 assert.equal(aggregateNetworkScore([shops[0]],'2026-12-04').score,null);
});

import {phone,textField,toPaise,languages} from '../shared/model.ts';
import {todayInIndia,validateDueDate} from '../shared/dues.ts';
export interface Database {all<T=Record<string,any>>(sql:string,args?:unknown[]):Promise<T[]>;one<T=Record<string,any>>(sql:string,args?:unknown[]):Promise<T|null>;run(sql:string,args?:unknown[]):Promise<void>}
export class HttpError extends Error {status:number;constructor(status:number,code:string){super(code);this.status=status}}
export const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const id=()=>crypto.randomUUID();
const now=()=>new Date().toISOString();
export const digest=async(token:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)))).map(v=>v.toString(16).padStart(2,'0')).join('');
function language(value:unknown){return languages.some(([code])=>code===value)?String(value):'en'}
function assert(value:unknown,status:number,key:string):asserts value {if(!value)throw new HttpError(status,key)}
export async function handleApi(req:Request,db:Database,identity:string|null,portalPhone:string|null=null,options:{portalEnabled?:boolean;paymentsEnabled?:boolean;whatsappEnabled?:boolean;networkScore?:(customerId:string)=>Promise<unknown>}={}){
 try {
 const url=new URL(req.url),path=url.pathname,method=req.method;
 if(method!=='GET'){
  const origin=req.headers.get('origin');if(origin&&origin!==url.origin&&!req.headers.has('authorization'))throw new HttpError(403,'forbidden');
  if(!req.headers.get('content-type')?.startsWith('application/json'))throw new HttpError(415,'invalidRequest');
  if(Number(req.headers.get('content-length')||0)>16384)throw new HttpError(413,'invalidRequest');
 }
 let body:any={};if(method!=='GET'){const raw=await req.text();assert(raw.length<=16384,413,'invalidRequest');try{body=JSON.parse(raw)}catch{throw new HttpError(400,'invalidRequest')}}
 if(path==='/api/portal'){
  const token=req.headers.get('x-portal-token')||'';assert(token.length>=32&&token.length<200,401,'linkExpired');
  // A link scopes the account; a verified Supabase phone establishes customer identity.
  assert(portalPhone,401,'verifyPhone');
  const link=await db.one('SELECT p.*,c.name,c.phone,c.language,s.name AS shop_name FROM portal_links p JOIN customers c ON c.id=p.customer_id JOIN shops s ON s.id=p.shop_id WHERE p.token_hash=? AND p.revoked=0 AND p.expires_at>?',[await digest(token),now()]);assert(link,401,'linkExpired');assert(phone(portalPhone)===link.phone,403,'forbidden');
  if(method==='POST'){const message=textField(body.message,1000);await db.run('INSERT INTO disputes(id,shop_id,customer_id,message,created_at) VALUES(?,?,?,?,?)',[id(),link.shop_id,link.customer_id,message,now()]);return json({ok:true})}
  assert(method==='GET',405,'invalidRequest');return json({customer:{name:link.name,phone:link.phone,language:link.language},shop:{name:link.shop_name},entries:await db.all('SELECT * FROM ledger_entries WHERE shop_id=? AND customer_id=? ORDER BY created_at DESC,id DESC',[link.shop_id,link.customer_id])});
 }
 assert(identity,401,'signInRequired');
 // Per-user persistent window_start; no reliance on an isolate-local memory counter.
 const window_start=Math.floor(Date.now()/60000),bucket='api:'+identity;
 await db.run('INSERT INTO request_limits(bucket,hits,window_start) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN request_limits.window_start=excluded.window_start THEN request_limits.hits+1 ELSE 1 END,window_start=excluded.window_start',[bucket,window_start]);
 const limit=await db.one('SELECT hits FROM request_limits WHERE bucket=?',[bucket]);assert(limit&&limit.hits<=180,429,'rateLimited');
 const shop=await db.one('SELECT * FROM shops WHERE owner=?',[identity]);
 if(path==='/api/state'&&method==='GET'){
 return json({shop,identity,customers:shop?await db.all('SELECT c.*,COALESCE(SUM(l.delta),0) AS balance,MAX(l.created_at) AS last_activity FROM customers c LEFT JOIN ledger_entries l ON l.customer_id=c.id AND l.shop_id=c.shop_id WHERE c.shop_id=? GROUP BY c.id ORDER BY c.name',[shop.id]):[],entries:shop?await db.all('SELECT l.*,c.name,c.phone FROM ledger_entries l JOIN customers c ON c.id=l.customer_id WHERE l.shop_id=? ORDER BY l.created_at DESC,l.id DESC',[shop.id]):[],payments:shop&&options.paymentsEnabled?await db.all('SELECT p.*,c.name FROM payments p JOIN customers c ON c.id=p.customer_id WHERE p.shop_id=? ORDER BY p.created_at DESC',[shop.id]):[],integrations:{payments:!!options.paymentsEnabled,whatsapp:!!options.whatsappEnabled,otp:!!options.portalEnabled}});
 }
 if(path==='/api/network-score'&&method==='GET'){
 const customerId=url.searchParams.get('customer_id');assert(shop&&customerId,404,'notFound');const target=await db.one('SELECT id FROM customers WHERE id=? AND shop_id=?',[customerId,shop.id]);assert(target,404,'notFound');
 return json(options.networkScore?await options.networkScore(target.id):{status:'not_configured',score:null,band:'unscored',contributingShops:0,assessedEntries:0,asOf:todayInIndia(),source:'jodo-network-v1'});
 }
 if(path==='/api/shop'&&(method==='POST'||method==='PUT')){
  const name=textField(body.name,80),mobile=phone(body.phone),lang=language(body.language);
  if(shop)await db.run('UPDATE shops SET name=?,phone=?,language=? WHERE id=? AND owner=?',[name,mobile,lang,shop.id,identity]);
  else await db.run('INSERT INTO shops(id,owner,name,phone,language,created_at) VALUES(?,?,?,?,?,?)',[id(),identity,name,mobile,lang,now()]);
  return json({ok:true});
 }
 assert(shop,409,'setupRequired');
 if(path==='/api/payment-links'){
  assert(method==='POST',405,'invalidRequest');
  assert(body&&typeof body.customer_id==='string'&&body.customer_id.length>0&&body.customer_id.length<=100&&typeof body.request_id==='string'&&/^[-\w]{16,80}$/.test(body.request_id),400,'invalidRequest');
  const customer=await db.one('SELECT id FROM customers WHERE id=? AND shop_id=?',[body.customer_id,shop.id]);assert(customer,404,'notFound');
  // Hosted previews cannot run the committed PostgreSQL/provider workflow.
  throw new HttpError(503,'providerNotConfigured');
 }
 if(path==='/api/customers'&&method==='POST'){
  const customer=id();await db.run('INSERT INTO customers(id,shop_id,name,phone,language,consent,created_at) VALUES(?,?,?,?,?,?,?)',[customer,shop.id,textField(body.name,80),phone(body.phone),language(body.language),body.consent===true?1:0,now()]);return json({id:customer},201);
 }
 if(path==='/api/customers'&&method==='PUT'){
  const customer=await db.one('SELECT id FROM customers WHERE id=? AND shop_id=?',[body.id,shop.id]);assert(customer,404,'notFound');
  await db.run('UPDATE customers SET name=?,phone=?,language=?,consent=? WHERE id=? AND shop_id=?',[textField(body.name,80),phone(body.phone),language(body.language),body.consent===true?1:0,customer.id,shop.id]);return json({ok:true});
 }
 if(path==='/api/entries'&&method==='POST'){
  assert(typeof body.idempotency==='string'&&/^[\w-]{16,80}$/.test(body.idempotency),400,'invalidRequest');
  const customer=await db.one('SELECT id FROM customers WHERE id=? AND shop_id=?',[body.customer_id,shop.id]);assert(customer,404,'notFound');
  assert(['udhaar','payment','reversal'].includes(body.kind),400,'invalidRequest');
  let amount=0,delta=0,reverses=null;
  if(body.kind==='reversal'){
   const original=await db.one('SELECT * FROM ledger_entries WHERE id=? AND shop_id=? AND customer_id=? AND kind<>?', [body.reverses,shop.id,customer.id,'reversal']);assert(original,404,'notFound');amount=Number(original.amount);delta=-Number(original.delta);reverses=original.id;
  }else{amount=toPaise(body.amount);delta=body.kind==='udhaar'?amount:-amount}
  const note=typeof body.note==='string'?body.note.trim():'';assert(note.length<=300,400,'fieldInvalid');
  assert(body.kind==='udhaar'||body.due_date===undefined||body.due_date===null,400,'invalidRequest');
  const createdAt=now();
  // Validate format first without the current-date lower bound: a retry made
  // after its original deadline must still resolve the original idempotent entry.
  const dueDate=body.kind==='udhaar'?validateDueDate(body.due_date,'0001-01-01'):null;
  const prior=await db.one('SELECT * FROM ledger_entries WHERE shop_id=? AND idempotency=?',[shop.id,body.idempotency]);
  if(prior){assert(prior.customer_id===customer.id&&Number(prior.delta)===delta&&prior.note===note&&prior.kind===body.kind&&prior.reverses===reverses&&(prior.due_date??null)===dueDate,409,'duplicateConflict');return json(prior)}
  if(dueDate)validateDueDate(dueDate,todayInIndia(createdAt));
  const entry=id();await db.run('INSERT INTO ledger_entries(id,shop_id,customer_id,kind,amount,delta,note,created_at,idempotency,reverses,due_date) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[entry,shop.id,customer.id,body.kind,amount,delta,note,createdAt,body.idempotency,reverses,dueDate]);if(options.whatsappEnabled&&body.kind!=='reversal'){const target=await db.one('SELECT consent FROM customers WHERE id=?',[customer.id]);if(target?.consent===1)await db.run('INSERT INTO notifications(id,shop_id,customer_id,kind,amount,idempotency,created_at) VALUES(?,?,?,?,?,?,?)',[id(),shop.id,customer.id,body.kind,amount,'ledger-'+entry,now()])}return json({id:entry},201);
 }
 if(path==='/api/portal-links'&&method==='POST'){
  const customer=await db.one('SELECT id FROM customers WHERE id=? AND shop_id=?',[body.customer_id,shop.id]);assert(customer,404,'notFound');
  if(!options.portalEnabled)throw new HttpError(503,'portalNotConfigured');
  await db.run('UPDATE portal_links SET revoked=1 WHERE customer_id=? AND shop_id=?',[customer.id,shop.id]);
  if(body.revoke===true)return json({ok:true});
  const token=id().replaceAll('-','')+id().replaceAll('-','');const expires=new Date(Date.now()+86400000).toISOString();
  await db.run('INSERT INTO portal_links(id,shop_id,customer_id,token_hash,expires_at) VALUES(?,?,?,?,?)',[id(),shop.id,customer.id,await digest(token),expires]);
  return json({url:url.origin+'/portal#'+token,expires_at:expires});
 }
 if(path==='/api/disputes'&&method==='GET')return json(await db.all('SELECT d.*,c.name FROM disputes d JOIN customers c ON c.id=d.customer_id WHERE d.shop_id=? ORDER BY d.created_at DESC',[shop.id]));
 if(path==='/api/notifications'&&method==='GET')return json(await db.all('SELECT n.*,c.name FROM notifications n JOIN customers c ON c.id=n.customer_id WHERE n.shop_id=? ORDER BY n.created_at DESC',[shop.id]));
 if(path==='/api/reminders'&&method==='POST'&&options.whatsappEnabled){const target=await db.one('SELECT c.*,COALESCE(SUM(e.delta),0) AS balance FROM customers c LEFT JOIN ledger_entries e ON e.customer_id=c.id WHERE c.id=? AND c.shop_id=? GROUP BY c.id',[body.customer_id,shop.id]);assert(target,404,'notFound');assert(target.consent===1,409,'consentRequired');assert(Number(target.balance)>0,409,'noDue');assert(typeof body.idempotency==='string'&&/^[\w-]{16,80}$/.test(body.idempotency),400,'invalidRequest');await db.run('INSERT INTO notifications(id,shop_id,customer_id,kind,amount,idempotency,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(shop_id,idempotency) DO NOTHING',[id(),shop.id,target.id,'reminder',Number(target.balance),body.idempotency,now()]);return json({ok:true},202)}
 if(path==='/api/payments'||path==='/api/reminders')throw new HttpError(503,'providerNotConfigured');
 throw new HttpError(404,'notFound');
 } catch(error:any){
  const message=String(error?.message||'');
  const key=message.includes('overpayment')?'overpayment':message.includes('invalid_reversal')?'invalidReversal':message.includes('UNIQUE')||error?.code==='23505'?'duplicate':message.includes('append_only')?'appendOnly':message;
  const known=['amountInvalid','phoneInvalid','fieldInvalid','duplicate','overpayment','invalidReversal','appendOnly','dueDateInvalid','dueDatePast'];
  const status=error instanceof HttpError?error.status:known.includes(key)?400:500;
  if(status===500)console.error(JSON.stringify({event:'api_error',path:new URL(req.url).pathname,code:error?.code||'internal'}));
  return json({error:status===500?'serverError':key},status);
 }
}

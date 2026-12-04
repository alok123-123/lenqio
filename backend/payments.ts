import {networkConfigured,networkSubjectHash,type NetworkConfig} from './network-score.ts';
import type {PoolClient} from 'pg';
import {HttpError,json,digest} from './api.ts';
export type GatewayConfig={keyId:string;keySecret:string;webhookSecret:string};
export async function hmac(secret:string,message:string){const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(message)))).map(v=>v.toString(16).padStart(2,'0')).join('')}
export async function validSignature(secret:string,raw:string,signature:string){if(!/^[a-f0-9]{64}$/.test(signature))return false;const expected=await hmac(secret,raw);let result=0;for(let i=0;i<64;i++)result|=expected.charCodeAt(i)^signature.charCodeAt(i);return result===0}
export async function gatewayCall(config:GatewayConfig,path:string,body?:unknown,transport:typeof fetch=fetch){
 const r=await transport('https://api.razorpay.com/v1/'+path,{method:body?'POST':'GET',headers:{Authorization:'Basic '+btoa(config.keyId+':'+config.keySecret),'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw new HttpError(502,'paymentProviderError');return r.json() as Promise<any>;
}
function checkoutUrl(value:unknown):value is string {
 if(typeof value!=='string'||value.length>2048)return false;
 try{const url=new URL(value);return url.protocol==='https:'&&url.hostname==='rzp.io'&&!url.port&&!url.username&&!url.password&&!url.hash&&url.pathname!=='/'}catch{return false}
}
function paymentResult(data:any){if(!data)throw new HttpError(409,'paymentPending');if(data.error)throw new HttpError(data.error==='notFound'?404:data.error==='invalidRequest'?400:409,data.error);return data}
function payableLink(payment:any,balance:number){
 if(!['reserved','pending'].includes(payment.status))throw new HttpError(409,'paymentPending');
 if(payment.amount!==balance)throw new HttpError(409,'paymentLinkStale');
 if(payment.status==='pending'&&(!payment.expires_at||!Number.isFinite(Date.parse(payment.expires_at))||Date.parse(payment.expires_at)<=Date.now()))throw new HttpError(409,'paymentLinkExpired');
 if(payment.status==='pending'&&!checkoutUrl(payment.checkout_url))throw new HttpError(409,'paymentPending');
}
// These calls each commit before the next one. Never wrap a provider request in
// a database transaction: an HTTP timeout can still leave a payable link behind.
export async function merchantPaymentLinkRequest(request:Request,client:PoolClient,identity:string|null,config:GatewayConfig|null,transport:typeof fetch=fetch){
 try{
  if(!identity)throw new HttpError(401,'signInRequired');
  if(new URL(request.url).pathname!=='/api/payment-links')throw new HttpError(404,'notFound');
  if(request.method!=='POST')throw new HttpError(405,'invalidRequest');
  const origin=request.headers.get('origin');if(origin&&origin!==new URL(request.url).origin&&!request.headers.has('authorization'))throw new HttpError(403,'forbidden');
  if(!config)throw new HttpError(503,'providerNotConfigured');
  if(!request.headers.get('content-type')?.startsWith('application/json'))throw new HttpError(415,'invalidRequest');
  if(Number(request.headers.get('content-length')||0)>16384)throw new HttpError(413,'invalidRequest');
  const raw=await request.text();if(raw.length>16384)throw new HttpError(413,'invalidRequest');
  let body:any;try{body=JSON.parse(raw)}catch{throw new HttpError(400,'invalidRequest')}
  if(!body||typeof body.customer_id!=='string'||!body.customer_id||body.customer_id.length>100||typeof body.request_id!=='string'||!/^[-\w]{16,80}$/.test(body.request_id))throw new HttpError(400,'invalidRequest');
  const reserve=await client.query('SELECT merchant_reserve_payment($1,$2,$3,$4) AS data',[identity,body.customer_id,crypto.randomUUID(),body.request_id]);
  let data=paymentResult(reserve.rows[0]?.data),payment=data.payment;
  if(payment.status==='pending'){if(!checkoutUrl(payment.checkout_url))throw new HttpError(409,'paymentPending');return json({url:payment.checkout_url,amount:payment.amount,payment_id:payment.id,status:'pending',expires_at:payment.expires_at})}
  const claim=await client.query('SELECT merchant_claim_payment($1,$2) AS data',[identity,payment.id]);
  data=paymentResult(claim.rows[0]?.data);payment=data.payment;
  const expires=Math.floor(Date.now()/1000)+3600;
  let link:any;try{link=await gatewayCall(config,'payment_links',{amount:Number(payment.amount),currency:'INR',accept_partial:false,reference_id:payment.id,description:'Lenqio customer balance',customer:{name:data.customer.name,contact:'+91'+data.customer.phone},notify:{sms:false,email:false},reminder_enable:false,expire_by:expires},transport)}catch{throw new HttpError(502,'paymentProviderError')}
  if(!/^plink_[A-Za-z0-9]+$/.test(link?.id)||!checkoutUrl(link?.short_url)||link.amount!==payment.amount||link.currency!=='INR'||link.expire_by!==expires)throw new HttpError(502,'paymentProviderError');
  const attached=await client.query('SELECT merchant_attach_payment($1,$2,$3,$4,$5) AS data',[identity,payment.id,link.id,link.short_url,new Date(expires*1000).toISOString()]);
  payment=paymentResult(attached.rows[0]?.data).payment;
  return json({url:payment.checkout_url,amount:payment.amount,payment_id:payment.id,status:'pending',expires_at:payment.expires_at});
 }catch(e:any){return json({error:e instanceof HttpError?e.message:'serverError'},e instanceof HttpError?e.status:500)}
}
export async function verifiedCapturedPayment(config:GatewayConfig,raw:string,signature:string,transport:typeof fetch=fetch){
 if(!await validSignature(config.webhookSecret,raw,signature))throw new HttpError(401,'invalidSignature');
 const event=JSON.parse(raw);if(!['payment_link.paid','payment.captured'].includes(event.event))return null;
 const entity=event.payload?.payment?.entity;if(!entity?.id||!/^pay_[A-Za-z0-9]+$/.test(entity.id))throw new HttpError(400,'invalidRequest');
 // A signed notification alone is not used as the monetary source of truth.
 const payment=await gatewayCall(config,'payments/'+encodeURIComponent(entity.id),undefined,transport);
 if(payment.id!==entity.id||payment.status!=='captured'||payment.currency!=='INR'||!Number.isSafeInteger(payment.amount)||payment.amount<=0)throw new HttpError(409,'paymentPending');
 const link=event.payload?.payment_link?.entity?.id||null;
 return {paymentId:payment.id,orderId:payment.order_id||null,linkId:link,amount:payment.amount,eventType:event.event};
}
export async function portalRequest(request:Request,client:PoolClient,verifiedPhone:string|null,config:GatewayConfig|null,network:NetworkConfig|null=null,transport:typeof fetch=fetch){
 try{
  if(!verifiedPhone)throw new HttpError(401,'verifyPhone');const token=request.headers.get('x-portal-token')||'';if(token.length<32||token.length>200)throw new HttpError(401,'linkExpired');const hash=await digest(token);
  const result=await client.query('SELECT portal_snapshot($1,$2) AS data',[hash,verifiedPhone.replace(/^91/,'')]);const account=result.rows[0]?.data;if(!account)throw new HttpError(403,'linkExpired');
  const path=new URL(request.url).pathname;
  if(path==='/api/portal/network'){
   if(!networkConfigured(network))return json({enabled:false,contribute:false,can_view:false});
   const mobile=verifiedPhone.replace(/^91/,'');
   if(request.method==='POST'){const values=await request.json() as any;if(typeof values.contribute!=='boolean'||typeof values.can_view!=='boolean')throw new HttpError(400,'invalidRequest');await client.query('SELECT set_network_permissions($1,$2,$3,$4,$5)',[hash,mobile,await networkSubjectHash(mobile,network!.identitySecret),values.contribute,values.can_view]);}
   else if(request.method!=='GET')throw new HttpError(405,'invalidRequest');
   const permissions=await client.query('SELECT network_permissions_for_portal($1,$2) AS data',[hash,mobile]);return json({enabled:true,...permissions.rows[0]?.data});
  }
  if(path==='/api/portal'&&request.method==='GET')return json({...account,paymentsEnabled:!!config});
  if(!request.headers.get('content-type')?.startsWith('application/json'))throw new HttpError(415,'invalidRequest');const body=await request.json() as any;
  if(path==='/api/portal/disputes'&&request.method==='POST'){if(typeof body.message!=='string'||!body.message.trim()||body.message.length>1000)throw new HttpError(400,'fieldInvalid');await client.query('SELECT portal_dispute($1,$2,$3,$4)',[hash,verifiedPhone.replace(/^91/,''),crypto.randomUUID(),body.message.trim()]);return json({ok:true})}
  if(path==='/api/portal/payments'&&request.method==='POST'){
   if(!config)throw new HttpError(503,'providerNotConfigured');
   if(typeof body.request_id!=='string'||!/^[-\w]{16,80}$/.test(body.request_id))throw new HttpError(400,'invalidRequest');
   const reserved=await client.query('SELECT portal_reserve_payment($1,$2,$3,$4) AS data',[hash,verifiedPhone.replace(/^91/,''),crypto.randomUUID(),body.request_id]);const payment=reserved.rows[0]?.data;if(!payment)throw new HttpError(409,'paymentPending');
   const current=await client.query('SELECT portal_snapshot($1,$2) AS data',[hash,verifiedPhone.replace(/^91/,'')]);const balance=Number(current.rows[0]?.data?.customer.balance);payableLink(payment,balance);
   if(payment.status==='pending')return json({url:payment.checkout_url});
   const claim=await client.query('SELECT portal_claim_payment($1,$2,$3) AS ok',[hash,verifiedPhone.replace(/^91/,''),payment.id]);if(!claim.rows[0]?.ok)throw new HttpError(409,'paymentPending');
   const expires=Math.floor(Date.now()/1000)+3600;
   const link=await gatewayCall(config,'payment_links',{amount:Number(payment.amount),currency:'INR',accept_partial:false,reference_id:payment.id,description:'Lenqio customer balance',customer:{name:account.customer.name,contact:'+91'+account.customer.phone},notify:{sms:false,email:false},reminder_enable:false,expire_by:expires},transport);
   if(!/^plink_[A-Za-z0-9]+$/.test(link.id)||!checkoutUrl(link.short_url))throw new HttpError(502,'paymentProviderError');
   const attached=await client.query('SELECT portal_attach_payment($1,$2,$3,$4,$5,$6) AS data',[hash,verifiedPhone.replace(/^91/,''),payment.id,link.id,link.short_url,new Date(expires*1000).toISOString()]);paymentResult(attached.rows[0]?.data);return json({url:link.short_url});
  }
  throw new HttpError(404,'notFound');
 }catch(e:any){return json({error:e instanceof HttpError?e.message:'serverError'},e instanceof HttpError?e.status:500)}
}
export async function webhookRequest(request:Request,client:PoolClient,config:GatewayConfig|null,transport:typeof fetch=fetch){
 try{if(!config)throw new HttpError(503,'providerNotConfigured');const raw=await request.text();if(raw.length>131072)throw new HttpError(413,'invalidRequest');const captured=await verifiedCapturedPayment(config,raw,request.headers.get('x-razorpay-signature')||'',transport);if(!captured)return json({ok:true,ignored:true});
  const eventId=request.headers.get('x-razorpay-event-id');if(!eventId||eventId.length>200)throw new HttpError(400,'invalidRequest');
  const result=await client.query('SELECT settle_provider_payment($1,$2,$3,$4,$5) AS data',[eventId,captured.paymentId,captured.linkId,captured.orderId,captured.amount]);return json({ok:true,result:result.rows[0]?.data});
 }catch(e:any){return json({error:e instanceof HttpError?e.message:'serverError'},e instanceof HttpError?e.status:500)}
}

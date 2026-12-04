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
export async function portalRequest(request:Request,client:PoolClient,verifiedPhone:string|null,config:GatewayConfig|null,network:NetworkConfig|null=null){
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
   if(payment.checkout_url)return json({url:payment.checkout_url});if(payment.status!=='reserved')throw new HttpError(409,'paymentPending');
   const claim=await client.query('SELECT portal_claim_payment($1,$2,$3) AS ok',[hash,verifiedPhone.replace(/^91/,''),payment.id]);if(!claim.rows[0]?.ok)throw new HttpError(409,'paymentPending');
   const link=await gatewayCall(config,'payment_links',{amount:Number(payment.amount),currency:'INR',accept_partial:false,reference_id:payment.id,description:'JODO customer balance',customer:{name:account.customer.name,contact:'+91'+account.customer.phone},notify:{sms:false,email:false},reminder_enable:false,expire_by:Math.floor(Date.now()/1000)+3600});
   if(!/^plink_[A-Za-z0-9]+$/.test(link.id)||!/^https:\/\/rzp\.io\//.test(link.short_url))throw new HttpError(502,'paymentProviderError');
   await client.query('SELECT portal_attach_payment($1,$2,$3,$4,$5)',[hash,verifiedPhone.replace(/^91/,''),payment.id,link.id,link.short_url]);return json({url:link.short_url});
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

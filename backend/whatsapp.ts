import {HttpError} from './api.ts';
export type WhatsAppConfig={token:string;phoneId:string;graphVersion:string;templates:Record<string,string>};
export async function sendReminder(config:WhatsAppConfig,customer:{phone:string;language:string;consent:number},shopName:string,balance:number,transport:typeof fetch=fetch,kind='reminder'){
 if(customer.consent!==1)throw new HttpError(409,'consentRequired');
 if(!/^v\d+\.0$/.test(config.graphVersion)||!/^\d+$/.test(config.phoneId))throw new HttpError(503,'providerNotConfigured');
 const template=config.templates[kind+'.'+customer.language]||config.templates[customer.language];if(!template||!/^[a-z0-9_]+$/.test(template))throw new HttpError(503,'templateRequired');
 if(balance<=0)throw new HttpError(409,'noDue');
 const code:Record<string,string>={en:'en',hi:'hi',ta:'ta',te:'te',kn:'kn',ml:'ml',mr:'mr',bn:'bn'};
 const response=await transport(`https://graph.facebook.com/${config.graphVersion}/${config.phoneId}/messages`,{method:'POST',headers:{Authorization:'Bearer '+config.token,'Content-Type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',to:'91'+customer.phone,type:'template',template:{name:template,language:{code:code[customer.language]||'en'},components:[{type:'body',parameters:[{type:'text',text:shopName},{type:'text',text:new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(balance/100)}]}]}}),signal:AbortSignal.timeout(15000)});
 const result=await response.json() as any;if(!response.ok||!result.messages?.[0]?.id)throw new HttpError(502,'messageFailed');return result.messages[0].id as string;
}

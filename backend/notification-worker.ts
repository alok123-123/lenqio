import pg from 'pg';import {sendReminder,type WhatsAppConfig} from './whatsapp.ts';
const pool=new pg.Pool({connectionString:process.env.NOTIFICATION_DATABASE_URL,max:2});
const config:WhatsAppConfig={token:process.env.WHATSAPP_ACCESS_TOKEN||'',phoneId:process.env.WHATSAPP_PHONE_NUMBER_ID||'',graphVersion:process.env.WHATSAPP_GRAPH_VERSION||'',templates:JSON.parse(process.env.WHATSAPP_TEMPLATES_JSON||'{}')};
if(!process.env.NOTIFICATION_DATABASE_URL||!config.token||!config.phoneId||!config.graphVersion)throw new Error('WhatsApp worker is not configured');
// Run once from a queue scheduler. No blind retry of uncertain sends.
try{for(let count=0;count<25;count++){
 const result=await pool.query('SELECT claim_notification() AS data');const message=result.rows[0]?.data;if(!message)break;
 try{const providerId=await sendReminder(config,message.customer,message.shop_name,message.amount,fetch,message.kind);await pool.query('SELECT finish_notification($1,$2,$3)',[message.id,'accepted',providerId])}
 catch(e:any){await pool.query('SELECT finish_notification($1,$2,$3)',[message.id,['consentRequired','templateRequired','noDue','providerNotConfigured','messageFailed'].includes(e.message)?'failed':'unknown',null])}
}}finally{await pool.end()}

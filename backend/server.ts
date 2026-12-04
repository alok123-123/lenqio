import express from 'express';import helmet from 'helmet';import cors from 'cors';import rateLimit from 'express-rate-limit';import pg from 'pg';import {handleApi,type Database} from './api.ts';
const app=express();app.disable('x-powered-by');app.use(helmet());
const origin=process.env.PUBLIC_ORIGIN||'http://localhost:5173';app.use(cors({origin,allowedHeaders:['Content-Type','Authorization','X-Portal-Token']}));
app.use(rateLimit({windowMs:60000,limit:120,standardHeaders:'draft-8',legacyHeaders:false,message:{error:'rateLimited'}}));
const supabase=process.env.SUPABASE_URL,anon=process.env.SUPABASE_ANON_KEY;
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:10,connectionTimeoutMillis:5000});
app.get('/health',(_req,res)=>res.json({status:'ok',services:{database:!!process.env.DATABASE_URL,otp:!!(supabase&&anon),payments:false,whatsapp:false}}));
app.post('/auth/otp',express.json({limit:'16kb'}),async(req,res)=>{if(!supabase||!anon)return void res.status(503).json({error:'providerNotConfigured'});const value=String(req.body.phone||'');if(!/^\+91[6-9]\d{9}$/.test(value))return void res.status(400).json({error:'phoneInvalid'});try{const r=await fetch(supabase+'/auth/v1/otp',{method:'POST',headers:{apikey:anon,'Content-Type':'application/json'},body:JSON.stringify({phone:value,create_user:true}),signal:AbortSignal.timeout(10000)});res.status(r.ok?200:400).json(r.ok?{ok:true}:{error:'otpFailed'})}catch{res.status(502).json({error:'serverError'})}});
app.post('/auth/verify',express.json({limit:'16kb'}),async(req,res)=>{if(!supabase||!anon)return void res.status(503).json({error:'providerNotConfigured'});if(!/^\+91[6-9]\d{9}$/.test(req.body.phone||'')||!/^\d{6}$/.test(req.body.token||''))return void res.status(400).json({error:'invalidRequest'});try{const r=await fetch(supabase+'/auth/v1/verify',{method:'POST',headers:{apikey:anon,'Content-Type':'application/json'},body:JSON.stringify({phone:req.body.phone,token:req.body.token,type:'sms'}),signal:AbortSignal.timeout(10000)});const data=await r.json() as any;res.status(r.ok?200:400).json(r.ok?{access_token:data.access_token,refresh_token:data.refresh_token,expires_in:data.expires_in}:{error:'otpFailed'})}catch{res.status(502).json({error:'serverError'})}});
app.post('/auth/refresh',express.json({limit:'16kb'}),async(req,res)=>{if(!supabase||!anon)return void res.status(503).json({error:'providerNotConfigured'});if(typeof req.body.refresh_token!=='string'||req.body.refresh_token.length>5000)return void res.status(400).json({error:'invalidRequest'});try{const r=await fetch(supabase+'/auth/v1/token?grant_type=refresh_token',{method:'POST',headers:{apikey:anon,'Content-Type':'application/json'},body:JSON.stringify({refresh_token:req.body.refresh_token}),signal:AbortSignal.timeout(10000)});const data=await r.json() as any;res.status(r.ok?200:401).json(r.ok?{access_token:data.access_token,refresh_token:data.refresh_token,expires_in:data.expires_in}:{error:'signInRequired'})}catch{res.status(502).json({error:'serverError'})}});
app.use('/api',express.text({type:'application/json',limit:'16kb'}));
app.use(async(req,res)=>{
 if(!req.path.startsWith('/api/'))return void res.status(404).json({error:'notFound'});
 if(!process.env.DATABASE_URL||!supabase||!anon)return void res.status(503).json({error:'providerNotConfigured'});
 const token=req.headers.authorization?.replace(/^Bearer /,'');if(!token)return void res.status(401).json({error:'signInRequired'});
 let user:any;try{const response=await fetch(supabase+'/auth/v1/user',{headers:{apikey:anon,Authorization:'Bearer '+token},signal:AbortSignal.timeout(10000)});if(!response.ok)throw new Error();user=await response.json();if(!user.id)throw new Error()}catch{return void res.status(401).json({error:'signInRequired'})}
 const client=await pool.connect();try{
  await client.query('BEGIN');await client.query("SELECT set_config('app.user_id',$1,true)",[user.id]);await client.query("SELECT set_config('app.phone',$1,true)",[user.phone_confirmed_at?user.phone:'']);
  const convert=(sql:string)=>{let i=0;return sql.replace(/\?/g,()=>'$'+(++i))};
  const db:Database={async all(sql,args=[]){return (await client.query(convert(sql),args)).rows},async one(sql,args=[]){return (await client.query(convert(sql),args)).rows[0]||null},async run(sql,args=[]){await client.query(convert(sql),args)}};
  const headers=new Headers();for(const [key,val] of Object.entries(req.headers))if(val)headers.set(key,Array.isArray(val)?val.join(','):val);
  const request=new Request(origin+req.originalUrl,{method:req.method,headers,body:['GET','HEAD'].includes(req.method)?undefined:req.body||'{}'});
  const response=await handleApi(request,db,user.id,user.phone_confirmed_at?user.phone:null);
  await client.query(response.status<400?'COMMIT':'ROLLBACK');res.status(response.status);response.headers.forEach((v,k)=>res.setHeader(k,v));res.send(await response.text());
 }catch(e:any){await client.query('ROLLBACK');console.error(JSON.stringify({event:'database_error',code:e.code||'internal'}));res.status(503).json({error:'databaseUnavailable'})}finally{client.release()}
});
app.use((error:any,_req:any,res:any,_next:any)=>res.status(error.status||500).json({error:error.status===413?'invalidRequest':'serverError'}));
const port=Number(process.env.PORT||8788);app.listen(port,'127.0.0.1',()=>console.log(`JODO API: http://127.0.0.1:${port}`));

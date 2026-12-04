import {handleApi,json,type Database} from './api.ts';
declare const __ASSETS__:Record<string,{body:string;type:string}>;
export default {async fetch(request:Request,env:any):Promise<Response>{
 const url=new URL(request.url);
 let response:Response;
 if(url.pathname.startsWith('/api/')){
  if(!env.DB)return json({error:'databaseUnavailable'},503);
  const db:Database={async all(sql,args=[]){const result=await env.DB.prepare(sql).bind(...args).all();return result.results},async one(sql,args=[]){return env.DB.prepare(sql).bind(...args).first()},async run(sql,args=[]){await env.DB.prepare(sql).bind(...args).run()}};
  response=await handleApi(request,db,request.headers.get('oai-authenticated-user-id'));
 } else {
  if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405});
  const asset=__ASSETS__[url.pathname]||(!url.pathname.includes('.')?__ASSETS__['/index.html']:null);
  if(!asset)return new Response('Not found',{status:404});
  response=new Response(request.method==='HEAD'?null:Uint8Array.from(atob(asset.body),x=>x.charCodeAt(0)),{headers:{'content-type':asset.type,'cache-control':url.pathname.startsWith('/assets/')?'public,max-age=31536000,immutable':'no-cache'}});
 }
 const headers=new Headers(response.headers);headers.set('X-Content-Type-Options','nosniff');headers.set('Referrer-Policy','no-referrer');headers.set('Permissions-Policy','camera=(), microphone=(), geolocation=()');headers.set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'self' https://chatgpt.com https://*.chatgpt.com");
 return new Response(response.body,{status:response.status,headers});
}};

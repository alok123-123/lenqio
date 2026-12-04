// Local QA only: explicit development identity; never bundled or deployed.
import {DatabaseSync} from 'node:sqlite';import {readFileSync} from 'node:fs';import http from 'node:http';import {handleApi,type Database} from '../backend/api.ts';
const sqlite=new DatabaseSync(':memory:');sqlite.exec(readFileSync('drizzle/0000_jodo.sql','utf8').replaceAll('--> statement-breakpoint',''));
sqlite.exec(readFileSync('drizzle/0001_notifications.sql','utf8'));
sqlite.exec(readFileSync('drizzle/0002_due_dates.sql','utf8'));
const db:Database={async all(sql,args=[]){return sqlite.prepare(sql).all(...args as any[]) as any},async one(sql,args=[]){return sqlite.prepare(sql).get(...args as any[]) as any||null},async run(sql,args=[]){sqlite.prepare(sql).run(...args as any[])}};
http.createServer(async(req,res)=>{const chunks=[];for await(const c of req)chunks.push(c);const body=Buffer.concat(chunks).toString();const request=new Request('http://127.0.0.1:5173'+req.url,{method:req.method,headers:{'Content-Type':'application/json'},body:req.method==='GET'?undefined:body});const response=await handleApi(request,db,'local-qa-owner');res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text())}).listen(8788,'127.0.0.1',()=>console.log('Local QA API (in-memory database): http://127.0.0.1:8788'));

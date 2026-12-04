import {repaymentScore,repaymentScoreBand,type RepaymentScoreBand} from '../shared/repayment-score.ts';
import {phone,type Entry} from '../shared/model.ts';
import {todayInIndia} from '../shared/dues.ts';
export interface QueryClient {query(sql:string,args?:any[]):Promise<{rows:any[]}>}
export interface NetworkConfig {enabled:boolean;identitySecret:string}
export interface NetworkScore {status:'available'|'not_configured'|'consent_required'|'insufficient_history';score:number|null;band:RepaymentScoreBand;contributingShops:number;assessedEntries:number;asOf:string;source:'jodo-network-v1'}
export function networkConfigured(config:NetworkConfig|null|undefined){return !!(config?.enabled&&config.identitySecret.length>=32)}
export async function networkSubjectHash(mobile:string,secret:string){if(secret.length<32)throw new Error('networkNotConfigured');const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(phone(mobile))))).map(v=>v.toString(16).padStart(2,'0')).join('')}
export function aggregateNetworkScore(shops:{shop_id:string;entries:Entry[]}[],today=todayInIndia()):NetworkScore {
 // A payment belongs to one shop's ledger. Never allocate it to another shop's debt.
 const groups=new Map<string,Entry[]>();for(const shop of shops)groups.set(shop.shop_id,[...(groups.get(shop.shop_id)||[]),...shop.entries]);
 const components=[...groups.values()].map(entries=>repaymentScore(entries,today)).filter(part=>part.assessedAmount>0);
 const contributingShops=components.length,assessedEntries=components.reduce((n,p)=>n+p.assessedEntries,0),assessedAmount=components.reduce((n,p)=>n+p.assessedAmount,0);
 const result:NetworkScore={status:'insufficient_history',score:null,band:'unscored',contributingShops,assessedEntries,asOf:today,source:'jodo-network-v1'};
 if(contributingShops<2||assessedEntries<3||assessedAmount<=0)return result;
 const timely=components.reduce((n,p)=>n+p.timelinessRatio!*p.assessedAmount,0)/assessedAmount;
 const settled=components.reduce((n,p)=>n+p.settledRatio!*p.assessedAmount,0)/assessedAmount;
 const score=Math.max(300,Math.min(900,Math.round(300+600*(.7*timely+.3*settled))));
 return {...result,status:'available',score,band:repaymentScoreBand(score)};
}
export async function networkScoreForCustomer(client:QueryClient,customerId:string,config:NetworkConfig|null):Promise<NetworkScore>{
 const base:NetworkScore={status:'not_configured',score:null,band:'unscored',contributingShops:0,assessedEntries:0,asOf:todayInIndia(),source:'jodo-network-v1'};
 if(!networkConfigured(config))return base;
 const {rows}=await client.query('SELECT network_record_bundle($1) AS data',[customerId]);const bundle=rows[0]?.data;
 if(!bundle?.consent)return {...base,status:'consent_required'};
 return aggregateNetworkScore(bundle.shops||[]);
}

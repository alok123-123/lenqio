export interface Shop {id:string;name:string;owner:string;phone:string;language:string}
export interface Customer {id:string;shop_id:string;name:string;phone:string;language:string;consent:number;created_at:string;balance:number;last_activity?:string}
export interface Entry {id:string;shop_id:string;customer_id:string;kind:'udhaar'|'payment'|'reversal';amount:number;delta:number;note:string;created_at:string;reverses:string|null;idempotency:string;name?:string;phone?:string;due_date?:string|null}
export interface Snapshot {shop:Shop|null;customers:Customer[];entries:Entry[];integrations:{payments:boolean;whatsapp:boolean;otp:boolean};identity:string}
export const languages=[['en','English'],['hi','हिन्दी'],['ta','தமிழ்'],['te','తెలుగు'],['kn','ಕನ್ನಡ'],['ml','മലയാളം'],['mr','मराठी'],['bn','বাংলা']] as const;
export const locales:Record<string,string>={en:'en-IN',hi:'hi-IN',ta:'ta-IN',te:'te-IN',kn:'kn-IN',ml:'ml-IN',mr:'mr-IN',bn:'bn-IN'};
export function money(paise:number,language='en'){return new Intl.NumberFormat(locales[language]||'en-IN',{style:'currency',currency:'INR',maximumFractionDigits:paise%100?2:0}).format(paise/100)}
export function toPaise(value:unknown):number {if(typeof value!=='string'||!/^\d{1,7}(\.\d{1,2})?$/.test(value))throw new Error('amountInvalid');const [whole,fraction='']=value.split('.');const amount=Number(whole)*100+Number(fraction.padEnd(2,'0'));if(amount<=0||amount>100000000)throw new Error('amountInvalid');return amount}
export function phone(value:unknown):string{if(typeof value!=='string')throw new Error('phoneInvalid');const digits=value.replace(/[\s()+-]/g,'').replace(/^91(?=\d{10}$)/,'');if(!/^[6-9]\d{9}$/.test(digits))throw new Error('phoneInvalid');return digits}
export function textField(value:unknown,max=120):string{if(typeof value!=='string'||!value.trim()||value.trim().length>max)throw new Error('fieldInvalid');return value.trim()}
export function newBalance(balance:number,delta:number){if(!Number.isSafeInteger(delta)||balance+delta<0)throw new Error('overpayment');return balance+delta}

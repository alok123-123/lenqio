import type {Entry} from './model.ts';

const DAY_MS=86400000;
const IST_OFFSET_MS=330*60000;

/** Financial deadlines are calendar dates in India, inclusive through that day. */
export function todayInIndia(value:Date|string=new Date()):string {
 return new Date(new Date(value).getTime()+IST_OFFSET_MS).toISOString().slice(0,10);
}

function calendarDate(value:unknown):value is string {
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const timestamp=Date.parse(value+'T00:00:00.000Z');
 return Number.isFinite(timestamp)&&new Date(timestamp).toISOString().slice(0,10)===value;
}

/** Legacy/explicitly undated entries remain undated; the client suggests 30 days. */
export function validateDueDate(value:unknown,minimumDate=todayInIndia()):string|null {
 if(value===undefined||value===null)return null;
 if(!calendarDate(value)||!calendarDate(minimumDate))throw new Error('dueDateInvalid');
 if(value<minimumDate)throw new Error('dueDatePast');
 return value;
}

export function dueDateAfter(days=30,from=todayInIndia()):string {
 if(!calendarDate(from)||!Number.isSafeInteger(days)||days<0)throw new Error('dueDateInvalid');
 const timestamp=Date.parse(from+'T00:00:00.000Z')+days*DAY_MS;
 const date=new Date(timestamp);
 if(!Number.isFinite(date.getTime()))throw new Error('dueDateInvalid');
 const result=date.toISOString().slice(0,10);
 if(!calendarDate(result))throw new Error('dueDateInvalid');
 return result;
}

export interface OpenDueEntry {id:string;remaining:number;due_date:string|null;daysOverdue:number}
export interface CustomerDuesSummary {
 balance:number;
 overdueAmount:number;
 overdueCount:number;
 maxDaysOverdue:number;
 dueTodayAmount:number;
 noDueDateAmount:number;
 nextDueDate:string|null;
 lastPaymentAt:string|null;
 clearedOnTime:number;
 clearedLate:number;
 openEntries:OpenDueEntry[];
}

export type OverdueBand='none'|'1_7'|'8_30'|'31_60'|'61_plus';

/** Factual age buckets only. Unknown deadlines must be labelled separately. */
export function overdueBand(days:number):OverdueBand {
 if(!Number.isSafeInteger(days))throw new Error('invalidOverdueDays');
 if(days<=0)return 'none';
 if(days<=7)return '1_7';
 if(days<=30)return '8_30';
 if(days<=60)return '31_60';
 return '61_plus';
}

function amount(value:number):number {
 const result=Number(value);
 if(!Number.isSafeInteger(result))throw new Error('invalidLedger');
 return result;
}

function oldestFirst(a:Entry,b:Entry):number {
 return a.created_at.localeCompare(b.created_at)||a.id.localeCompare(b.id);
}

/**
 * Describes one customer's own recorded ledger; it does not recommend credit.
 * Repayments settle oldest surviving udhaar first, regardless of due-date order.
 * Linked reversals remove their originals before allocation, so reversing a
 * repayment reopens the original due and cannot leave a false paid-on-time count.
 */
export function customerDues(entries:readonly Entry[],today=todayInIndia()):CustomerDuesSummary {
 if(!calendarDate(today))throw new Error('dueDateInvalid');
 const reversed=new Set(entries.filter(e=>e.kind==='reversal'&&e.reverses).map(e=>e.reverses!));
 const debts=entries.filter(e=>e.kind==='udhaar'&&!reversed.has(e.id)).slice().sort(oldestFirst);
 const payments=entries.filter(e=>e.kind==='payment'&&!reversed.has(e.id)).slice().sort(oldestFirst);
 const result:CustomerDuesSummary={balance:0,overdueAmount:0,overdueCount:0,maxDaysOverdue:0,dueTodayAmount:0,noDueDateAmount:0,nextDueDate:null,lastPaymentAt:payments.at(-1)?.created_at||null,clearedOnTime:0,clearedLate:0,openEntries:[]};
 result.balance=entries.reduce((total,e)=>amount(total+amount(e.delta)),0);
 let paymentIndex=0,paymentRemaining=payments[0]?amount(payments[0].amount):0;
 for(const debt of debts){
  let remaining=amount(debt.amount),clearedAt:string|null=null;
  while(remaining>0&&paymentIndex<payments.length){
   const payment=payments[paymentIndex];
   const allocated=Math.min(remaining,paymentRemaining);
   remaining-=allocated;paymentRemaining-=allocated;
   if(remaining===0){
    // After a correction, an earlier repayment can fund a later surviving debt.
    // Its effective clearance cannot precede that debt's creation.
    clearedAt=payment.created_at>debt.created_at?payment.created_at:debt.created_at;
   }
   if(paymentRemaining===0){paymentIndex++;paymentRemaining=payments[paymentIndex]?amount(payments[paymentIndex].amount):0;}
  }
  const due=calendarDate(debt.due_date)?debt.due_date:null;
  if(remaining===0){
   if(due&&clearedAt){if(todayInIndia(clearedAt)>due)result.clearedLate++;else result.clearedOnTime++;}
   continue;
  }
  const daysOverdue=due&&due<today?Math.round((Date.parse(today+'T00:00:00.000Z')-Date.parse(due+'T00:00:00.000Z'))/DAY_MS):0;
  result.openEntries.push({id:debt.id,remaining,due_date:due,daysOverdue});
  if(!due)result.noDueDateAmount+=remaining;
  else if(daysOverdue>0){result.overdueAmount+=remaining;result.overdueCount++;result.maxDaysOverdue=Math.max(result.maxDaysOverdue,daysOverdue);}
  else{
   if(due===today)result.dueTodayAmount+=remaining;
   if(!result.nextDueDate||due<result.nextDueDate)result.nextDueDate=due;
  }
 }
 return result;
}

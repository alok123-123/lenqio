import type {Entry} from './model.ts';
import {todayInIndia,validateDueDate} from './dues.ts';

export type RepaymentScoreBand='unscored'|'very_low'|'low'|'moderate'|'high'|'very_high';
export interface RepaymentScoreSummary {
 score:number|null;
 band:RepaymentScoreBand;
 assessedEntries:number;
 assessedAmount:number;
 overdueAmount:number;
 onTimeAmount:number;
 latePaidAmount:number;
 timelinessRatio:number|null;
 settledRatio:number|null;
 version:'jodo-v1';
}

const DAY_MS=86400000;
const MINIMUM_ASSESSED_ENTRIES=3;

export function repaymentScoreBand(score:number|null):RepaymentScoreBand {
 if(score===null)return 'unscored';
 if(!Number.isSafeInteger(score)||score<300||score>900)throw new Error('invalidRepaymentScore');
 if(score<500)return 'very_low';
 if(score<600)return 'low';
 if(score<700)return 'moderate';
 if(score<800)return 'high';
 return 'very_high';
}

function paise(value:number):number {
 const number=Number(value);
 if(!Number.isSafeInteger(number)||number<0)throw new Error('invalidLedger');
 return number;
}

function add(left:number,right:number):number {
 return paise(left+right);
}

function oldestFirst(a:Entry,b:Entry):number {
 return a.created_at.localeCompare(b.created_at)||a.id.localeCompare(b.id);
}

function dateOrNull(value:unknown):string|null {
 try{return validateDueDate(value,'0001-01-01')}catch{return null}
}

function daysLate(paidDate:string,dueDate:string):number {
 return Math.max(0,Math.round((Date.parse(paidDate+'T00:00:00.000Z')-Date.parse(dueDate+'T00:00:00.000Z'))/DAY_MS));
}

/**
 * Lenqio v1 is a descriptive calculation of one customer's recorded repayments.
 * It is not a bureau score, prediction, or approval/denial recommendation.
 *
 * Allocation follows customerDues: surviving payments settle surviving udhaar
 * oldest-first; a reversal removes its linked original before recalculation.
 * Dated debts are assessed only when fully settled or past their deadline.
 * Undated debts still consume FIFO repayments but are never assessed.
 *
 * For every assessed paise, timeliness = max(0, 1 - daysLate / 60). A settled
 * portion uses its allocated repayment date; an unpaid overdue portion uses
 * today's India date provisionally. Effective repayment cannot precede debt
 * creation. Weighted timeliness is amount-weighted over complete eligible debts.
 * settledRatio = (assessedAmount - current overdue remaining) / assessedAmount.
 * score = round(300 + 600 * (0.7 * timelinessRatio + 0.3 * settledRatio)),
 * clamped to [300, 900]. Fewer than three eligible debts produces no score.
 *
 * Amounts are integer paise. Integer timeliness units (60 per on-time paise)
 * avoid accumulating fractional per-payment calculations before the final ratio.
 */
export function repaymentScore(entries:readonly Entry[],today=todayInIndia()):RepaymentScoreSummary {
 validateDueDate(today,'0001-01-01');
 const reversed=new Set(entries.filter(e=>e.kind==='reversal'&&e.reverses).map(e=>e.reverses!));
 const debts=entries.filter(e=>e.kind==='udhaar'&&!reversed.has(e.id)).slice().sort(oldestFirst);
 const payments=entries.filter(e=>e.kind==='payment'&&!reversed.has(e.id)).slice().sort(oldestFirst);
 const result:RepaymentScoreSummary={score:null,band:'unscored',assessedEntries:0,assessedAmount:0,overdueAmount:0,onTimeAmount:0,latePaidAmount:0,timelinessRatio:null,settledRatio:null,version:'jodo-v1'};
 let paymentIndex=0,paymentRemaining=payments[0]?paise(payments[0].amount):0,totalTimelinessUnits=0;
 for(const debt of debts){
  const debtAmount=paise(debt.amount);
  if(debtAmount===0)throw new Error('invalidLedger');
  const due=dateOrNull(debt.due_date);
  let remaining=debtAmount,debtTimelinessUnits=0,onTimeAmount=0,latePaidAmount=0;
  while(remaining>0&&paymentIndex<payments.length){
   const payment=payments[paymentIndex];
   const allocated=Math.min(remaining,paymentRemaining);
   if(due&&allocated>0){
    const effectiveDate=todayInIndia(payment.created_at>debt.created_at?payment.created_at:debt.created_at);
    const delay=daysLate(effectiveDate,due);
    debtTimelinessUnits=add(debtTimelinessUnits,paise(allocated*Math.max(0,60-delay)));
    if(delay===0)onTimeAmount=add(onTimeAmount,allocated);else latePaidAmount=add(latePaidAmount,allocated);
   }
   remaining-=allocated;paymentRemaining-=allocated;
   if(paymentRemaining===0){paymentIndex++;paymentRemaining=payments[paymentIndex]?paise(payments[paymentIndex].amount):0;}
  }
  if(!due||!(remaining===0||due<today))continue;
  result.assessedEntries++;
  result.assessedAmount=add(result.assessedAmount,debtAmount);
  result.onTimeAmount=add(result.onTimeAmount,onTimeAmount);
  result.latePaidAmount=add(result.latePaidAmount,latePaidAmount);
  if(remaining>0){
   result.overdueAmount=add(result.overdueAmount,remaining);
   debtTimelinessUnits=add(debtTimelinessUnits,paise(remaining*Math.max(0,60-daysLate(today,due))));
  }
  totalTimelinessUnits=add(totalTimelinessUnits,debtTimelinessUnits);
 }
 if(result.assessedAmount>0){
  result.timelinessRatio=totalTimelinessUnits/(result.assessedAmount*60);
  result.settledRatio=(result.assessedAmount-result.overdueAmount)/result.assessedAmount;
  if(result.assessedEntries>=MINIMUM_ASSESSED_ENTRIES){
   result.score=Math.max(300,Math.min(900,Math.round(300+600*(0.7*result.timelinessRatio+0.3*result.settledRatio))));
   result.band=repaymentScoreBand(result.score);
  }
 }
 return result;
}

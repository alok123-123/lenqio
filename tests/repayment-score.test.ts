import {test} from 'node:test';import assert from 'node:assert/strict';
import {repaymentScore,repaymentScoreBand} from '../shared/repayment-score.ts';
import {customerDues} from '../shared/dues.ts';import type {Entry} from '../shared/model.ts';

function entry(id:string,kind:'udhaar'|'payment',amount:number,date:string,due_date:string|null=null):Entry {
 return {id,shop_id:'shop',customer_id:'customer',kind,amount,delta:kind==='udhaar'?amount:-amount,note:'',created_at:date+'T10:00:00.000Z',reverses:null,idempotency:id,due_date};
}
function reversal(original:Entry,date='2026-12-04'):Entry {
 return {...original,id:'reverse-'+original.id,kind:'reversal',delta:-original.delta,due_date:null,created_at:date+'T10:00:00.000Z',reverses:original.id,idempotency:'reverse-'+original.id};
}
function debts(due='2026-12-01',amounts=[10000,10000,10000]):Entry[] {
 return amounts.map((amount,i)=>entry('debt-'+i,'udhaar',amount,'2026-10-0'+(i+1),due));
}
function close(actual:number|null,expected:number){assert.ok(actual!==null);assert.ok(Math.abs(actual-expected)<1e-12,`${actual} differs from ${expected}`)}

test('three fully on-time dated entries produce a reproducible 900 recorded-repayment score',()=>{
 const entries=[...debts(),entry('paid','payment',30000,'2026-11-30')];const score=repaymentScore(entries,'2026-12-04');
 assert.deepEqual(score,{score:900,band:'very_high',assessedEntries:3,assessedAmount:30000,overdueAmount:0,onTimeAmount:30000,latePaidAmount:0,timelinessRatio:1,settledRatio:1,version:'jodo-v1'});
 assert.deepEqual(repaymentScore(entries.slice().reverse(),'2026-12-04'),score);
});

test('fully settled thirty days late follows the documented amount-weighted formula',()=>{
 const score=repaymentScore([...debts('2026-11-01'),entry('paid','payment',30000,'2026-12-01')],'2026-12-04');
 assert.equal(score.score,690);assert.equal(score.band,'moderate');assert.equal(score.onTimeAmount,0);assert.equal(score.latePaidAmount,30000);assert.equal(score.overdueAmount,0);assert.equal(score.timelinessRatio,0.5);assert.equal(score.settledRatio,1);
});

test('unpaid sixty-day-overdue eligible entries reach the floor; settled late amounts remain distinct',()=>{
 const unpaid=repaymentScore(debts('2026-10-05'),'2026-12-04');assert.equal(unpaid.score,300);assert.equal(unpaid.band,'very_low');assert.equal(unpaid.timelinessRatio,0);assert.equal(unpaid.settledRatio,0);assert.equal(unpaid.overdueAmount,30000);
 const paid=repaymentScore([...debts('2026-10-01'),entry('paid','payment',30000,'2026-12-04')],'2026-12-04');assert.equal(paid.score,480);assert.equal(paid.latePaidAmount,30000);assert.equal(paid.overdueAmount,0);
});

test('partial on-time repayments and unpaid overdue paise are assessed separately',()=>{
 const entries=[...debts('2026-11-01'),entry('paid','payment',15000,'2026-10-30')];const score=repaymentScore(entries,'2026-12-01');
 assert.equal(score.assessedEntries,3);assert.equal(score.assessedAmount,30000);assert.equal(score.onTimeAmount,15000);assert.equal(score.latePaidAmount,0);assert.equal(score.overdueAmount,15000);
 assert.equal(score.timelinessRatio,0.75);assert.equal(score.settledRatio,0.5);assert.equal(score.score,705);assert.equal(score.band,'high');
 assert.equal(score.overdueAmount,customerDues(entries,'2026-12-01').overdueAmount);
});

test('paise totals partition the assessed amount exactly and weighted ratios do not count entries equally',()=>{
 const entries=[...debts('2026-11-01',[10001,20002,30003]),entry('paid','payment',23456,'2026-10-30')];const score=repaymentScore(entries,'2026-12-01');
 assert.equal(score.assessedAmount,60006);assert.equal(score.onTimeAmount,23456);assert.equal(score.overdueAmount,36550);assert.equal(score.onTimeAmount+score.latePaidAmount+score.overdueAmount,score.assessedAmount);
 close(score.timelinessRatio,(23456+36550*0.5)/60006);close(score.settledRatio,23456/60006);
 assert.equal(score.score,Math.round(300+600*(0.7*((23456+36550*0.5)/60006)+0.3*(23456/60006))));
});

test('new customers and undated records have no fabricated starting score',()=>{
 const empty=repaymentScore([],'2026-12-04');assert.equal(empty.score,null);assert.equal(empty.band,'unscored');assert.equal(empty.timelinessRatio,null);assert.equal(empty.settledRatio,null);
 const undated=[...debts().map(e=>({...e,due_date:null})),entry('paid','payment',30000,'2026-11-30')];
 assert.deepEqual(repaymentScore(undated,'2026-12-04'),empty);
 const two=repaymentScore([...debts().slice(0,2),entry('paid','payment',20000,'2026-11-30')],'2026-12-04');
 assert.equal(two.assessedEntries,2);assert.equal(two.score,null);assert.equal(two.band,'unscored');assert.equal(two.timelinessRatio,1);assert.equal(two.settledRatio,1);
});

test('unpaid due-today and future-due entries are not yet assessed',()=>{
 const future=debts('2027-01-03');const dueToday=entry('today','udhaar',10000,'2026-12-01','2026-12-04');
 const score=repaymentScore([...future,dueToday,entry('partial','payment',5000,'2026-12-03')],'2026-12-04');
 assert.equal(score.assessedEntries,0);assert.equal(score.assessedAmount,0);assert.equal(score.score,null);
 const early=repaymentScore([...future,entry('early','payment',30000,'2026-12-03')],'2026-12-04');assert.equal(early.assessedEntries,3);assert.equal(early.score,900);
});

test('undated debts consume FIFO repayment without becoming assessed',()=>{
 const undated=entry('old-undated','udhaar',10000,'2026-09-01');const entries=[undated,...debts(),entry('paid','payment',10000,'2026-11-30')];
 const score=repaymentScore(entries,'2026-12-04');assert.equal(score.assessedEntries,3);assert.equal(score.onTimeAmount,0);assert.equal(score.overdueAmount,30000);assert.equal(score.settledRatio,0);
 assert.equal(score.overdueAmount,customerDues(entries,'2026-12-04').overdueAmount);
});

test('payment reversals reopen overdue amounts and debt reversals remove eligibility',()=>{
 const originalDebts=debts();const paid=entry('paid','payment',30000,'2026-11-30');
 const reopened=repaymentScore([...originalDebts,paid,reversal(paid)],'2026-12-04');assert.equal(reopened.assessedEntries,3);assert.equal(reopened.onTimeAmount,0);assert.equal(reopened.overdueAmount,30000);assert.equal(reopened.settledRatio,0);assert.notEqual(reopened.score,900);
 const fewer=repaymentScore([...originalDebts,reversal(originalDebts[0])],'2026-12-04');assert.equal(fewer.assessedEntries,2);assert.equal(fewer.assessedAmount,20000);assert.equal(fewer.score,null);assert.equal(fewer.band,'unscored');
});

test('after a correction, earlier payments can cover later debts without predating their creation',()=>{
 const old=entry('old','udhaar',30000,'2026-10-01','2026-10-31');const paid=entry('paid','payment',30000,'2026-11-01');
 const newer=[2,3,4].map(n=>entry('new-'+n,'udhaar',10000,'2026-12-0'+n,'2026-12-0'+n));
 const score=repaymentScore([old,paid,...newer,reversal(old)],'2026-12-04');assert.equal(score.score,900);assert.equal(score.assessedEntries,3);assert.equal(score.onTimeAmount,30000);assert.equal(score.overdueAmount,0);
});

test('payment calendar dates use India midnight and day penalties stop at sixty days',()=>{
 const sameDay={...entry('paid','payment',30000,'2026-12-01'),created_at:'2026-12-01T18:29:59.999Z'};
 assert.equal(repaymentScore([...debts(),sameDay],'2026-12-04').score,900);
 const nextDay={...sameDay,created_at:'2026-12-01T18:30:00.000Z'};const score=repaymentScore([...debts(),nextDay],'2026-12-04');
 assert.equal(score.onTimeAmount,0);assert.equal(score.latePaidAmount,30000);close(score.timelinessRatio,59/60);assert.equal(score.score,893);
 const one=repaymentScore(debts(),'2026-12-02').score!;const thirty=repaymentScore(debts(),'2026-12-31').score!;const sixty=repaymentScore(debts(),'2027-01-30').score!;
 assert.ok(one>thirty&&thirty>sixty);assert.equal(sixty,300);
});

test('all five descriptive score bands use exact inclusive boundaries',()=>{
 assert.equal(repaymentScoreBand(null),'unscored');
 for(const [score,band] of [[300,'very_low'],[499,'very_low'],[500,'low'],[599,'low'],[600,'moderate'],[699,'moderate'],[700,'high'],[799,'high'],[800,'very_high'],[900,'very_high']] as const)assert.equal(repaymentScoreBand(score),band);
 for(const invalid of [299,901,NaN,Infinity,300.5])assert.throws(()=>repaymentScoreBand(invalid),/invalidRepaymentScore/);
 assert.throws(()=>repaymentScore([],'2026-02-30'),/dueDateInvalid/);
 assert.throws(()=>repaymentScore([{...debts()[0],amount:0.5}],'2026-12-04'),/invalidLedger/);
});

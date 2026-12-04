import {test} from 'node:test';import assert from 'node:assert/strict';
import {customerDues,todayInIndia,dueDateAfter,validateDueDate,overdueBand} from '../shared/dues.ts';
import type {Entry} from '../shared/model.ts';

function entry(id:string,kind:'udhaar'|'payment',amount:number,date:string,due_date:string|null=null):Entry {
 return {id,shop_id:'shop',customer_id:'customer',kind,amount,delta:kind==='udhaar'?amount:-amount,note:'',created_at:date+'T10:00:00.000Z',reverses:null,idempotency:id,due_date};
}
function reversal(original:Entry,date='2026-12-04'):Entry {
 return {...original,id:'reverse-'+original.id,kind:'reversal',delta:-original.delta,due_date:null,created_at:date+'T10:00:00.000Z',reverses:original.id,idempotency:'reverse-'+original.id};
}

test('India calendar-day rollover, month arithmetic and actual dates are explicit',()=>{
 assert.equal(todayInIndia('2026-12-04T18:29:59.999Z'),'2026-12-04');
 assert.equal(todayInIndia('2026-12-04T18:30:00.000Z'),'2026-12-05');
 assert.equal(dueDateAfter(30,'2026-12-04'),'2027-01-03');
 assert.equal(dueDateAfter(30,'2026-01-31'),'2026-03-02');
 assert.equal(dueDateAfter(1,'2028-02-29'),'2028-03-01');
 assert.throws(()=>dueDateAfter(Number.MAX_SAFE_INTEGER,'2026-12-04'),/dueDateInvalid/);
 assert.equal(validateDueDate(null,'2026-12-04'),null);
 assert.equal(validateDueDate(undefined,'2026-12-04'),null);
 assert.equal(validateDueDate('2026-12-04','2026-12-04'),'2026-12-04');
 assert.throws(()=>validateDueDate('2026-12-03','2026-12-04'),/dueDatePast/);
 for(const value of ['2026-02-29','2026-02-30','2026-13-01','2026-2-01','',42])assert.throws(()=>validateDueDate(value,'2026-01-01'),/dueDateInvalid/);
});

test('a deadline remains due today until that India calendar day ends',()=>{
 const entries=[entry('debt','udhaar',12345,'2026-12-01','2026-12-04')];
 const before=customerDues(entries,todayInIndia('2026-12-04T18:29:59Z'));
 assert.equal(before.overdueAmount,0);assert.equal(before.dueTodayAmount,12345);assert.equal(before.nextDueDate,'2026-12-04');
 const after=customerDues(entries,todayInIndia('2026-12-04T18:30:00Z'));
 assert.equal(after.overdueAmount,12345);assert.equal(after.maxDaysOverdue,1);assert.equal(after.overdueCount,1);assert.equal(after.dueTodayAmount,0);assert.equal(after.nextDueDate,null);
});

test('partial repayments settle oldest udhaar first and leave exact overdue paise',()=>{
 const entries=[entry('first','udhaar',10000,'2026-11-01','2026-12-01'),entry('second','udhaar',20000,'2026-11-02','2026-12-10'),entry('paid','payment',6001,'2026-12-02')];
 const summary=customerDues(entries,'2026-12-04');
 assert.equal(summary.balance,23999);assert.equal(summary.overdueAmount,3999);assert.equal(summary.overdueCount,1);assert.equal(summary.maxDaysOverdue,3);assert.equal(summary.nextDueDate,'2026-12-10');
 assert.deepEqual(summary.openEntries,[{id:'first',remaining:3999,due_date:'2026-12-01',daysOverdue:3},{id:'second',remaining:20000,due_date:'2026-12-10',daysOverdue:0}]);
 assert.equal(summary.clearedLate,0);assert.equal(summary.clearedOnTime,0);
});

test('allocation follows entry age even when a newer entry has an earlier deadline',()=>{
 const entries=[entry('old','udhaar',10000,'2026-11-01','2026-12-10'),entry('new','udhaar',10000,'2026-11-02','2026-12-01'),entry('paid','payment',10000,'2026-12-02')];
 const summary=customerDues(entries,'2026-12-04');
 assert.equal(summary.clearedOnTime,1);assert.equal(summary.overdueAmount,10000);assert.equal(summary.openEntries[0].id,'new');
});

test('clearance timing uses the final allocated repayment in India time',()=>{
 const first=entry('first','udhaar',10000,'2026-11-01','2026-12-01');
 const second=entry('second','udhaar',5000,'2026-11-02','2026-12-03');
 const before=entry('before','payment',6000,'2026-11-30');
 const after=entry('after','payment',9000,'2026-12-02');
 const summary=customerDues([after,second,before,first],'2026-12-04');
 assert.equal(summary.balance,0);assert.equal(summary.clearedLate,1);assert.equal(summary.clearedOnTime,1);assert.equal(summary.lastPaymentAt,after.created_at);assert.equal(summary.openEntries.length,0);
 const sameDay={...after,amount:4000,delta:-4000,created_at:'2026-12-01T18:29:59.999Z'};
 assert.equal(customerDues([first,before,sameDay],'2026-12-04').clearedOnTime,1);
 const nextDay={...sameDay,created_at:'2026-12-01T18:30:00.000Z'};
 assert.equal(customerDues([first,before,nextDay],'2026-12-04').clearedLate,1);
});

test('reversing a payment reopens the due and removes its clearance history',()=>{
 const debt=entry('debt','udhaar',10000,'2026-11-01','2026-12-01');const paid=entry('paid','payment',10000,'2026-11-30');
 const summary=customerDues([debt,paid,reversal(paid)],'2026-12-04');
 assert.equal(summary.balance,10000);assert.equal(summary.overdueAmount,10000);assert.equal(summary.clearedOnTime,0);assert.equal(summary.clearedLate,0);assert.equal(summary.lastPaymentAt,null);
});

test('reversed debt is excluded and earlier surviving payment can cover later debt',()=>{
 const old=entry('old','udhaar',10000,'2026-11-01','2026-12-01');const paid=entry('paid','payment',10000,'2026-12-02');const later=entry('later','udhaar',10000,'2026-12-03','2026-12-03');
 const summary=customerDues([old,paid,later,reversal(old)],'2026-12-04');
 assert.equal(summary.balance,0);assert.equal(summary.overdueAmount,0);assert.equal(summary.clearedOnTime,1);assert.equal(summary.clearedLate,0);assert.deepEqual(summary.openEntries,[]);
});

test('legacy undated entries never acquire invented overdue or on-time labels',()=>{
 const old=entry('legacy','udhaar',10000,'2025-01-01');delete old.due_date;
 const summary=customerDues([old,entry('paid','payment',2500,'2026-12-01')],'2026-12-04');
 assert.equal(summary.balance,7500);assert.equal(summary.noDueDateAmount,7500);assert.equal(summary.overdueAmount,0);assert.equal(summary.nextDueDate,null);assert.equal(summary.clearedOnTime,0);assert.equal(summary.clearedLate,0);
 assert.deepEqual(customerDues([],'2026-12-04').openEntries,[]);
});

test('five overdue-age bands have exact boundaries and do not accept unknown ages',()=>{
 const cases=[[-3,'none'],[0,'none'],[1,'1_7'],[7,'1_7'],[8,'8_30'],[30,'8_30'],[31,'31_60'],[60,'31_60'],[61,'61_plus'],[365,'61_plus']] as const;
 for(const [days,expected] of cases)assert.equal(overdueBand(days),expected);
 for(const invalid of [NaN,Infinity,-Infinity,1.5,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>overdueBand(invalid),/invalidOverdueDays/);
});

import {useTranslation} from 'react-i18next';
import {AlertCircle,CalendarDays,History,CheckCheck} from 'lucide-react';
import {customerDues} from '../shared/dues';
import {money,locales,type Entry} from '../shared/model';

export function formatDueDate(value:string,lang:string){return new Intl.DateTimeFormat(locales[lang]||'en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'}).format(new Date(value+'T12:00:00+05:30'))}

export function OverdueWarning({amount,days}:{amount:number;days:number}){const {t,i18n}=useTranslation();return <div className="overdue-warning" role="alert"><AlertCircle size={25}/><div><h3>{t('overdueWarningTitle')}</h3><p>{t('overdueWarningBody',{amount:money(amount,i18n.language),count:days})}</p><p>{t('overdueBeforeNew')}</p></div></div>}

export default function DueSummary({entries,compact=false,customerFacing=false}:{entries:Entry[];compact?:boolean;customerFacing?:boolean}){
 const {t,i18n}=useTranslation(),lang=i18n.language;
 const summary=customerDues(entries);
 const overdue=summary.overdueAmount>0;
 return <section className={'due-summary '+(compact?'compact ':'')+(overdue?'has-overdue':'')} aria-label={t('paymentHistory')}>
  <div className="due-summary-heading"><span className="due-summary-icon">{overdue?<AlertCircle size={21}/>:<History size={21}/>}</span><div><h3>{t(customerFacing?'yourBalance':'paymentHistory')}</h3><p>{t(customerFacing?'paymentHistoryUpdated':'paymentHistoryHint')}</p></div></div>
  <div className={'due-alert '+(overdue?'overdue-alert':'')}>
   {overdue?<><span>{t('overdueAmount')}</span><strong>{money(summary.overdueAmount,lang)}</strong><span className="badge overdue">{t('overdueDays',{count:summary.maxDaysOverdue})}</span></>:<><CheckCheck size={18}/><strong>{t('noOverdue')}</strong></>}
  </div>
  <dl className="due-facts">
   {!customerFacing&&<div><dt>{t('currentDue')}</dt><dd>{money(summary.balance,lang)}</dd></div>}
   <div><dt>{t('nextDueDate')}</dt><dd>{summary.nextDueDate?formatDueDate(summary.nextDueDate,lang):t('dueDateNotSet')}</dd></div>
   {summary.dueTodayAmount>0&&<div><dt>{t('dueToday')}</dt><dd>{money(summary.dueTodayAmount,lang)}</dd></div>}
   {!customerFacing&&<><div><dt>{t('lastPayment')}</dt><dd>{summary.lastPaymentAt?new Intl.DateTimeFormat(locales[lang],{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kolkata'}).format(new Date(summary.lastPaymentAt)):t('noPaymentHistory')}</dd></div><div><dt>{t('clearedOnTime')}</dt><dd>{new Intl.NumberFormat(locales[lang]).format(summary.clearedOnTime)}</dd></div><div><dt>{t('clearedLate')}</dt><dd>{new Intl.NumberFormat(locales[lang]).format(summary.clearedLate)}</dd></div></>}
   {summary.noDueDateAmount>0&&<div><dt>{t('dueDateNotSet')}</dt><dd>{money(summary.noDueDateAmount,lang)}</dd></div>}
  </dl>
  <p className="due-explanation"><CalendarDays size={15}/>{t(summary.noDueDateAmount>0?'historicalDatesNote':'allocationNote')}</p>
  {!customerFacing&&<p className="due-decision-note">{t('customerDecisionNote')}</p>}
 </section>
}
